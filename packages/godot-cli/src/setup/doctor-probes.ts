import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { run } from 'dev-runtime'

import { installPackagesNext, missingProjectBins } from '../checks/analysis.ts'
import { config } from '../core/config.ts'
import { memoryReport } from '../core/engine-limits.ts'
import { versionAtLeast } from '../core/environment.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { sheetFont } from '../image/sheet-font.ts'

/** Whether a runtime answers with a version at least the floor. */
async function probeVersion(
  ctx: Context,
  command: readonly string[],
  floor: string,
): Promise<unknown> {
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

/** Whether the project's node_modules holds the tools its TypeScript checks run. */
function projectPackages(ctx: Context): Record<string, unknown> {
  const missing = missingProjectBins(ctx)
  return missing.length === 0
    ? { available: true }
    : { available: false, missing, next: installPackagesNext }
}

/** Each runtime doctor needs, with its version against the floor, and each tool's presence. */
export async function capabilities(ctx: Context): Promise<Record<string, unknown>> {
  const found: Record<string, unknown> = {}
  const checks: [string, string[], string][] = [
    ['bun', [process.execPath, '--version'], '1.4.0'],
    ['node', ['node', '--version'], '24.0.0'],
    [
      'godot',
      [ctx.env['GODOT'] ?? config(ctx.ws).engine.executable, '--version'],
      config(ctx.ws).engine.minimumVersion,
    ],
  ]
  for (const [name, command, floor] of checks) found[name] = await probeVersion(ctx, command, floor)
  for (const name of [
    present(config(ctx.ws).format.gdscript[0], 'a gdscript format command'),
    present(config(ctx.ws).format.lint[0], 'a lint command'),
    'unshare',
    'ip',
    'Xvfb',
    'magick',
    'ffmpeg',
  ])
    found[name] = { available: Bun.which(name, { PATH: ctx.env['PATH'] ?? '' }) !== null }
  if (config(ctx.ws).typescript !== undefined) found['projectPackages'] = projectPackages(ctx)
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
