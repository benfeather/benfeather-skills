import { realpath } from 'node:fs/promises'

import type { Exec } from './exec.ts'

/** The Nix store. It can hold copies of repos and skills, so a sealed command sees only the parts it needs. */
const STORE = '/nix/store'

/** Folders holding the system's own programs and libraries. */
const SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib64']

/** On NixOS, the links in {@link SYSTEM_DIRS} that lead into the store: the shell, `env` and the loader. */
const SYSTEM_LINKS = [
  '/bin/sh',
  '/usr/bin/env',
  '/lib64/ld-linux-x86-64.so.2',
  '/lib/ld-linux-aarch64.so.1',
]

/**
 * What programs read of the system besides {@link SYSTEM_DIRS}: users, name lookup, time zones, TLS
 * roots, and what a prebuilt binary (nix-ld) and Vulkan load on NixOS.
 */
const SYSTEM_FILES = [
  '/etc/passwd',
  '/etc/group',
  '/etc/nsswitch.conf',
  '/etc/hosts',
  '/etc/resolv.conf',
  '/etc/services',
  '/etc/localtime',
  '/etc/zoneinfo',
  '/etc/ssl/certs/ca-certificates.crt',
  '/etc/ssl/certs/ca-bundle.crt',
  '/etc/ld.so.cache',
  '/etc/alternatives',
  '/run/current-system/sw/share/nix-ld/lib',
  '/run/opengl-driver',
]

/** Variables naming a file of TLS roots. */
export const CERT_VARS = ['SSL_CERT_FILE', 'NIX_SSL_CERT_FILE']

/** What a seal is built for. */
export interface SealRequest {
  /** The only folders the commands may write, each shown at its own path. */
  readonly folders: readonly [string, ...string[]]
  /** An empty folder on disk that the commands see as `/tmp`. */
  readonly tmpDir: string
  /** The commands' environment. Its `PATH` decides which programs they see. */
  readonly env: Readonly<Record<string, string>>
  /** The program the seal is for, found on that `PATH`. */
  readonly program: string
  /** Runs commands unsealed. */
  readonly exec: Exec
}

/** A way to run sealed commands, or why this machine has none. */
export type Sealing = { readonly exec: Exec } | { readonly refusal: string }

/** Builds a way to run commands that see none of the machine's homes, temp files or repos. */
export type Seal = (request: SealRequest) => Promise<Sealing>

/** A path a command uses, and the file it leads to. */
export interface Followed {
  readonly path: string
  readonly real: string
}

/**
 * Says whether a path is a folder or lies in it.
 *
 * @param path - The path.
 * @param folder - The folder.
 * @returns Whether it does.
 */
