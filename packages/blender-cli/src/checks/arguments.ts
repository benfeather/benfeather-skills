// A check's own command line: what it takes, declared once, then parsed and documented here, so
// that a mistake or a call for help is answered without starting Blender.

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { asToolError, ToolError } from '@benfeather-skills/engine-runtime'

/** What an option's word must be: any text unless told, or a file that exists. */
export type WordType = 'whole' | 'number' | 'file'

/** An option's value: a word, a number, every word it took, or whether its flag was given. */
export type Value = string | number | boolean | readonly (string | number)[]

/** The words after an option: none, one, or each up to the next option, shown as `metavar`. */
export type Takes =
  | { readonly takes: 'flag' }
  | { readonly takes: 'one' | 'many'; readonly metavar: string }

/** One option of a check. */
export type CheckOption = Takes & {
  readonly name: `--${string}`
  readonly type?: WordType
  readonly choices?: readonly string[]
  /** Its value when it isn't given; null without one, false for a flag. */
  readonly fallback?: Value
  readonly help: string
}

/** A check's arguments and help, which its Python script receives parsed. */
export interface CheckArguments {
  readonly summary: string
  readonly positionals: readonly { readonly name: string; readonly help: string; file?: true }[]
  readonly options: readonly CheckOption[]
  /** What --help says after the options. */
  readonly notes: string
  /** Why the values can't run together, or a value can't run at all, if so. */
  readonly refuse?: (values: CheckValues) => string | undefined
}

/** A check's parsed arguments, by the name its script reads each under (`focus_only`). */
export type CheckValues = Readonly<Record<string, Value | null>>

const keyOf = (name: string): string => name.replace(/^--/u, '').replaceAll('-', '_')

/**
 * One word of an option as its value.
 * @param option - The option.
 * @param word - The word.
 * @returns The value, or undefined where the option takes no such word.
 */
function valueOf(option: CheckOption, word: string): string | number | undefined {
  if (option.choices?.includes(word) === false) return undefined
  if (option.type !== 'whole' && option.type !== 'number') return word
  const value = word.trim() === '' ? Number.NaN : Number(word)
  const fits = option.type === 'whole' ? Number.isInteger(value) : Number.isFinite(value)
  return fits ? value : undefined
}

/**
 * What an option's words must be, for the message that refuses one.
 * @param option - The option.
 * @returns The words for it.
 */
function wanted(option: CheckOption): string {
  if (option.choices) return `one of ${option.choices.join(', ')}`
  return option.type === 'whole' ? 'a whole number' : 'a number'
}

/**
 * One word of an option as its value, or a message of what is wrong with it.
 * @param option - The option.
 * @param word - The word.
 * @returns The value.
 */
function accepted(option: CheckOption, word: string): string | number {
  const value = valueOf(option, word)
  if (value === undefined)
    throw new Error(`${option.name} takes ${wanted(option)}, not ${JSON.stringify(word)}`)
  return value
}

/**
 * The value `option` gets from the words given to it, or a message of what is wrong with them.
 * @param option - The option.
 * @param words - The words up to the next option.
 * @returns The value and how many of the words it used.
 */
function read(option: CheckOption, words: readonly string[]): { value: Value; used: number } {
  if (option.takes === 'flag') return { value: true, used: 0 }
  const [first] = words
  if (first === undefined) throw new Error(`${option.name} needs ${option.metavar}`)
  if (option.takes === 'one') return { value: accepted(option, first), used: 1 }
  return { value: words.map((word) => accepted(option, word)), used: words.length }
}

/**
 * Splits `--name=value` into two words, as an option and its first word.
 * @param word - A word of the command line.
 * @returns Its words.
 */
function split(word: string): string[] {
  const at = word.indexOf('=')
  return word.startsWith('--') && at > 0 ? [word.slice(0, at), word.slice(at + 1)] : [word]
}

/**
 * The options' values and the words left over, from a check's words.
 * @param spec - The check's arguments.
 * @param words - Its command line's words.
 * @returns The values given, and the positionals.
 */
