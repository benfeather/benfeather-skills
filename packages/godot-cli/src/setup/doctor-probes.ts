import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { memoryReport } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { sheetFont } from '../image/sheet-font.ts'
import { gateEnvironment, gateTools } from './gate-tools.ts'
import { installCommands } from './install.ts'
import { probeGateGodot, probeVersion, type Missing, type Runtime } from './runtime-probes.ts'
import { onPath } from '../core/on-path.ts'

/**
 * `found` as doctor reports it, with the commands that install `name` on `platform` when missing.
 * @param name - The name.
 * @param found - What was found.
 * @param platform - The platform.
 * @returns What it gives.
 */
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
 * @param ctx - The operation's context.
 * @param platform - The platform.
 * @returns Each runtime doctor needs, with its version against the floor, and each tool's presence.
 */
export async function capabilities(
  ctx: Context,
  platform: NodeJS.Platform,
): Promise<Record<string, unknown> & { godot: Runtime | Missing }> {
  const where = await gateEnvironment(ctx)
  const [bun, node, godot] = await Promise.all([
    probeVersion(ctx, [process.execPath, '--version'], '1.4.0'),
    probeVersion(ctx, ['node', '--version'], '24.0.0'),
    probeGateGodot(ctx, platform, where),
  ])
  const found: Record<string, unknown> & { godot: Runtime | Missing } = { bun, node, godot }
  for (const [name, tool] of Object.entries(gateTools(ctx, where)))
    found[name] = tool.from === 'PATH' ? hinted(name, tool, platform) : tool
  const isolators = platform === 'darwin' ? ['sandbox-exec'] : ['unshare', 'ip']
  for (const name of [...isolators, 'Xvfb', 'sway', 'magick', 'ffmpeg']) {
    const available = onPath(name, ctx.env) !== null
    found[name] = hinted(name, { available }, platform)
  }
  const font = await sheetFont(ctx)
  found['sheetFont'] =
    font === null
      ? { available: false, next: 'Set CONTACT_SHEET_FONT to a font file, or install fontconfig.' }
      : { available: true, font }
  return found
}

/**
 * The safeguards the checkout has in place: leases, private engine settings, hooks and memory.
 * @param ctx - The operation's context.
 * @returns The safeguards the checkout has in place.
 */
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
