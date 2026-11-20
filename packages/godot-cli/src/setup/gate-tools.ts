import { ToolError } from 'dev-runtime'

import { config } from '../core/config.ts'
import { devEnvironment, usesNix } from '../core/environment.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'

type Environment = Readonly<Record<string, string | undefined>>

/** Where a gate tool was looked for: the checkout's dev shell, or the caller's own PATH. */
type Source = 'dev shell' | 'PATH'

/** One gate tool: whether the gate can run it, where it was looked for and the file found. */
type GateTool = Readonly<{ available: boolean; from: Source; path?: string; error?: string }>

/**
 * The environment format and check scripts run their commands in: the dev shell when the checkout
 * has one (entered here unless the caller is in it already), else the caller's own.
 */
async function gateEnvironment(ctx: Context): Promise<{ env: Environment; from: Source }> {
  if ((ctx.env['GODOT_DEV_SHELL'] ?? '') !== '') return { env: ctx.env, from: 'dev shell' }
  if (!usesNix(ctx.ws)) return { env: ctx.env, from: 'PATH' }
  return { env: await devEnvironment(ctx.ws), from: 'dev shell' }
}

/**
 * The profile's GDScript format and lint commands, each resolved as the gate resolves it, so doctor
 * reports what the gate can use rather than what the caller's PATH holds.
 *
 * @returns Each command's name mapped to its availability, source and resolved path
 */
export async function gateTools(
  ctx: Context,
): Promise<
  Record<
    string,
    Readonly<{ available: boolean; from: 'dev shell' | 'PATH'; path?: string; error?: string }>
  >
> {
  const { format } = config(ctx.ws)
  const names = [
    present(format.gdscript[0], 'a gdscript format command'),
    present(format.lint[0], 'a lint command'),
  ]
  let found: { env: Environment; from: Source }
  try {
    found = await gateEnvironment(ctx)
  } catch (error) {
    if (!(error instanceof ToolError)) throw error
    const failed: GateTool = { available: false, from: 'dev shell', error: error.message }
    return Object.fromEntries(names.map((name) => [name, failed]))
  }
  const { env, from } = found
  return Object.fromEntries(
    names.map((name): [string, GateTool] => {
      const path = Bun.which(name, { PATH: env['PATH'] ?? '', cwd: ctx.ws.root })
      return [name, path === null ? { available: false, from } : { available: true, from, path }]
    }),
  )
}