function collect(
  spec: CheckArguments,
  words: readonly string[],
): { given: Record<string, Value>; rest: string[] } {
  const given: Record<string, Value> = {}
  const rest: string[] = []
  const left = [...words]
  for (let word = left.shift(); word !== undefined; word = left.shift()) {
    if (!word.startsWith('--')) {
      rest.push(word)
      continue
    }
    const option = spec.options.find(({ name }) => name === word)
    if (!option) throw new Error(`it has no option ${word}`)
    const next = left.findIndex((other) => other.startsWith('--'))
    const { value, used } = read(option, next < 0 ? left : left.slice(0, next))
    given[keyOf(option.name)] = value
    left.splice(0, used)
  }
  return { given, rest }
}

/**
 * Whether a check's words ask for its help.
 * @param words - The words after the check's name.
 * @returns Whether they do.
 */
export const asksHelp = (words: readonly string[]): boolean =>
  words.includes('--help') || words.includes('-h')

/**
 * A check's arguments parsed from its words, every option present.
 * @param name - The check's name, for the error.
 * @param spec - What it takes.
 * @param words - The words after its name; a leading `--` is dropped.
 * @returns The values its script reads.
 * @throws ToolError INVALID_ARGUMENT naming what is wrong with them.
 */
export function parseCheck(
  name: string,
  spec: CheckArguments,
  words: readonly string[],
): CheckValues {
  const own = words[0] === '--' ? words.slice(1) : words
  try {
    const { given, rest } = collect(
      spec,
      own.flatMap((word) => split(word)),
    )
    const { positionals, options } = spec
    const named = positionals.map((positional, i): [string, string] => {
      const word = rest[i]
      if (word === undefined)
        throw new Error(`it needs ${positional.name.toUpperCase()}, ${positional.help}`)
      return [positional.name, word]
    })
    const extra = rest[positionals.length]
    if (extra !== undefined) throw new Error(`it takes no argument ${JSON.stringify(extra)}`)
    const absent = options.map((option): [string, Value | null] => [
      keyOf(option.name),
      option.fallback ?? (option.takes === 'flag' ? false : null),
    ])
    const values = {
      ...Object.fromEntries(absent),
      ...given,
      ...Object.fromEntries(named),
    }
    const refusal = spec.refuse?.(values)
    if (refusal !== undefined) throw new Error(refusal)
    return values
  } catch (error) {
    throw new ToolError(
      'INVALID_ARGUMENT',
      `blender-cli ${name}: ${asToolError(error, false).message}. See blender-cli ${name} --help.`,
    )
  }
}

/**
 * Refuses arguments that name a file to read that isn't there.
 * @param spec - What the check takes.
 * @param values - Its parsed arguments.
 * @param cwd - The caller's folder, which a relative path starts from.
 */
export function requireFiles(spec: CheckArguments, values: CheckValues, cwd: string): void {
  const keys = [
    ...spec.positionals.filter(({ file }) => file).map(({ name }) => name),
    ...spec.options.filter(({ type }) => type === 'file').map(({ name }) => keyOf(name)),
  ]
  for (const key of keys) {
    const path = values[key]
    if (typeof path === 'string' && !existsSync(resolve(cwd, path)))
      throw new ToolError('INVALID_ARGUMENT', `No such file: ${resolve(cwd, path)}`)
  }
}

/**
 * An option as the usage shows it: its name and the words it takes.
 * @param option - The option.
 * @returns The text.
 */
function shown(option: CheckOption): string {
  if (option.takes === 'flag') return option.name
  return `${option.name} ${option.metavar}${option.takes === 'many' ? '...' : ''}`
}

/**
 * What `blender-cli NAME --help` prints.
 * @param name - The check's name.
 * @param spec - What it takes.
 * @returns The usage, each argument's meaning, and the check's notes.
 */
export function usage(name: string, spec: CheckArguments): string {
  const rows = [
    ...spec.positionals.map((positional) => [positional.name.toUpperCase(), positional.help]),
    ...spec.options.map((option) => [shown(option), option.help]),
  ]
  const positionals = spec.positionals.map((positional) => ` ${positional.name.toUpperCase()}`)
  return [
    `usage: blender-cli ${name}${positionals.join('')} [OPTIONS]`,
    spec.summary,
    rows.map(([term, help]) => `  ${term}\n      ${help}`).join('\n'),
    spec.notes,
  ].join('\n\n')
}
