import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { git, pidNamespace, type Workspace, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'

/** The godot-cli package, and its command line. */
/**
 * The value, or a thrown error when it is missing: a test's narrowing for what must be there.
 * @param value - The value.
 * @param what - What it is, as a message names it.
 * @returns The value, or a thrown error when it is missing.
 */
export function defined<T>(value: T, what = 'value'): NonNullable<T> {
  if (value === undefined || value === null) throw new Error(`expected ${what} to be defined`)
  return value
}

/**
 * Sets an environment variable, or deletes it when `value` is undefined: a test's restore.
 * @param name - The name.
 * @param value - The value.
 */
export function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete ownEnv()[name]
  else ownEnv()[name] = value
}

/**
 * Waits until `done` holds, checking every few milliseconds, and fails once `timeoutMs` passes
 * without it. The cap is generous, so a loaded host only slows the wait (#100).
 * @param done - Whether it is done.
 * @param timeoutMs - The timeout ms.
 */
export async function poll(done: () => boolean, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`poll: the condition never held in ${timeoutMs} ms`)
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(10)
  }
}

export const packageRoot = resolve(import.meta.dirname, '../..')
export const cliPath = join(packageRoot, 'src/cli.ts')
/** Where tests make their fixtures, fakes and pools. */
export const scratch = join(tmpdir(), 'godot-cli-tests')
// Engine runs start in a private network namespace; some runners (Ubuntu 24.04's AppArmor) forbid
// unprivileged ones, and macOS has none, so the tests that start an engine, even a fake one, skip
// there. Nix's Linux sandbox allows them, and the toolset's check gives it unshare and ip.
export const isolation =
  process.platform === 'linux' &&
  Bun.which('unshare') !== null &&
  Bun.which('ip') !== null &&
  Bun.spawnSync(['unshare', '-rn', 'sh', '-c', 'ip link set lo up']).exitCode === 0
// godot-cli finds a checkout's open editors in /proc (core/editors.ts), which macOS has none of, so
// the tests of an open editor, a fake one included, skip there.
export const procfs = existsSync('/proc/self/cmdline')
// A pinned project copies its sources by reflink, and falls back to links where the filesystem has
// none (ext4, GitHub's runners): the tests of the copies skip there.
const reflinks = ((): boolean => {
  mkdirSync(scratch, { recursive: true })
  const probe = mkdtempSync(join(scratch, 'reflink-'))
  try {
    writeFileSync(join(probe, 'a'), 'a')
    copyFileSync(join(probe, 'a'), join(probe, 'b'), constants.COPYFILE_FICLONE_FORCE)
    return true
  } catch {
    return false
  } finally {
    rmSync(probe, { recursive: true, force: true })
  }
})()
// A record from another pid namespace is told apart only where this process reads its own (Linux):
// elsewhere every record is observable, and the tests of foreign ones skip.
const namespaces = pidNamespace() !== ''
/**
 * A committed Git checkout holding the initial files, as setup leaves one: with an import cache (an
 * empty .godot/) unless `setUp` is false, since the operations that start Godot refuse a checkout
 * without one. It lies in `under`, the tests' scratch folder unless a test names another.
 * @param initial - The initial.
 * @param options - Its options.
 * @param options.setUp - The set up.
 * @param options.under - The under.
 * @returns A committed Git checkout holding the initial files, as setup leaves one.
 */
