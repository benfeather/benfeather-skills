// The machine's limits: engine-runtime's own config file, which an ENGINE_RUNTIME_* variable
// overrides for one run or a test. Each limit is checked where it is read, and a bad one fails
// naming the file and its key, or the variable.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { z } from 'zod'

import { gib, gigabytes, memoryReserveBytes } from './memory.ts'
import { ownEnv } from './own-env.ts'
import { refusalError } from './refusal.ts'

type Env = Readonly<Record<string, string | undefined>>

/** How many runs take a pool at once: a whole number of at least 1. */
const runCount = z.int().min(1)

/** Each machine limit: its variable, what it must be, and what holds without it. */
const limitSpecs = {
  slots: {
    variable: 'ENGINE_RUNTIME_SLOTS',
    schema: runCount,
    wants: 'a whole number of engine slots, at least 1',
    otherwise: 'half the cores',
  },
  gpuSlots: {
    variable: 'ENGINE_RUNTIME_GPU_SLOTS',
    schema: runCount,
    wants: 'a whole number of drawn runs that share the card, at least 1',
    otherwise: "a GPU lease sized to the card's memory",
  },
  memoryBudgetGB: {
    variable: 'ENGINE_RUNTIME_MEMORY_BUDGET_GB',
    // A count of bytes past the safe integers (1e300 GB) is no budget: it serialises to null in
    // the records every launch judges the pool by.
    schema: z
      .number()
      .min(0)
      .refine((gb) => Number.isSafeInteger(Math.round(gb * gib))),
    wants:
      'a number of gigabytes of at least 0 that the machine could hold (0 turns memory admission off)',
    otherwise: `RAM less ${gigabytes(memoryReserveBytes)} GB`,
  },
} as const

/** A machine limit's name: its key in the config file. */
export type LimitKey = keyof typeof limitSpecs

/** A machine limit's value and the setting that set it, for messages: a variable or a file's key. */
export type Limit = Readonly<{ value: number; source: string }>

/** The limits the machine's config sets; a limit neither the file nor a variable sets is absent. */
export type MachineLimits = Readonly<Partial<Record<LimitKey, Limit>>>

const isLimitKey = (key: string): key is LimitKey => Object.hasOwn(limitSpecs, key)

/** Every limit's key, as the config file names it. */
const limitKeys: readonly LimitKey[] = Object.keys(limitSpecs).filter((key) => isLimitKey(key))

/**
 * The machine's config file: engine-runtime/config.json in XDG_CONFIG_HOME, else in ~/.config.
 * @param env - The environment that may set XDG_CONFIG_HOME.
 * @returns The file's path, which need not exist.
 */
export function configFile(env: Env = ownEnv()): string {
  const home = env['XDG_CONFIG_HOME']
  const base = home === undefined || home === '' ? join(homedir(), '.config') : home
  return join(base, 'engine-runtime', 'config.json')
}

/**
 * How a person sets a limit, for a message that names its default.
 * @param key - The limit.
 * @returns `gpuSlots in the engine-runtime config, or ENGINE_RUNTIME_GPU_SLOTS`.
 */
export const limitSetting = (key: LimitKey): string =>
  `${key} in the engine-runtime config, or ${limitSpecs[key].variable}`

/**
 * The machine's limits: the config file's, each overridden by its ENGINE_RUNTIME_* variable when
 * that is set to something.
 *
 * @throws ToolError INVALID_ARGUMENT for a file that is no JSON object of limits, a key that is no
 *   limit, or a limit of the wrong kind, naming the file and the key, or the variable.
 * @param env - The environment, whose variables override the file.
 * @param file - The config file, which need not exist.
 * @returns The limits set.
 */
export function machineLimits(env: Env, file: string = configFile()): MachineLimits {
  return { ...fileLimits(file), ...variableLimits(env) }
}

/**
 * The limits `file` sets, none when it doesn't exist.
 * @param file - The config file.
 * @returns The limits.
 */
function fileLimits(file: string): MachineLimits {
  if (!existsSync(file)) return {}
  const object = z.record(z.string(), z.unknown()).safeParse(parsed(file))
  if (!object.success) throw invalidFile(file, 'holds no JSON object')
  const limits: Partial<Record<LimitKey, Limit>> = {}
  for (const [key, value] of Object.entries(object.data)) {
    if (!isLimitKey(key))
      throw invalid(
        `${file} sets ${key}, which is no machine limit.`,
        `the machine config's ${key}`,
        `Remove ${key} from ${file}; it may set ${limitKeys.join(', ')}.`,
      )
    limits[key] = checked(key, value, {
      setting: `${key} in ${file}`,
      shown: JSON.stringify(value),
    })
  }
  return limits
}

/**
 * The limits the ENGINE_RUNTIME_* variables set; a blank one sets none.
 * @param env - The environment.
 * @returns The limits.
 */
function variableLimits(env: Env): MachineLimits {
  const limits: Partial<Record<LimitKey, Limit>> = {}
  for (const key of limitKeys) {
    const { variable } = limitSpecs[key]
    const value = env[variable]
    if (value !== undefined && value.trim() !== '')
      limits[key] = checked(key, Number(value), { setting: variable, shown: value })
  }
  return limits
}

/**
 * `file`'s JSON.
 * @param file - The config file.
 * @returns What it holds.
 */
function parsed(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw invalidFile(file, `is no JSON (${String(error)})`)
  }
}

/**
 * `value` as the limit `key`, set by `setting`.
 * @param key - The limit.
 * @param value - Its value.
 * @param where - The setting that set it (a variable, or the file's key), and its value as written.
 * @returns The limit.
 */
function checked(
  key: LimitKey,
  value: unknown,
  where: Readonly<{ setting: string; shown: string }>,
): Limit {
  const spec = limitSpecs[key]
  const result = spec.schema.safeParse(value)
  if (result.success) return { value: result.data, source: where.setting }
  const unset = where.setting === spec.variable ? 'unset it' : 'remove it'
  throw invalid(
    `${where.setting} is ${where.shown}, which is not ${spec.wants}.`,
    `the machine limit ${where.setting}`,
    `Set it to ${spec.wants}, or ${unset} for ${spec.otherwise}.`,
  )
}

/**
 * The refusal of a config file that holds no object of limits.
 * @param file - The file.
 * @param problem - What is wrong with it.
 * @returns INVALID_ARGUMENT.
 */
const invalidFile = (file: string, problem: string) =>
  invalid(
    `${file} ${problem}.`,
    `the machine config ${file}`,
    `Make it one JSON object of limits (${limitKeys.join(', ')}), or remove it for the defaults.`,
  )

/**
 * The refusal of a bad machine config.
 * @param problem - What is wrong, naming the file and key, or the variable.
 * @param refused - What was refused.
 * @param instead - What to do instead.
 * @returns INVALID_ARGUMENT.
 */
const invalid = (problem: string, refused: string, instead: string) =>
  refusalError('INVALID_ARGUMENT', `${problem} ${instead}`, { refused, heldBy: [], instead })
