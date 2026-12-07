// The blender skill's checks, each a blendkit script blender-cli runs as a subcommand, and whether
// it draws on the GPU: the sheet renders with EEVEE, and the selftest renders sheets.

import { join } from 'node:path'

import { pythonDir } from './blender.ts'

/** A check: its script, whether it draws on the GPU, and its run's timeout in seconds. */
export interface Check {
  readonly script: string
  readonly gpu: boolean
  readonly timeoutS: number
  readonly summary: string
}

const table = {
  audit: {
    script: 'audit.py',
    gpu: false,
    timeoutS: 900,
    summary: 'numeric QA of an asset, PASS/FAIL per gate',
  },
  sheet: {
    script: 'sheet.py',
    gpu: true,
    timeoutS: 900,
    summary: 'render a review sheet of an asset to one PNG',
  },
  'export-check': {
    script: 'export_check.py',
    gpu: false,
    timeoutS: 600,
    summary: 'reimport a GLB and check what Godot gets',
  },
  inspect: {
    script: 'inspect_scene.py',
    gpu: false,
    timeoutS: 600,
    summary: 'print a scene summary of a .blend or model file',
  },
  selftest: {
    script: 'selftest.py',
    gpu: true,
    timeoutS: 900,
    summary: "prove blendkit works on this machine's Blender",
  },
} as const satisfies Record<string, Check>

/** A check's name, as its subcommand. */
export type CheckName = keyof typeof table

/**
 * Every check's subcommand.
 * @returns The subcommands, in the table's order.
 */
export const checkNames = (): CheckName[] => Object.keys(table).filter((name) => isCheck(name))

/**
 * Whether `name` is a check's subcommand.
 * @param name - A command's name.
 * @returns Whether a check has that name.
 */
export const isCheck = (name: string): name is CheckName => Object.hasOwn(table, name)

/**
 * The check `name`, its script's path resolved.
 * @param name - The check's subcommand.
 * @returns The check, with its script's full path.
 */
export function check(name: CheckName): Check {
  const found: Check = table[name]
  return { ...found, script: join(pythonDir, found.script) }
}

/**
 * Each check's subcommand and summary, for --help.
 * @returns One help line per check.
 */
export const checkLines = (): string[] =>
  Object.entries(table).map(
    ([name, c]) => `  ${name.padEnd(14)}${c.summary}${c.gpu ? ' (GPU)' : ''}`,
  )
