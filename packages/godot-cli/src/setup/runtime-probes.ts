// The runtimes doctor probes: each one's version against its floor, or how to install it.
import { run } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { versionAtLeast } from '../core/environment.ts'
import { onPath } from '../core/on-path.ts'
import type { Context } from '../core/operations.ts'
import { anyOf, installCommands } from './install.ts'

/** A runtime's version against its floor, or why it gave none. */
export type Runtime = Readonly<{
  available: boolean
  version?: string
  reason?: string
  required: string
}>

/** A binary doctor didn't find, and the commands that install it, each one enough alone. */
export type Missing = Readonly<{ available: false; reason: string; install: readonly string[] }>

/**
 * Whether a runtime answers with a version at least the floor.
 * @param ctx - The operation's context.
 * @param command - The command.
 * @param floor - The floor.
 * @returns Whether a runtime answers with a version at least the floor.
 */
export async function probeVersion(
  ctx: Context,
  command: readonly string[],
  floor: string,
): Promise<Runtime> {
  try {
    const result = await run([...command], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
      timeoutMs: 10000,
    })
    const version = /\d+\.\d+\.\d+/u.exec(result.output)?.[0] ?? ''
    return {
      available: result.exitCode === 0 && versionAtLeast(version, floor),
      version,
      required: `>=${floor}`,
    }
  } catch (error) {
    return { available: false, reason: String(error), required: `>=${floor}` }
  }
}

/**
 * Godot as `GODOT`, else the profile's executable, names it, with its version against the floor;
 * a missing one names the commands that install it on `platform`, in its reason too.
 * @param ctx - The operation's context.
 * @param platform - The platform.
 * @returns What it gives.
 */
export function probeGodot(ctx: Context, platform: NodeJS.Platform): Promise<Runtime | Missing> {
  const { executable, minimumVersion } = config(ctx.ws).engine
  const godot = ctx.env['GODOT'] ?? executable
  if (onPath(godot, ctx.env, ctx.ws.root) !== null)
    return probeVersion(ctx, [godot, '--version'], minimumVersion)
  const install = installCommands('godot', platform)
  return Promise.resolve({
    available: false,
    reason: `No Godot executable ${godot}. Install it with ${anyOf(install)}.`,
    required: `>=${minimumVersion}`,
    install,
  })
}
