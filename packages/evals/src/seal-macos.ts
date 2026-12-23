import { readlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'

import {
  CERT_VARS,
  follow,
  isWithin,
  pathOf,
  type Seal,
  sealedExec,
  type SealRequest,
  STORE,
  storeClosure,
} from './seal.ts'

/** macOS's own sandbox launcher. It runs a command under a profile, in the same process. */
const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

/** Folders holding the system's own programs and libraries. `/usr/local` isn't the system's. */
const SYSTEM_DIRS = [
  '/bin',
  '/sbin',
  '/usr/bin',
  '/usr/lib',
  '/usr/libexec',
  '/usr/sbin',
  '/usr/share',
  '/System/Library',
  '/System/Cryptexes',
  '/System/Volumes/Preboot/Cryptexes',
]

/** What programs read of the system besides {@link SYSTEM_DIRS}: users, name lookup, TLS roots, and which shell `sh` is. */
const SYSTEM_FILES = [
  '/etc/group',
  '/etc/hosts',
  '/etc/passwd',
  '/etc/protocols',
  '/etc/resolv.conf',
  '/etc/services',
  '/etc/ssl/cert.pem',
  '/etc/ssl/certs/ca-certificates.crt',
  '/etc/ssl/openssl.cnf',
  '/var/select/sh',
]

/**
 * Variables naming a temp folder. A profile can't show one folder at another's path, so `/tmp` is
 * hidden, and Claude Code, which would keep its shells' state there, is told of the run's own.
 */
const TEMP_VARS = ['TMPDIR', 'TMP', 'TEMP', 'CLAUDE_CODE_TMPDIR']

/** What a sealed command may do with a file it may read. */
const READ = 'file-read* file-test-existence file-map-executable process-exec*'

/**
 * Where `bun --bun` keeps the links that make `node` mean Bun: always in the machine's `/tmp`. Its
 * scripts run on the wrong runtime without them, so they are shown, and made where missing.
 */
const BUN_NODE = '(regex #"^/private/tmp/bun-node-[0-9a-f-]+(/(node|bun))?$")'

/**
 * The rules that hold for every seal. Everything is refused, and a hidden file reads as missing, since
 * programs take a refused one for a fault. Then macOS's own base rules allow what any program needs
 * to start. `/System/Volumes` leads to every other volume, so it is hidden again.
 *
 * A process signals only the sealed ones, and of the machine's services it reaches name lookup and
 * certificate checks: not Spotlight, the keychain, the clipboard or other apps. No rule hides the
 * arguments and environment of the user's other processes from a program that asks the kernel for
 * them (`KERN_PROCARGS2`). macOS's `ps` is setuid, so it is refused, and the dev shell has none.
 */
const BASE_RULES = `(version 1)
(deny default)
(deny file-read* (with errno ENOENT))
(import "system.sb")
(system-network)
(deny file-read* file-test-existence (subpath "/System/Volumes"))
(allow process-fork)
(allow process-info* signal (target same-sandbox))
(allow ipc-posix-shm* ipc-posix-sem* pseudo-tty system-info system-socket)
(allow network-outbound (remote ip) (literal "/private/var/run/mDNSResponder"))
(allow file-test-existence (literal "/var/run/mDNSResponder") (literal "/private/var/run/mDNSResponder"))
(allow network-bind network-inbound (local ip))
(allow mach-lookup
  (global-name "com.apple.SystemConfiguration.configd")
  (global-name "com.apple.TrustEvaluationAgent"))
(allow file-read* file-test-existence (literal "/dev") (subpath "/dev/fd"))
(allow file-read* file-write-data file-ioctl (literal "/dev/tty") (literal "/dev/ptmx"))
(allow ${READ} ${BUN_NODE})
(allow file-write-create
  (require-all ${BUN_NODE} (require-any (vnode-type DIRECTORY) (vnode-type SYMLINK))))`

/** What sealed commands see of the machine, by real path. */
interface View {
  /** Folders they read and run programs from. */
  readonly dirs: readonly string[]
  /** Files they read and run, and the links that lead to some. */
  readonly files: readonly string[]
  /** Folders they also write. */
  readonly writable: readonly string[]
}

/**
 * Finds the folders on the way to some paths.
 *
 * @param paths - The paths.
 * @returns Each folder once: a profile takes longer to start with for each rule in it.
 */
function parents(paths: readonly string[]): string[] {
  const above = paths.flatMap((path) =>
    path.split('/').map((_, depth, parts) => parts.slice(0, depth).join('/') || '/'),
  )
  return [...new Set(above)]
}

/**
 * Writes filters that match paths.
 *
 * @param kind - The filter: a folder and all in it, or one path.
 * @param paths - The paths.
 * @returns A line for each.
 */
function filters(kind: 'subpath' | 'literal', paths: readonly string[]): string {
  return [...new Set(paths)].map((path) => `\n  (${kind} ${JSON.stringify(path)})`).join('')
}

/**
 * Writes the profile that shows a view and nothing else. A folder on the way to something shown
 * can be passed through, but not listed: that is refused rather than missing, or Bun won't start.
 *
 * @param view - What to show.
 * @param view.dirs - Folders to read and run programs from.
 * @param view.files - Files to read and run, and links.
 * @param view.writable - Folders to write too.
 * @returns The profile, in the sandbox's own language.
 */
function profileFor({ dirs, files, writable }: View): string {
  const shown = [...dirs, ...files, ...writable]
  return `${BASE_RULES}
(allow ${READ}${filters('subpath', [...dirs, ...writable])}${filters('literal', files)})
(allow file-write* file-ioctl network-bind network-inbound network-outbound${filters('subpath', writable)})
(allow file-read-metadata file-test-existence${filters('literal', parents(shown))})
(deny file-read-data${filters('literal', parents(writable))})
(allow file-read-data (literal "/"))`
}

/**
 * Finds every link a path leads through, since a sealed command follows only those it is shown.
 *
 * @param path - The path of a file that is there.
 * @returns The path as given, which macOS asks about before following it, its links, and its file.
 */
async function trail(path: string): Promise<string[]> {
  const passed = [path]
  const rest = path.split('/')
  let at = '/'
  for (let part = rest.shift(); part !== undefined; part = rest.shift()) {
    const next = join(at, part)
    // Each link says where the next part is looked for, so they can't be read together
    // oxlint-disable-next-line eslint/no-await-in-loop -- one step decides the next
    const target = await readlink(next).catch(() => undefined)
    if (target === undefined) at = next
    else {
      passed.push(next)
      rest.unshift(...target.split('/'))
      if (target.startsWith('/')) at = '/'
    }
  }
  return [...passed, at]
}

/**
 * Finds what sealed commands need to see of the machine: the system's own files, the folders on
 * `PATH` in the store or the system, the programs, and all those refer to in the store.
 *
 * @param request - The folders and environment.
 * @param programs - More programs to show, by their files.
 * @returns The view and the `PATH` folders among it, or why it can't be found.
 */
async function viewFor(
  request: SealRequest,
  programs: readonly string[],
): Promise<(View & { readonly path: string }) | { readonly refusal: string }> {
  const { folders, tmpDir, env, exec } = request
  const [files, writable] = await Promise.all([
    follow([...SYSTEM_FILES, ...CERT_VARS.map((name) => env[name])]),
    Promise.all([...folders, tmpDir].map((dir) => realpath(dir))),
  ])
  const visible = [STORE, ...SYSTEM_DIRS, ...folders]
  const path = pathOf(env)
    .split(':')
    .filter((dir) => visible.some((folder) => isWithin(dir, folder)))
  const store = await storeClosure([...path, ...files.map(({ real }) => real), ...programs], exec)
  if ('refusal' in store) return store
  const linked = await Promise.all(files.map((file) => trail(file.path)))
  return {
    dirs: [...SYSTEM_DIRS, ...store],
    files: [...linked.flat(), ...programs],
    writable,
    path: path.join(':'),
  }
}

/**
 * Seals commands with macOS's sandbox, under a profile that refuses what it doesn't name. They see
 * the folders, a temp folder of their own that `TMPDIR` names, the system's programs, and from the
 * Nix store only what the programs on `PATH` need. A `PATH` entry that leads elsewhere, such as a
 * profile in a home, is dropped. The network is the machine's. A sealed command can't put another
 * under a sandbox of its own: macOS refuses to nest them.
 *
 * @param request - The folders, environment and program.
 * @returns How to run commands sealed, or why this machine can't.
 */
export const sandboxExecSeal: Seal = async (request) => {
  const { folders, tmpDir, env, program } = request
  const which = (name: string): string | null => Bun.which(name, { PATH: pathOf(env) })
  const found = which(program)
  if (found === null || which('nix-store') === null) {
    return { refusal: `a seal needs nix-store and ${program} on PATH: run in \`nix develop\`` }
  }
  const file = await realpath(found)
  const [shell] = await follow([env['SHELL']])
  const view = await viewFor(request, shell === undefined ? [file] : [file, shell.real])
  if ('refusal' in view) return view
  const [temp, profile] = [await realpath(tmpDir), profileFor(view)]
  return sealedExec({
    wrap: (command) => [SANDBOX_EXEC, '-p', profile, ...command],
    seen: {
      PATH: view.path,
      ...Object.fromEntries(TEMP_VARS.map((name) => [name, temp])),
      ...(shell && { SHELL: shell.real }),
    },
    cwd: folders[0],
    name: 'sandbox-exec',
    file,
    request,
  })
}
