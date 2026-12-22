// Which scripts gdscript-formatter would leave with a constructor past the line limit, as it leaves
// _init's return suffix out of the width it measures.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { run } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { lineWidth, type LintConfig } from './line-limit.ts'

const constructorDeclaration = /^[\t ]*func[\t ]+_init[\t ]*\(/mu

async function overflowingConstructor(
  ctx: Context,
  path: string,
  command: readonly string[],
  { output, lint }: Readonly<{ output: string; lint: LintConfig }>,
): Promise<boolean> {
  const source = readFileSync(localPath(ctx.ws, path, true), 'utf8')
  if (!constructorDeclaration.test(source)) return false

  // Keep the real path for EditorConfig and keep the preview's stdout apart from diagnostics.
  const redirect = 'output=$1; shift; exec "$@" > "$output"'
  const args = [...command, '--stdout', path]
  const preview = await run(['sh', '-c', redirect, 'format-preview', output, ...args], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
  })
  // The normal batch handles formatter failures and exclusions.
  if (preview.exitCode !== 0 || preview.timedOut) return false

  return readFileSync(output, 'utf8')
    .split(/\r?\n/u)
    .some(
      (line) =>
        constructorDeclaration.test(line) && lineWidth(line, lint) > lint['max-line-length'],
    )
}

/**
 * The scripts whose constructor, once formatted, passes the line limit.
 * @param ctx - The operation's context.
 * @param paths - The scripts.
 * @param command - The formatter, at the width it formats them.
 * @param lint - The lint settings, which hold the limit.
 * @returns Those scripts, in order.
 */
export async function overflowingConstructors(
  ctx: Context,
  paths: readonly string[],
  command: readonly string[],
  lint: LintConfig,
): Promise<ReadonlySet<string>> {
  const directory = mkdtempSync(join(tmpdir(), 'godot-cli-format-'))
  const output = join(directory, 'preview.gd')
  const overflow = new Set<string>()
  try {
    for (const path of paths)
      // oxlint-disable-next-line eslint/no-await-in-loop -- one formatter process at a time
      if (await overflowingConstructor(ctx, path, command, { output, lint })) overflow.add(path)
    return overflow
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
