import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { git, pidNamespace, type Workspace, ownEnv } from '@benfeather-skills/engine-runtime'
import { waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { afterEach, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { privateCommand } from '../../src/core/environment.ts'
import { runFolderVariable } from './leftovers.ts'
import { asOnLinux } from './like-linux.ts'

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

export { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
export { testLimitMs, until, waitLimitMs } from '@benfeather-skills/vitest-setup/waits'

/** The seconds an operation gets where its timeout isn't what the test is about: no load uses them up. */
export const unhurriedS = waitLimitMs / 1000

export const packageRoot = resolve(import.meta.dirname, '../..')
export const cliPath = join(packageRoot, 'src/cli.ts')
/** Where tests make their fixtures and fakes: this run's own folder (support/leftovers.ts). */
export const scratch = defined(ownEnv()[runFolderVariable], runFolderVariable)
// Engine runs start off the network: in a private network namespace on Linux, which some runners
// (Ubuntu 24.04's AppArmor) forbid, and in a loopback-only sandbox-exec on macOS, which one sandbox
// inside another (Nix's build) forbids. The tests that start an engine, even a fake one, skip there.
const isolates = (): boolean => {
  try {
    return Bun.spawnSync(privateCommand(['true'])).exitCode === 0
  } catch {
    return false
  }
}
export const isolation = isolates()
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

/** How much of a log's end a failed test shows. */
const shownLogLines = 40

/**
 * Prints the end of each log a checkout's jobs kept, before a failed test's fixture goes with them.
 * @param ws - The checkout.
 */
function showLogs(ws: Workspace): void {
  for (const name of new Bun.Glob('jobs/*/logs/*.log').scanSync({ cwd: ws.state })) {
    const end = readFileSync(join(ws.state, name), 'utf8').trimEnd().split('\n')
    process.stderr.write(`${name}, its end:\n${end.slice(-shownLogLines).join('\n')}\n`)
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
  afterEach(({ task }) => {
    for (const f of made.splice(0)) {
      if (task.result?.state === 'fail') showLogs(f.ws)
      f.close()
    }
  })
  return (files = {}) => {
    const f = fixture(files)
    made.push(f)
    return f
  }
}

// The tests that need what a machine may lack (Godot, or Linux's /proc, Xvfb, sway and namespaces)
// skip there, each with a note naming what it needs and the CI job that runs it.

/** The CI job that runs the tests needing Linux, with everything they use installed (#90). */
const linuxJob = 'engine-tests'

/**
 * A skipped Linux test's note: what it needs, and the CI job that runs it.
 * @param needs - What the test needs.
 * @returns The note.
 */
const linuxNote = (needs: string): string => `needs ${needs}; CI's ${linuxJob} job runs it`

/**
 * Vitest's `it` for tests that need what `available` says this machine has: where it is missing,
 * each test skips with `note`.
 * @param available - Whether this machine has what the tests need.
 * @param note - Why they skip.
 * @param around - What each test runs inside, if anything.
 * @returns The `it` to declare them with.
 */
function needing(
  available: boolean,
  note: string,
  around = (test: () => Promise<void>): Promise<void> => test(),
): typeof it {
  return it.extend<{ needs: undefined }>({
    needs: [
      async ({ skip }, use) => {
        skip(!available, note)
        await around(() => use(undefined))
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

/** Tests that start an engine, a fake one included, kept off the network. */
export const inIsolation = onLinux(
  isolation,
  'to keep engine runs off the network (unshare and ip, or sandbox-exec)',
)
/** Tests of what engine runs do on Linux alone, such as its private displays (asOnLinux). */
export const likeLinux = needing(
  isolation,
  linuxNote('to keep engine runs off the network'),
  asOnLinux,
)
/** Tests that mount a folder in a mount namespace of their own. */
export const withMounts = onLinux(isolation && process.platform === 'linux', 'a mount namespace')
/** Tests of what godot-cli reads in /proc that no other OS gives: which process is an Xvfb. */
export const withProcfs = onLinux(existsSync('/proc/self/comm'), '/proc')
/** Tests that tell a record from another pid namespace apart, which macOS has none of. */
export const inPidNamespaces = onLinux(pidNamespace() !== '', 'pid namespaces')
/** Tests that run the real Godot, headless. */
export const withGodot = onLinux(
  isolation && has(ownEnv()['GODOT'] ?? 'godot'),
  'Godot, kept off the network',
)
/** Tests that draw in software on a private Xvfb display, off Linux a stand-in (asOnLinux). */
export const withXvfb = needing(
  isolation && (process.platform !== 'linux' || has('Xvfb')),
  linuxNote('Xvfb in a private network namespace'),
  asOnLinux,
)
/** Tests of the real Xvfb in and out of private networks, which only Linux has. */
export const betweenNetworks = onLinux(
  process.platform === 'linux' && isolation && has('Xvfb'),
  'Xvfb and private network namespaces',
)
/** How a drawn test's runs draw: in software on Linux's private Xvfb, on macOS with its GPU. */
export const drawnRender = process.platform === 'darwin' ? 'gpu' : 'software'
/** Whether drawn runs have a display: an Xvfb of their own, or a Mac's desktop session. */
export const drawing =
  isolation &&
  (process.platform === 'darwin'
    ? Bun.spawnSync(['launchctl', 'managername']).stdout.toString().trim() === 'Aqua'
    : has('Xvfb'))
/** Tests that draw, with {@link drawnRender}. */
export const withDrawing = onLinux(drawing, "Xvfb or a Mac's desktop session, off the network")
/** Tests of what a drawn run does to the desktop of the Mac it draws on. */
export const onMacDesktop = needing(
  process.platform === 'darwin' && drawing,
  "needs a Mac's desktop session",
)
/** Tests of a private Wayland display's runtime folder, which GNU `rm --one-file-system` removes. */
export const withGnuRm = onLinux(
  Bun.spawnSync(['rm', '-f', '--one-file-system', join(scratch, 'none')]).exitCode === 0,
  "GNU's rm --one-file-system",
)
