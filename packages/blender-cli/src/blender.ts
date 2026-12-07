// The Blender a run starts: found, checked to be 5.1 or newer, and the command line that runs a
// Python script in it headless, with blendkit on its sys.path.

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

/** Each Blender found, by the path it was found at: its version is probed once. */
const found = new Map<string, Blender>()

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
  return Number(major) > 5 || (major === 5 && Number(minor) >= 1)
}

/**
 * The Blender at `path`, probed for its version; BLENDER_TOO_OLD under 5.1.
 * @param path - The Blender executable.
 * @returns Blender at `path` with its version.
 */
function probeBlender(path: string): Blender {
  const version = versionOf(path)
  if (version === undefined || !supported(version))
    throw new ToolError(
      'BLENDER_TOO_OLD',
      `Blender ${version ?? 'of unknown version'} at ${path} is too old: this work needs 5.1 or newer.`,
    )
  return { path, version }
}

/**
 * Blender: $BLENDER, else `blender` on PATH, else the macOS app's executable at `macApp`;
 * BLENDER_NOT_FOUND without one, and BLENDER_TOO_OLD under 5.1, which blendkit needs.
 * @param env - The environment that names $BLENDER and PATH.
 * @param macApp - The macOS app's executable, where the app is looked for.
 * @returns The Blender runs use.
 */
export function findBlender(
  env: Readonly<Record<string, string | undefined>>,
  macApp = macAppPath,
): Blender {
  const path = blenderPath(env, macApp)
  if (path === null || !existsSync(path))
    throw new ToolError(
      'BLENDER_NOT_FOUND',
      'Blender was not found: this work needs Blender 5.1 or newer on PATH, or BLENDER set to it.',
    )
  const blender = found.get(path) ?? probeBlender(path)
  found.set(path, blender)
  return blender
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
 * @param blender - The Blender to run.
 * @param run - The script, its arguments and the .blend it opens.
 * @returns The command line.
 */
export function blenderCommand(blender: Readonly<Blender>, run: Readonly<ScriptRun>): string[] {
  return [
    blender.path,
    '-b',
    '--factory-startup',
    ...(run.blend === undefined ? [] : [run.blend]),
    '--python-exit-code',
    '1',
    // JSON's string is a Python string literal for any path.
    '--python-expr',
    `import sys; sys.path.insert(0, ${JSON.stringify(pythonDir)})`,
    '--python',
    run.script,
    '--',
    ...run.args,
  ]
}