export function fixture(
  initial: Readonly<Record<string, string>> = {},
  { setUp = true, under = scratch } = {},
): {
  ws: Workspace
  write: (path: string, text: string) => void
  /** The fixture's changed and new files, as `git status --porcelain` lists them. */
  changes: () => string[]
  close: () => void
} {
  mkdirSync(under, { recursive: true })
  const root = mkdtempSync(join(under, 'fixture-'))
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  Bun.spawnSync(['git', 'init', '--quiet', root])
  git(root, ['config', 'user.name', 'Tool tests'])
  git(root, ['config', 'user.email', 'tools@example.test'])
  write('.gitignore', '.tmp/\n')
  write(
    'godot-cli.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      policies: { names: true },
      editor: { mainCheckoutOnly: true },
      scenarios: { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' },
    }),
  )
  write('README.md', '# Fixture\n')
  for (const [path, text] of Object.entries(initial)) write(path, text)
  git(root, ['add', '.'])
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Fixture'])
  if (setUp) mkdirSync(join(root, '.godot'), { recursive: true })
  return {
    ws: workspace(root),
    write,
    changes: () => git(root, ['status', '--porcelain']).split('\n'),
    close: () => {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

/** The folder of its repository a subfolder fixture's project lies in. */
export const projectFolderName = 'game'

/**
 * A fixture's files for a project in a subfolder of its repository: `files` and project.godot in
 * {@link projectFolderName}, beside a folder of the repository's own.
 * @param files - The files.
 * @returns A fixture's files for a project in a subfolder of its repository.
 */
export function inSubfolder(files: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    'tools/notes.md': '# Notes\n',
    [`${projectFolderName}/project.godot`]: 'config_version=5\n',
    ...Object.fromEntries(
      Object.entries(files).map(([path, text]) => [`${projectFolderName}/${path}`, text]),
    ),
  }
}

/**
 * Sets up fixtures for a test file's tests; each is removed after the test that made it.
 * @returns What it gives.
 */
export function useFixtures(): (
  files?: Readonly<Record<string, string>>,
) => ReturnType<typeof fixture> {
  const made: ReturnType<typeof fixture>[] = []
  afterEach(() => {
    for (const f of made.splice(0)) f.close()
  })
  return (files = {}) => {
    const f = fixture(files)
    made.push(f)
    return f
  }
}

// The tests that need Linux (a network namespace, /proc, Xvfb, sway, GNU rm, Godot) skip where it
// is missing, each with a note naming what it needs and the CI job that runs it.

/** The CI job that runs the tests needing Linux, with everything they use installed (#90). */
const linuxJob = 'engine-tests'

/**
 * A skipped Linux test's note: what it needs, and the CI job that runs it.
 * @param needs - What the test needs.
 * @returns The note.
 */
export const linuxNote = (needs: string): string => `needs ${needs}; CI's ${linuxJob} job runs it`

/**
 * Vitest's `it` for tests that need what `available` says this machine has: where it is missing,
 * each test skips with `note`.
 * @param available - Whether this machine has what the tests need.
 * @param note - Why they skip.
 * @returns The `it` to declare them with.
 */
function needing(available: boolean, note: string): typeof it {
  return it.extend<{ needs: undefined }>({
    needs: [
      async ({ skip }, use) => {
        skip(!available, note)
        await use(undefined)
      },
      { auto: true },
    ],
  })
}

/**
 * Vitest's `it` for tests that need `needs`, which `available` says this machine has: where it is
 * missing, each test skips, noting what it needs and that CI's Linux job runs it.
 * @param available - Whether this machine has what the tests need.
 * @param needs - What they need, for the note.
 * @returns The `it` to declare them with.
 */
export const onLinux = (available: boolean, needs: string): typeof it =>
  needing(available, linuxNote(needs))

/** Tests of the macOS sandbox engine runs play in. */
export const onMac = needing(process.platform === 'darwin', 'needs macOS (sandbox-exec)')

/** Tests of a pinned project's reflink copies, which the tests' scratch folder must take. */
export const withReflinks = needing(
  reflinks,
  "needs reflinks (btrfs, XFS, APFS) in the tests' scratch folder",
)

/**
 * Whether `tool` is on PATH.
 * @param tool - The tool.
 * @returns Whether `tool` is on PATH.
 */
const has = (tool: string): boolean => Bun.which(tool) !== null

/** Tests that start an engine, a fake one included, in a private network namespace. */
export const inNamespace = onLinux(isolation, 'a private network namespace (unshare and ip)')
/** Tests of what godot-cli reads in /proc: open editors, process command lines. */
export const withProcfs = onLinux(procfs, '/proc')
/** Tests that tell a record from another pid namespace apart. */
export const inPidNamespaces = onLinux(namespaces, 'pid namespaces')
/** Tests that run the real Godot, headless. */
export const withGodot = onLinux(
  isolation && has(ownEnv()['GODOT'] ?? 'godot'),
  'Godot in a private network namespace',
)
/** Tests that draw on a private Xvfb display. */
export const withXvfb = onLinux(isolation && has('Xvfb'), 'Xvfb in a private network namespace')
/** Tests of a private Wayland display's runtime folder, which Linux's `rm --one-file-system` removes. */
export const withGnuRm = onLinux(process.platform === 'linux', "Linux's rm --one-file-system")
