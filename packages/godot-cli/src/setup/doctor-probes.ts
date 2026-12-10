import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { memoryReport } from '../core/engine-limits.ts'
import { versionAtLeast } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { sheetFont } from '../image/sheet-font.ts'
import { gateTools } from './gate-tools.ts'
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

/** Whether a runtime answers with a version at least the floor. */
async function probeVersion(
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
 */
function probeGodot(ctx: Context, platform: NodeJS.Platform): Promise<Runtime | Missing> {
  const { executable, minimumVersion } = config(ctx.ws).engine
  const godot = ctx.env['GODOT'] ?? executable
  if (Bun.which(godot, { PATH: ctx.env['PATH'] ?? '', cwd: ctx.ws.root }) !== null)
    return probeVersion(ctx, [godot, '--version'], minimumVersion)
  const install = installCommands('godot', platform)
  return Promise.resolve({
    available: false,
    reason: `No Godot executable ${godot}. Install it with ${anyOf(install)}.`,
    required: `>=${minimumVersion}`,
    install,
  })
}

/** `found` as doctor reports it, with the commands that install `name` on `platform` when missing. */
function hinted<T extends Readonly<{ available: boolean }>>(
  name: string,
  found: T,
  platform: NodeJS.Platform,
): T | (T & { install: readonly string[] }) {
  const install = installCommands(name, platform)
  return found.available || install.length === 0 ? found : { ...found, install }
}

/**
 * Each runtime doctor needs, with its version against the floor, and each tool's presence; a
 * missing binary godot-cli runs names the commands that install it on `platform`.
 */
export async function capabilities(
  ctx: Context,
  platform: NodeJS.Platform,
): Promise<Record<string, unknown> & { godot: Runtime | Missing }> {
  const found: Record<string, unknown> & { godot: Runtime | Missing } = {
    bun: await probeVersion(ctx, [process.execPath, '--version'], '1.4.0'),
    node: await probeVersion(ctx, ['node', '--version'], '24.0.0'),
    godot: await probeGodot(ctx, platform),
  }
  for (const [name, tool] of Object.entries(await gateTools(ctx)))
    found[name] = tool.from === 'PATH' ? hinted(name, tool, platform) : tool
  for (const name of ['unshare', 'ip', 'Xvfb', 'sway', 'magick', 'ffmpeg']) {
    const available = Bun.which(name, { PATH: ctx.env['PATH'] ?? '' }) !== null
    found[name] = hinted(name, { available }, platform)
  }
  const font = await sheetFont(ctx)
  found['sheetFont'] =
    font === null
      ? { available: false, next: 'Set CONTACT_SHEET_FONT to a font file, or install fontconfig.' }
      : { available: true, font }
  return found
}

/** The safeguards the checkout has in place: leases, private engine settings, hooks and memory. */
export function safeguards(ctx: Context): Record<string, unknown> {
  return {
    operationLeases: true,
    privateEngineSettings: true,
    hookConfiguration: existsSync(join(ctx.ws.root, '.claude/settings.json'))
      ? 'Claude hooks configured; attachment depends on host'
      : 'none',
    preCommit: existsSync(join(ctx.ws.commonDir, 'hooks/pre-commit')),
    preMergeCommit: existsSync(join(ctx.ws.commonDir, 'hooks/pre-merge-commit')),
    memory: memoryReport(ctx.ws, ctx.env),
  }
}
