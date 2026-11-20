// The selftest's setup: the folder its options put the fixture in, and the GUT folder it copies.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** Where the selftest builds its fixture, whether --keep keeps it there, and GUT's folder. */
export interface Setup {
  readonly root: string
  readonly kept: boolean
  readonly gut: string | null
}

/** Reads --keep DIR and --gut DIR (or $GODOT_DEV_GUT), then makes the fixture's folder. */
export function setUp(
  args: readonly string[],
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): Setup {
  const keep = option(args, '--keep')
  const gut = gutSource(option(args, '--gut') ?? env['GODOT_DEV_GUT'])
  if (keep === undefined)
    return { root: mkdtempSync(join(tmpdir(), 'godot-dev-selftest-')), kept: false, gut }
  return { root: emptyFolder(resolve(keep)), kept: true, gut }
}

/** Removes the fixture, unless --keep named its folder. */
export function tearDown(setup: Setup): void {
  if (!setup.kept) rmSync(setup.root, { recursive: true, force: true })
}

/** The fixture's folder, whether it is gone, and what it ran on: Godot's version and GUT. */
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

/** The folder, made when missing; one holding anything is refused, since the fixture fills it. */
function emptyFolder(root: string): string {
  if (existsSync(root) && readdirSync(root).length > 0)
    throw new Error(`--keep ${root} is not empty`)
  mkdirSync(root, { recursive: true })
  return root
}