function isWithin(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`)
}

/**
 * Follows each path to its file, leaving out the ones this machine lacks.
 *
 * @param paths - The paths, or undefined for an unset one.
 * @returns Each path once, with its file.
 */
export async function follow(paths: readonly (string | undefined)[]): Promise<Followed[]> {
  const present = [...new Set(paths)].filter((path) => path !== undefined)
  const found = await Promise.all(
    present.map(async (path) => {
      const real = await realpath(path).catch(() => undefined)
      return real === undefined ? [] : [{ path, real }]
    }),
  )
  return found.flat()
}

/**
 * Finds the store folders that files in the store need: their own, and all those refer to.
 *
 * @param files - Paths, of which those outside the store are ignored.
 * @param exec - Runs `nix-store`.
 * @returns The folders, or why they can't be listed.
 */
export async function storeClosure(
  files: readonly string[],
  exec: Exec,
): Promise<readonly string[] | { readonly refusal: string }> {
  const inStore = files.filter((file) => file.startsWith(`${STORE}/`))
  const roots = new Set(inStore.map((file) => file.split('/').slice(0, 4).join('/')))
  const { exitCode, stdout, stderr } = await exec([
    'nix-store',
    '--query',
    '--requisites',
    ...roots,
  ])
  return exitCode === 0
    ? stdout.split('\n').filter((line) => line !== '')
    : { refusal: `nix-store can’t list what the agent’s programs need: ${stderr.trim()}` }
}

/**
 * An environment's `PATH`.
 *
 * @param env - The environment.
 * @returns Its `PATH`, empty when unset.
 */
export function pathOf(env: SealRequest['env']): string {
  return env['PATH'] ?? ''
}

/**
 * Finds the `PATH` folders a seal shows: those in the store, the system or the request's folders.
 *
 * @param request - What the seal is for.
 * @param request.env - The environment.
 * @param request.folders - Its folders.
 * @param systemDirs - The system's folders.
 * @returns Them, in `PATH`'s order.
 */
export function shownPath(
  { env, folders }: Pick<SealRequest, 'env' | 'folders'>,
  systemDirs: readonly string[],
): string[] {
  const visible = [STORE, ...systemDirs, ...folders]
  return pathOf(env)
    .split(':')
    .filter((dir) => visible.some((folder) => isWithin(dir, folder)))
}

/** What sealed commands see of the machine. */
interface View {
  /** bwrap's flags that show it, all read-only. */
  readonly flags: readonly string[]
  /** The `PATH` folders among it. */
  readonly path: string
}

/**
 * Finds what sealed commands need to see of the machine: the system's own files, the folders on
 * `PATH` in the store or the system, the programs, and all those refer to in the store. A link
 * into the store is shown as a link, and the store folders it needs on their own.
 *
 * @param request - The folders and environment.
 * @param programs - More programs to show, by their files.
 * @returns The view, or why it can't be found.
 */
async function viewFor(
  request: SealRequest,
  programs: readonly string[],
): Promise<View | { readonly refusal: string }> {
  const { env, exec } = request
  const [dirs, links, files] = await Promise.all([
    follow(SYSTEM_DIRS),
    follow(SYSTEM_LINKS),
    follow([...SYSTEM_FILES, ...CERT_VARS.map((name) => env[name])]),
  ])
  const path = shownPath(request, SYSTEM_DIRS)
  const linked = [...links, ...files].map(({ real }) => real)
  const store = await storeClosure([...path, ...linked, ...programs], exec)
  if ('refusal' in store) return store
  const flags = [
    ...dirs.flatMap(({ path: dir, real }) => ['--ro-bind', real, dir]),
    ...store.flatMap((dir) => ['--ro-bind', dir, dir]),
    ...files.flatMap(({ path: file, real }) =>
      isWithin(real, STORE) ? ['--symlink', real, file] : ['--ro-bind', real, file],
    ),
    ...programs.flatMap((file) => (isWithin(file, STORE) ? [] : ['--ro-bind', file, file])),
  ]
  return { flags, path: path.join(':') }
}

/** A machine's own way to seal, once it knows what to show. */
export interface Wrapping {
  /** Makes a command into one that runs sealed, in a folder. */
  readonly wrap: (command: readonly string[], cwd: string) => readonly string[]
  /** Variables that differ inside the seal. */
  readonly seen: Readonly<Record<string, string>>
  /** The folder a command runs in when it names none. */
  readonly cwd: string
  /** The program that seals, for a refusal. */
  readonly name: string
  /** The file of the program the seal is for. */
  readonly file: string
  readonly request: SealRequest
}

/**
 * Runs commands through a machine's way to seal, after trying it on git and a shell: no agent can
 * work without them, so a `PATH` that loses them is found before one starts.
 *
 * @param wrapping - The way to seal, and what it is for.
 * @returns How to run commands sealed, or why the trial failed.
 */
export async function sealedExec(wrapping: Wrapping): Promise<Sealing> {
  const { wrap, seen, name, file, request } = wrapping
  const sealed: Exec = (command, options = {}) => {
    // The program is run by its file, since its folder on PATH may be hidden
    const inside = command.map((part, at) => (at === 0 && part === request.program ? file : part))
    const { cwd = wrapping.cwd, env = request.env } = options
    return request.exec(wrap(inside, cwd), { ...options, cwd, env: { ...env, ...seen } })
  }
  const trial = await sealed(['sh', '-c', 'git --version'])
  return trial.exitCode === 0
    ? { exec: sealed }
    : { refusal: `${name} can’t run git here, so run in \`nix develop\`: ${trial.stderr.trim()}` }
}

/**
 * Seals commands with bubblewrap, in a mount and process namespace that starts empty. They see the
 * folders, a `/tmp` of their own, the system's programs, and from the Nix store only what the
 * programs on `PATH` need. A `PATH` entry that leads elsewhere, such as a profile in a home, is
 * dropped. The network is the machine's.
 *
 * @param platform - The operating system.
 * @returns The seal. It refuses off Linux, and where bubblewrap is missing or can't run.
 */
export function bubblewrapSeal(platform: NodeJS.Platform): Seal {
  return async (request) => {
    if (platform !== 'linux') {
      return { refusal: `only Linux and macOS can seal an agent, not ${platform}` }
    }
    const { folders, tmpDir, env, program } = request
    const which = (name: string): string | null => Bun.which(name, { PATH: pathOf(env) })
    const [bwrap, found] = [which('bwrap'), which(program)]
    if (bwrap === null || found === null || which('nix-store') === null) {
      return {
        refusal: `a seal needs bwrap, nix-store and ${program} on PATH: run in \`nix develop\``,
      }
    }
    const file = await realpath(found)
    const [shell] = await follow([env['SHELL']])
    const view = await viewFor(request, shell === undefined ? [file] : [file, shell.real])
    if ('refusal' in view) return view

    // The temp folder goes first, since a folder or program may lie in the machine's own
    const flags = [
      '--unshare-pid',
      '--die-with-parent',
      '--proc',
      '/proc',
      '--dev',
      '/dev',
      '--bind',
      tmpDir,
      '/tmp',
      ...view.flags,
      ...folders.flatMap((dir) => ['--bind', dir, dir]),
      '--remount-ro',
      '/',
    ]
    return sealedExec({
      wrap: (command, cwd) => [bwrap, ...flags, '--chdir', cwd, '--', ...command],
      seen: { PATH: view.path, TMPDIR: '/tmp', ...(shell && { SHELL: shell.real }) },
      cwd: folders[0],
      name: 'bwrap',
      file,
      request,
    })
  }
}
