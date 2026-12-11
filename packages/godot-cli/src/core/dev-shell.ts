// The checkout's Nix dev shell: whether operations enter it, and its environment.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { cleanEnv, ToolError, type Workspace, ownEnv } from '@benfeather-skills/engine-runtime'

import { config } from './config.ts'
import { flakeDir, flakeRef } from './flake.ts'
import { onPath } from './on-path.ts'

/**
 * Whether operations enter the checkout's Nix dev shell: the profile asks for it (nix, or auto with
 * a flake), GODOT_CLI_NO_NIX doesn't turn it off, and they are not in it already. The dev shell
 * marks itself with GODOT_CLI_SHELL; IN_NIX_SHELL alone may be another project's shell, nix shell
 * or direnv's, without this flake's tools.
 * @param ws - The checkout.
 * @returns Whether operations enter the checkout's Nix dev shell.
 */
export function usesNix(ws: Workspace): boolean {
  const { devShell } = config(ws)
  if ((ownEnv()['GODOT_CLI_SHELL'] ?? '') !== '' || ownEnv()['GODOT_CLI_NO_NIX'] === '1')
    return false
  if (devShell === 'none') return false
  return devShell === 'nix' || existsSync(join(flakeDir(ws), 'flake.nix'))
}

function envEntry(entry: string): [string, string] {
  const equal = entry.indexOf('=')
  return [entry.slice(0, equal), entry.slice(equal + 1)]
}

/** How `nix develop` enters the dev shell: its extra options, and what its failure says. */
type NixEntry = Readonly<{ options: readonly string[]; failure: string }>

const building: NixEntry = { options: [], failure: 'Cannot enter the pinned development shell.' }

// Options that keep `nix develop` from building the shell (locally or on a remote builder),
// substituting it, or rewriting flake.lock: an unbuilt shell or a stale lock fails at once. Nix has
// no switch against fetching a locked input's source missing from the store, so that may still
// download (a fresh clone, a nixpkgs bump).
const builtOnly: NixEntry = {
  options: [
    '--offline',
    '--no-update-lock-file',
    '--option',
    'max-jobs',
    '0',
    '--option',
    'builders',
    '',
  ],
  failure:
    'The pinned development shell is not built (or flake.lock is out of date), and this check never builds it or updates the lock: run a dev-shell operation (format, check) or `nix develop` in the checkout first.',
}

async function nixEnvironment(
  ws: Workspace,
  entry: NixEntry,
): Promise<Record<string, string | undefined>> {
  if (onPath('nix', cleanEnv()) === null)
    throw new ToolError(
      'DEVSHELL_UNAVAILABLE',
      'The project profile requires Nix, but nix is not installed.',
    )
  const proc = Bun.spawn(
    [
      'nix',
      'develop',
      flakeRef(flakeDir(ws)),
      ...entry.options,
      '--option',
      'warn-dirty',
      'false',
      '--command',
      'env',
      '-0',
    ],
    { cwd: ws.root, env: cleanEnv(), stdout: 'pipe', stderr: 'pipe' },
  )
  const [output, error, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0)
    throw new ToolError('DEVSHELL_UNAVAILABLE', entry.failure, error, { retryable: true })
  return Object.fromEntries(
    output
      .split('\0')
      .filter((entry) => entry !== '')
      .map((entry) => envEntry(entry)),
  )
}

/**
 * The environment of `ws`'s dev shell, entering Nix once per invocation, only for operations that
 * need external development tools (discovery, help, Markdown operations, job inspection and tests
 * work with Bun alone); the clean environment when the checkout uses no Nix.
 *
 * @param ws - The checkout.
 * @param options - Its options.
 * @param options.readOnly - The read only.
 * @param readOnly - For a read-only caller (doctor): take the shell only when it is built already,
 *   never building it or updating flake.lock (builtOnly), failing DEVSHELL_UNAVAILABLE otherwise.
 * @returns The environment of `ws`'s dev shell, entering Nix once per invocation.
 */
export function devEnvironment(
  ws: Workspace,
  { readOnly = false } = {},
): Promise<Record<string, string | undefined>> {
  if (!usesNix(ws)) return Promise.resolve(cleanEnv())
  return nixEnvironment(ws, readOnly ? builtOnly : building)
}
