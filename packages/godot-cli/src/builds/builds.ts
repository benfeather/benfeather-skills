import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { admit, requireSuccess, runAdmitted, ToolError } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { holderName, insideOf, readsImport } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { scratchAdd } from './scratch-add.ts'
import { scratchRemove } from './worktrees.ts'

/** An export preset's name and the file its export writes. */
export interface ExportPreset {
  readonly name: string
  readonly file: string
}

function platformSuffix(platform: string): string {
  const suffixes: [RegExp, string][] = [
    [/Windows/iu, '.exe'],
    [/Web/iu, '.html'],
    [/Android/iu, '.apk'],
    [/macOS|iOS/iu, '.zip'],
  ]
  return suffixes.find(([pattern]) => pattern.test(platform))?.[1] ?? '.x86_64'
}

function presetValue(header: string, key: string): string {
  const raw = new RegExp(`^${key}="(.*)"$`, 'mu').exec(header)?.[1]
  return raw !== undefined && raw !== '' ? (JSON.parse(`"${raw}"`) as string) : ''
}

export function exportPresets(text: string): ExportPreset[] {
  const result: ExportPreset[] = []
  for (const section of text.match(
    /^\[preset\.\d+\]$[\s\S]*?(?=^\[preset\.\d+\]$|$(?![\s\S]))/gmu,
  ) ?? []) {
    const header =
      section.split(/^\[/mu)[0] === ''
        ? (section.slice(section.indexOf(']') + 1).split(/^\[/mu)[0] ?? '')
        : section
    const get = (key: string) => presetValue(header, key)
    const name = get('name')
    const platform = get('platform')
    const path = get('export_path')
    if (!name) continue
    const suffix = platformSuffix(platform)
    result.push({ name, file: path ? basename(path) : 'game' + suffix })
  }
  return result
}

/** The named presets, in the order given, or every preset when none are named. */
export function selectPresets(
  definitions: readonly ExportPreset[],
  names: readonly string[],
): readonly ExportPreset[] {
  const selected =
    names.length > 0
      ? names.map((name) => {
          const match = definitions.find((preset) => preset.name === name)
          if (!match) throw new ToolError('EXPORT_PRESET_NOT_FOUND', name)
          return match
        })
      : definitions
  if (selected.length === 0)
    throw new ToolError('EXPORT_PRESET_NOT_FOUND', 'No export presets are configured.')
  return selected
}

/** The engine's environment, with GODOT_EXPORT_TEMPLATES linked in as its data folder's templates. */
function exportEnv(ctx: Context, data: string): Record<string, string | undefined> {
  const templates = ctx.env['GODOT_EXPORT_TEMPLATES']
  const env: Record<string, string | undefined> = {
    ...ctx.env,
    ...config(ctx.ws).engine.environment,
    GODOT_MCP_RUNTIME: '0',
  }
  if (templates !== undefined && templates !== '') {
    mkdirSync(join(data, 'godot'), { recursive: true })
    symlinkSync(templates, join(data, 'godot/export_templates'))
    env['XDG_DATA_HOME'] = data
  }
  return env
}

/** How each preset of one export run is built. */
interface ExportRun {
  readonly tree: string
  readonly output: string
  readonly release: boolean
  readonly env: Readonly<Record<string, string | undefined>>
}

async function exportPreset(ctx: Context, how: ExportRun, preset: ExportPreset): Promise<string> {
  const directory = join(how.output, preset.name.toLowerCase().replaceAll(/[^\w]/gu, '_'))
  mkdirSync(directory, { recursive: true })
  const file = join(directory, preset.file)
  const log = jobOf(ctx).log(`export_${preset.name}`)
  const { engineLogArgs, privateCommand } = await import('../core/environment.ts')
  // An export is a headless Godot process in the older tree: one engine of the run's admission.
  const run = {
    operation: holderName(ctx, 'build export'),
    engines: engineClaims(ctx.ws),
    readsImport: readsImport(ctx),
    queue: 'wait',
    inside: insideOf(ctx),
  } as const
  requireSuccess(
    await admit(ctx.ws, run, (held) =>
      runAdmitted(
        held,
        [
          ctx.env['GODOT'] ?? config(ctx.ws).engine.executable,
          ...engineLogArgs(ctx.ws, log),
          '--headless',
          '--path',
          how.tree,
          how.release ? '--export-release' : '--export-debug',
          preset.name,
          file,
        ],
        {
          cwd: how.tree,
          env: how.env,
          signal: ctx.signal,
          log,
          timeoutMs: 600000,
          wrap: privateCommand,
        },
      ),
    ),
  )
  jobOf(ctx).artifact(file)
  return file
}

define({
  name: 'export',
  description:
    "Export debug (or release) builds of the committed HEAD to build/ from a scratch worktree with private editor settings, so it runs safely beside an open editor. Each preset's export takes a slot of the machine's Godot pool.",
  schema: z
    .object({
      presets: z
        .array(z.string())
        .default([])
        .describe('Export preset names; default every preset in export_presets.cfg.'),
      release: z.boolean().default(false).describe('Export release builds; default debug.'),
    })
    .strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    const tree = await scratchAdd(ctx, 'HEAD')
    const project = join(tree.path, 'project.godot')
    const original = readFileSync(project, 'utf8')
    const { isolatedSettings } = await import('../engine/godot.ts')
    const env = exportEnv(ctx, join(jobOf(ctx).directory, 'export_data'))
    const selected = selectPresets(
      exportPresets(readFileSync(join(tree.path, 'export_presets.cfg'), 'utf8')),
      input.presets,
    )
    const output = join(ctx.ws.root, 'build')
    mkdirSync(output, { recursive: true })
    try {
      writeFileSync(project, isolatedSettings(original))
      const outputs: string[] = []
      for (const preset of selected)
        outputs.push(
          await exportPreset(ctx, { tree: tree.path, output, release: input.release, env }, preset),
        )
      return { revision: tree.sha, outputs }
    } finally {
      writeFileSync(project, original)
      if (!tree.reused) await scratchRemove(ctx, tree.path)
    }
  },
})
