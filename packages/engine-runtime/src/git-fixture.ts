// A real git repository in a scratch folder, driven through git itself, for tests of git facts.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { afterEach } from 'vitest'

import { gitPlace } from './git-place.ts'
import { cleanEnv } from './git.ts'
import { checkout } from './scratch-checkout.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/** A scratch repository: its workspace, git in it, and file edits. */
export type Repo = {
  readonly ws: Workspace
  /** Git's trimmed output for `args`; `env` is added to the clean environment, index included. */
  readonly git: (args: readonly string[], env?: Readonly<Record<string, string>>) => string
  readonly write: (path: string, text: string) => void
  readonly remove: (path: string) => void
  /** Stages everything and commits it, returning the new commit. */
  readonly commit: (message: string) => string
}

const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

function runGit(root: string, args: readonly string[], env: Readonly<Record<string, string>>) {
  const proc = Bun.spawnSync(['git', ...args], {
    cwd: root,
    env: { ...cleanEnv(), ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0)
    throw new Error(`git ${args.join(' ')}: ${proc.stderr.toString().trim()}`)
  return proc.stdout.toString().trim()
}

/**
 * A folder that is no git checkout, removed after the test.
 * @returns The folder's workspace.
 */
export function plainFolder(): Workspace {
  const made = checkout('plain')
  closers.push(made.close)
  return made.ws
}

/**
 * A repository on `main` whose first commit holds `files`, removed after the test.
 * @param files - The first commit's files, by path.
 * @returns The repository.
 */
export function repo(files?: Readonly<Record<string, string>>): Repo {
  const made = checkout('git')
  closers.push(made.close)
  const ws: Workspace = { ...made.ws, gitRoot: made.ws.root }
  const git = (args: readonly string[], env: Readonly<Record<string, string>> = {}) =>
    runGit(ws.root, args, env)
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(ws.root, path)), { recursive: true })
    writeFileSync(join(ws.root, path), text)
  }
  const commit = (message: string) => {
    git(['add', '-A'])
    git(['commit', '-qm', message])
    return git(['rev-parse', 'HEAD'])
  }
  git(['init', '-q', '-b', 'main'])
  const settings: readonly (readonly [string, string])[] = [
    ['user.name', 'Fixture'],
    ['user.email', 'fixture@example.invalid'],
    ['commit.gpgsign', 'false'],
    ['core.hooksPath', '/dev/null'],
  ]
  for (const [key, value] of settings) git(['config', key, value])
  for (const [path, text] of Object.entries(files ?? { 'README.md': '# Fixture\n' }))
    write(path, text)
  commit('Start')
  return {
    ws,
    git,
    write,
    remove: (path) => {
      rmSync(join(ws.root, path), { recursive: true, force: true })
    },
    commit,
  }
}

/**
 * The workspace of the repository's folder at `path`, its git facts as git gives them.
 * @param r - The repository.
 * @param path - The folder, relative to the repository's root.
 * @returns The folder's workspace.
 */
export function folderOf(r: Repo, path: string): Workspace {
  const root = join(r.ws.root, path)
  return { ...r.ws, root, ...gitPlace(root) }
}

/**
 * The ToolError `act` throws; fails the test when it throws none.
 * @param act - What should throw.
 * @returns The ToolError it threw.
 */
export function refusal(act: () => unknown): ToolError {
  try {
    act()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error('nothing was refused')
}
