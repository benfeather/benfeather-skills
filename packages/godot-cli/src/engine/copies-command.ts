import { join, resolve } from 'node:path'

import { ToolError } from 'dev-runtime'

import { config } from '../core/config.ts'
import { engineMemory } from '../core/engine-limits.ts'
import { privateCommand } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'

/**
 * Several copies of the main scene on one private network, through the play worker, and the new
 * folder it logs each copy in (copy_N.log, and copy_N.exit once that copy ends).
 *
 * @param ctx - The checkout the copies play in
 * @param env - The environment they play in
 * @param input - What play was asked for: how many copies, their port, game options, any scene
 * @throws INVALID_ARGUMENT for a scene, which plays one copy; FEATURE_NOT_CONFIGURED without the
 *   profile's scenarios, which hold the multiplayer flags
 */
export function copiesCommand(
  ctx: Context,
  env: Readonly<Record<string, string | undefined>>,
  input: Readonly<{
    copies: number
    port: number
    forward: readonly string[]
    scene?: string | undefined
  }>,
): Readonly<{ command: string[]; dir: string }> {
  if (input.scene !== undefined)
    throw new ToolError('INVALID_ARGUMENT', 'scene plays one copy; drop --copies or --scene.')
  if (!config(ctx.ws).scenarios)
    throw new ToolError(
      'FEATURE_NOT_CONFIGURED',
      'Configure the project multiplayer flags in scenarios before launching multiple copies.',
    )
  const dir = join(ctx.ws.root, '.tmp/godot-dev/play', String(Date.now()))
  const command = privateCommand(
    [
      process.execPath,
      resolve(import.meta.dirname, '../workers/play.ts'),
      ctx.ws.root,
      dir,
      String(input.copies),
      String(input.port),
      ...input.forward,
    ],
    engineMemory(ctx.ws, input.copies),
    env,
  )
  return { command, dir }
}
