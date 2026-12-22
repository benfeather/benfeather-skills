// The Blender a run starts: found, and the command line that runs a Python script in it headless,
// with blendkit on its sys.path. blendkit needs 5.1 or newer, which a run asks Blender itself as it
// starts: a `--version` probe first would start Blender twice.

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

/** The folder of blendkit and the check scripts, which every run puts on Blender's sys.path. */
export const pythonDir = resolve(import.meta.dirname, '../python')

/** Where Blender's macOS app keeps its executable. */
const macAppPath = '/Applications/Blender.app/Contents/MacOS/Blender'

/** Blender's executable and version. */
export interface Blender {
  readonly path: string
  readonly version: string
}

/** The oldest Blender blendkit runs on, as major and minor. */
const oldest = [5, 1] as const

/**
 * The version `--version` prints (5.1.1), or undefined when it prints none.
 * @param path - The Blender executable.
 * @returns Its version, if it printed one.
 */
function versionOf(path: string): string | undefined {
  const probe = Bun.spawnSync([path, '--factory-startup', '--version'], {
    stdout: 'pipe',
    stderr: 'ignore',
  })
  return /^Blender (\d+\.\d+(?:\.\d+)?)/mu.exec(probe.stdout.toString())?.[1]
}

/**
 * Where Blender should be: $BLENDER, else `blender` on PATH, else the macOS app, else null.
 * @param env - The environment that names $BLENDER and PATH.
 * @param macApp - The macOS app's executable.
 * @returns The path, or null where none is found.
 */
function blenderPath(
  env: Readonly<Record<string, string | undefined>>,
  macApp: string,
): string | null {
  const given = env['BLENDER']
  if (given !== undefined && given !== '') return Bun.which(given) ?? given
  return Bun.which('blender', { PATH: env['PATH'] ?? '' }) ?? (existsSync(macApp) ? macApp : null)
}

/**
 * Whether `version` (5.1.1) is 5.1 or newer, which blendkit needs.
 * @param version - A Blender version, as `--version` prints it.
 * @returns Whether blendkit runs on it.
 */
function supported(version: string): boolean {
  // A version of no digits reads as NaN, which no comparison passes
  const [major, minor] = version.split('.').map(Number)
  const [oldestMajor, oldestMinor] = oldest
  return Number(major) > oldestMajor || (major === oldestMajor && Number(minor) >= oldestMinor)
}

/**
 * The refusal of a Blender blendkit doesn't run on.
 * @param path - The Blender executable.
 * @param version - Its version.
 * @returns BLENDER_TOO_OLD, naming both.
 */
const tooOld = (path: string, version: string): ToolError =>
  new ToolError(
    'BLENDER_TOO_OLD',
    `Blender ${version} at ${path} is too old: this work needs ${oldest.join('.')} or newer.`,
  )

/**
 * The Blender at `path`, probed for its version; BLENDER_TOO_OLD under 5.1.
 * @param path - The Blender executable.
 * @returns Blender at `path` with its version.
 */
function probeBlender(path: string): Blender {
  const version = versionOf(path)
  if (version === undefined || !supported(version))
    throw tooOld(path, version ?? 'of unknown version')
  return { path, version }
}

/**
 * Blender's executable: $BLENDER, else `blender` on PATH, else the macOS app's at `macApp`;
 * BLENDER_NOT_FOUND without one.
 * @param env - The environment that names $BLENDER and PATH.
 * @param macApp - The macOS app's executable, where the app is looked for.
 * @returns The executable runs use, its version unchecked.
 */
export function locateBlender(
  env: Readonly<Record<string, string | undefined>>,
  macApp = macAppPath,
): string {
  const path = blenderPath(env, macApp)
  if (path === null || !existsSync(path))
    throw new ToolError(
      'BLENDER_NOT_FOUND',
      'Blender was not found: this work needs Blender 5.1 or newer on PATH, or BLENDER set to it.',
    )
  return path
}

/**
 * The Blender runs use (locateBlender) with its version, which starts it: for a report of the
 * version, or a session that isn't a run. BLENDER_TOO_OLD under 5.1.
 * @param env - The environment that names $BLENDER and PATH.
 * @param macApp - The macOS app's executable, where the app is looked for.
 * @returns The Blender runs use.
 */
export const findBlender = (
  env: Readonly<Record<string, string | undefined>>,
  macApp = macAppPath,
): Blender => probeBlender(locateBlender(env, macApp))

/** What a run's Blender prints before its script when blendkit doesn't run on it. */
const tooOldMark = 'blender-cli: too old: '

/**
 * What a run's Blender does before its script: stops if it is too old for blendkit, then puts
 * blendkit on its sys.path.
 */
const prelude = [
  'import bpy, sys',
  `old = bpy.app.version[:2] < (${oldest.join(', ')})`,
  `old and print(${JSON.stringify(tooOldMark)} + bpy.app.version_string, flush=True)`,
  'old and sys.exit(1)',
  // JSON's string is a Python string literal for any path.
  `sys.path.insert(0, ${JSON.stringify(pythonDir)})`,
].join('; ')

/**
 * The refusal a failed run's output holds when its Blender stopped as too old.
 * @param path - The Blender it ran on.
 * @param output - What it printed.
 * @returns BLENDER_TOO_OLD, or undefined.
 */
export function tooOldRefusal(path: string, output: string): ToolError | undefined {
  const line = output.split('\n').find((printed) => printed.startsWith(tooOldMark))
  return line === undefined ? undefined : tooOld(path, line.slice(tooOldMark.length).trim())
}

/** A headless Blender run of a Python script: the file it opens first, if any, and its arguments. */
export interface ScriptRun {
  readonly script: string
  readonly args: readonly string[]
  readonly blend?: string | undefined
}

/**
 * The command that runs `run.script` in headless Blender with factory settings, blendkit
 * importable, exiting 1 on a Python error; the script's arguments follow Blender's `--`.
 * @param blender - The Blender executable to run.
 * @param run - The script, its arguments and the .blend it opens.
 * @returns The command line.
 */
export function blenderCommand(blender: string, run: Readonly<ScriptRun>): string[] {
  return [
    blender,
    '-b',
    '--factory-startup',
    '--python-exit-code',
    '1',
    '--python-expr',
    prelude,
    ...(run.blend === undefined ? [] : [run.blend]),
    '--python',
    run.script,
    '--',
    ...run.args,
  ]
}
