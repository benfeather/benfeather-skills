import { asToolError } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { devEnvironment, usesNix } from '../core/dev-shell.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { onPath } from '../core/on-path.ts'

/**
 * One gate tool: whether the gate can run it, where it was looked for (the checkout's dev shell, or
 * the caller's own PATH) and the file found.
 */
export type GateTool = Readonly<{
  available: boolean
  from: 'dev shell' | 'PATH'
  path?: string
  error?: string
}>

/**
 * Where the gate and engine runs take their programs: the environment, or why the dev shell gave
 * none, and where it came from.
 */
export type GateEnvironment = Readonly<
  { from: GateTool['from'] } & ({ env: Context['env'] } | { error: string })
>

/**
 * The environment format, check and engine operations run their commands in: the dev shell when
 * the checkout has one (taken here only when built already, unless the caller is in it), else the
 * caller's own. A dev shell that can't be entered gives its reason instead.
 * @param ctx - The operation's context.
 * @returns The environment, or why the dev shell gave none.
 */
export async function gateEnvironment(ctx: Context): Promise<GateEnvironment> {
  if ((ctx.env['GODOT_CLI_SHELL'] ?? '') !== '') return { env: ctx.env, from: 'dev shell' }
  if (!usesNix(ctx.ws)) return { env: ctx.env, from: 'PATH' }
  try {
    return { env: await devEnvironment(ctx.ws, { readOnly: true }), from: 'dev shell' }
  } catch (error) {
    return { error: asToolError(error, false).message, from: 'dev shell' }
  }
}

/**
 * The profile's GDScript format and lint commands, each resolved where the gate resolves it, so
 * doctor reports what the gate can use rather than what the caller's PATH holds. The dev shell is
 * never built, nor its flake.lock updated, here: an unbuilt one reports each tool unavailable, with
 * the reason.
 *
 * @param ctx - The checkout whose profile names the commands
 * @param where - The gate's environment
 * @returns Each command's name mapped to its availability, source and resolved path
 * @throws Any failure other than the dev shell's, such as a profile naming no command
 */
export function gateTools(ctx: Context, where: GateEnvironment): Record<string, GateTool> {
  const { format } = config(ctx.ws)
  const names = [
    present(format.gdscript[0], 'a gdscript format command'),
    present(format.lint[0], 'a lint command'),
  ]
  const { from } = where
  return Object.fromEntries(
    names.map((name): [string, GateTool] => {
      if (!('env' in where)) return [name, { available: false, from, error: where.error }]
      const path = onPath(name, where.env, ctx.ws.root)
      return [name, path === null ? { available: false, from } : { available: true, from, path }]
    }),
  )
}
