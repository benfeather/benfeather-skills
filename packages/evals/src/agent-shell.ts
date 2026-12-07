import { cp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Where the agent's shell setup sits in the sandbox HOME. */
const SHELL_DIR = '.evals'

/**
 * The login files that source the setup: zsh reads `.zshenv` for every shell and `.zprofile`
 * for a login one, bash reads `.bash_profile` for a login one. Both run after the system's own
 * files, which may rebuild `PATH` (nix-darwin's `/etc/zshenv`, macOS's `path_helper`).
 */
const LOGIN_FILES = ['.zshenv', '.zprofile', '.bash_profile'] as const

/** What the agent's shell gets beyond the sandbox: stub tools first on `PATH`, and variables. */
export interface AgentShell {
  /** A folder of stub tools, or undefined for none. */
  readonly bin: string | undefined
  readonly vars: Readonly<Record<string, string>>
}

/** A written shell setup: the script that applies it, and what the harness's own process carries. */
export interface ShellSetup {
  /** A POSIX shell script that applies the setup when sourced. */
  readonly envFile: string
  /** Variables for the harness's process: the shell's variables, and `PATH` with the stubs first. */
  readonly env: Readonly<Record<string, string>>
}

/**
 * Quotes a value for a POSIX shell.
 *
 * @param value - The value.
 * @returns The value in single quotes, safe to paste into a script.
 */
function quote(value: string): string {
  return `'${value.replaceAll("'", String.raw`'\''`)}'`
}

/**
 * Writes the agent's shell setup into a sandbox HOME: copies the stub tools in, with symlinks
 * resolved so no path leads back to their source, and writes a script that puts them first on
 * `PATH` and exports the variables, sourced by each login file a shell reads.
 *
 * @param home - The sandbox HOME.
 * @param shell - The stub tools and variables.
 * @param parentPath - The `PATH` the harness would otherwise get, or undefined for none.
 * @returns The setup.
 */
export async function writeAgentShell(
  home: string,
  shell: AgentShell,
  parentPath: string | undefined,
): Promise<ShellSetup> {
  const dir = join(home, SHELL_DIR)
  const bin = join(dir, 'bin')
  const envFile = join(dir, 'env.sh')
  await mkdir(dir, { recursive: true })
  if (shell.bin !== undefined) await cp(shell.bin, bin, { recursive: true, dereference: true })
  const exports = Object.entries(shell.vars).map(
    ([name, value]) => `export ${name}=${quote(value)}`,
  )
  const pathLine = shell.bin === undefined ? [] : [`export PATH=${quote(bin)}:"$PATH"`]
  await writeFile(envFile, [...pathLine, ...exports, ''].join('\n'))
  await Promise.all(LOGIN_FILES.map((file) => writeFile(join(home, file), `. ${quote(envFile)}\n`)))
  const path = [
    ...(shell.bin === undefined ? [] : [bin]),
    ...(parentPath === undefined ? [] : [parentPath]),
  ].join(':')
  return { envFile, env: { ...shell.vars, ...(path === '' ? {} : { PATH: path }) } }
}
