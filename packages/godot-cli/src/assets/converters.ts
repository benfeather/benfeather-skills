import { readFileSync } from 'node:fs'

import { ToolError, requireSuccess, run, withSlots } from 'dev-runtime'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { godotPool } from '../core/engine-limits.ts'
import { define, z, type Context, jobOf } from '../core/operations.ts'
import { runBlenderConverter } from './blender-converter.ts'

const configured = (value: string | undefined): value is string =>
  value !== undefined && value !== ''

/** A converter's path, which must lie inside the configured converters directory. */
function converterPath(ctx: Context, script: string): string {
  const path = localPath(ctx.ws, script, true)
  const converters = config(ctx.ws).assets?.converters
  if (!configured(converters) || !path.startsWith(`${localPath(ctx.ws, converters, true)}/`))
    throw new ToolError(
      'FEATURE_NOT_CONFIGURED',
      'Choose a converter inside the configured assets.converters directory.',
    )
  return path
}

/**
 * A Python converter that imports one of Blender's modules, or blender-dev's blendkit, on a line of
 * its own (`import bmesh`, `from bpy import data`, `import sys, bpy`): it runs inside Blender.
 */
const blenderImport =
  /^[ \t]*(?:from[ \t]+|import[ \t]+(?:[\w.]+(?:[ \t]+as[ \t]+\w+)?[ \t]*,[ \t]*)*)(?:bpy|bpy_extras|bmesh|mathutils|blendkit)\b/mu

const isBlenderConverter = (path: string) =>
  path.endsWith('.py') && blenderImport.test(readFileSync(path, 'utf8'))

const godotExecutable = (ctx: Context) => ctx.env['GODOT'] ?? config(ctx.ws).engine.executable

/** The command that runs a converter: Python isolated, GDScript in a headless Godot. */
async function converterCommand(
  ctx: Context,
  path: string,
  input: Readonly<{ script: string; forward: readonly string[] }>,
): Promise<string[]> {
  if (path.endsWith('.py')) return ['python3', '-I', path, ...input.forward]
  if (!path.endsWith('.gd'))
    throw new ToolError('INVALID_ARGUMENT', 'Converter must be Python or GDScript.')
  const { engineLogArgs, privateCommand } = await import('../core/environment.ts')
  return privateCommand([
    godotExecutable(ctx),
    ...engineLogArgs(ctx.ws, jobOf(ctx).log('asset_converter')),
    '--headless',
    '--path',
    ctx.ws.root,
    '-s',
    `res://${input.script}`,
    '--',
    ...input.forward,
  ])
}

define({
  name: 'assets run',
  description:
    "Run a Python or GDScript asset converter from the configured converters folder, with no editor open; its arguments follow --. A Python converter runs as python3 -I, unless it imports bpy, bpy_extras, bmesh, mathutils or blendkit, when it runs through blender-dev run (on the PATH) and fails with blender-dev's error. A GDScript converter runs in a headless Godot in a private network, with GODOT_MCP_RUNTIME=0, out of the MCP registry: a converter run outside it once evicted the open editor.",
  schema: z
    .object({
      script: z.string().describe('The converter, a .py or .gd file inside assets.converters.'),
      forward: z
        .array(z.string())
        .default([])
        .describe("The converter's own arguments, given after --; default none."),
    })
    .strict(),
  positional: ['script'],
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    const path = converterPath(ctx, input.script)
    const { editorPids } = await import('../core/environment.ts')
    if (editorPids(ctx.ws).length > 0)
      throw new ToolError(
        'EDITOR_BUSY',
        'Asset converters require a checkout without an open editor.',
      )
    if (isBlenderConverter(path)) return runBlenderConverter(ctx, path, input)
    const command = await converterCommand(ctx, path, input)
    const convert = (env: Readonly<Record<string, string | undefined>>) =>
      run(command, {
        cwd: ctx.ws.root,
        env: { ...env, ...config(ctx.ws).engine.environment, GODOT_MCP_RUNTIME: '0' },
        signal: ctx.signal,
        log: jobOf(ctx).log('asset_converter'),
        timeoutMs: 600000,
      })
    // A GDScript converter is a Godot process, so it takes a slot of the machine's pool.
    return requireSuccess(
      await (path.endsWith('.gd')
        ? withSlots(ctx.ws, 1, { ...ctx, pool: godotPool(ctx.ws) }, convert)
        : convert(ctx.env)),
    )
  },
})
