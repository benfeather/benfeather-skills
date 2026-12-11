// The selftest's setup: the folder its options put the fixture in, and the GUT folder it copies.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { poolDirectory, removePool } from '@benfeather-skills/engine-runtime'

import { stateFolder } from '../core/context.ts'

/** Where the selftest builds its fixture, whether --keep keeps it there, and GUT's folder. */
export interface Setup {
  readonly root: string
  readonly kept: boolean
  readonly gut: string | null
}

/**
 * Reads --keep DIR and --gut DIR (or $GODOT_CLI_GUT), then makes the fixture's folder.
 * @param args - The arguments.
 * @param env - The environment it runs under.
 * @returns The setup.
 */
export function setUp(args: readonly string[], env: Readonly<NodeJS.ProcessEnv>): Setup {
  const keep = option(args, '--keep')
  const gut = gutSource(option(args, '--gut') ?? env['GODOT_CLI_GUT'])
  if (keep === undefined)
    return { root: mkdtempSync(join(tmpdir(), 'godot-cli-selftest-')), kept: false, gut }
  return { root: emptyFolder(resolve(keep)), kept: true, gut }
}

/**
 * Removes the fixture's engine slot pool once its runs have ended, keeping it while a process still
 * holds or waits for it, then the fixture itself, unless --keep named its folder.
 * @param setup - The setup.
 */
export function tearDown(setup: Setup): void {
  removePool({ directory: fixturePool(setup.root) })
  if (!setup.kept) rmSync(setup.root, { recursive: true, force: true })
}

/**
 * The pool folder the fixture's runs share: the fixture is a repository of its own, its own main
 * checkout, so it is named after the fixture's folder alone, never one holding it.
 * @param root - The root folder.
 * @returns The pool folder the fixture's runs share.
 */
function fixturePool(root: string): string {
  const real = realpathSync(root)
  return poolDirectory({
    root: real,
    gitRoot: real,
    commonDir: join(real, '.git'),
    mainRoot: real,
    isWorktree: false,
    state: stateFolder(real),
  })
}

/**
 * The fixture's folder, whether it is gone, and what it ran on: Godot's version and GUT.
 * @param setup - The setup.
 * @param version - The version.
 * @returns The fixture's folder, whether it is gone, and what it ran on.
 */
export function fixtureNote(setup: Setup, version: string): string {
  const removed = setup.kept ? '' : ' (removed)'
  const gut = setup.gut === null ? '' : ', GUT'
  return `${setup.root}${removed} (Godot ${version}${gut})`
}

function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name)
  return index < 0 ? undefined : args[index + 1]
}

function gutSource(source: string | undefined): string | null {
  if (source === undefined || source === '') return null
  const path = resolve(source)
  if (!existsSync(join(path, 'gut_cmdln.gd')))
    throw new Error(`${path} has no gut_cmdln.gd: pass an addons/gut folder`)
  return path
}

/**
 * The folder, made when missing; one holding anything is refused, since the fixture fills it.
 * @param root - The root folder.
 * @returns The folder, made when missing.
 */
function emptyFolder(root: string): string {
  if (existsSync(root) && readdirSync(root).length > 0)
    throw new Error(`--keep ${root} is not empty`)
  mkdirSync(root, { recursive: true })
  return root
}
