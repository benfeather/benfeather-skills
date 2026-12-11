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

/** The environment the gate runs its commands in, and where it came from. */
type GateEnvironment = Readonly<{ env: Context['env']; from: GateTool['from'] }>

/**
 * The environment format and check scripts run their commands in: the dev shell when the checkout
 * has one (taken here only when built already, unless the caller is in it), else the caller's own.
 * @param ctx - The operation's context.
 * @returns The environment format and check scripts run their commands in.
 */
async function gateEnvironment(ctx: Context): Promise<GateEnvironment> {
  if ((ctx.env['GODOT_CLI_SHELL'] ?? '') !== '') return { env: ctx.env, from: 'dev shell' }
  if (!usesNix(ctx.ws)) return { env: ctx.env, from: 'PATH' }
  return { env: await devEnvironment(ctx.ws, { readOnly: true }), from: 'dev shell' }
}

/**
 * The profile's GDScript format and lint commands, each resolved as the gate resolves it, so doctor
 * reports what the gate can use rather than what the caller's PATH holds. The dev shell is never
 * built, nor its flake.lock updated, here: an unbuilt one reports each tool unavailable, with the
 * reason.
 *
 * @param ctx - The checkout whose profile names the commands, and the caller's environment
 * @returns Each command's name mapped to its availability, source and resolved path
 * @throws Any failure other than the dev shell's, such as a profile naming no command
 */
export async function gateTools(ctx: Context): Promise<Record<string, GateTool>> {
  const { format } = config(ctx.ws)
  const names = [
    present(format.gdscript[0], 'a gdscript format command'),
    present(format.lint[0], 'a lint command'),
  ]
  let found: GateEnvironment
  try {
    found = await gateEnvironment(ctx)
  } catch (error) {
    const failed: GateTool = {
      available: false,
      from: 'dev shell',
      error: asToolError(error, false).message,
    }
    return Object.fromEntries(names.map((name) => [name, failed]))
  }
  const { env, from } = found
  return Object.fromEntries(
    names.map((name): [string, GateTool] => {
      const path = onPath(name, env, ctx.ws.root)
      return [name, path === null ? { available: false, from } : { available: true, from, path }]
    }),
  )
}
