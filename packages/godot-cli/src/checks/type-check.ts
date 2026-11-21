import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { files, fullOutput, ToolError, requireSuccess, type ProcessResult } from 'dev-runtime'
import { z } from 'zod'

import { firstParty } from '../core/context.ts'
import { engine } from '../core/environment.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { inEngineProject, importCacheNote, ensureImportCache } from '../engine/godot.ts'
import { scriptErrors } from './bare-load.ts'
import { selectFiles } from './checks.ts'

export function subclasses(ctx: Context, given: readonly string[]): string[] {
  const wanted = new Set(given)
  const scripts = files(ctx.ws).filter((p) => p.endsWith('.gd') && firstParty(p))
  const declarations = scripts.map((path) => {
    const text = readFileSync(join(ctx.ws.root, path), 'utf8')
    return {
      path,
      name: /^class_name\s+(\w+)/mu.exec(text)?.[1],
      base: /^extends\s+"?([^"\s]+)/mu.exec(text)?.[1],
    }
  })
  let size = 0
  while (size !== wanted.size) {
    size = wanted.size
    const names = new Set(declarations.filter((d) => wanted.has(d.path)).map((d) => d.name))
    for (const d of declarations)
      if (
        d.base !== undefined &&
        (names.has(d.base) || wanted.has(d.base.replace(/^res:\/\//u, '')))
      )
        wanted.add(d.path)
  }
  return [...wanted].toSorted()
}

/** Writes the warnings-as-errors settings to the private project's override.cfg; returns its path. */
async function warningSettings(ctx: Context, project: string): Promise<string> {
  const override = join(project, 'override.cfg')
  requireSuccess(
    await engine(
      ctx.ws,
      [
        '--headless',
        '--path',
        project,
        '--script',
        'res://godot_dev_tools/warnings_as_errors.gd',
        '--',
        override,
      ],
      { env: ctx.env, signal: ctx.signal, log: jobOf(ctx).log('warning_settings') },
    ),
  )
  if (!existsSync(override))
    throw new ToolError('TYPE_SETTINGS_FAILED', 'Could not generate private warning settings.')
  return override
}

/**
 * Links a script the private project leaves out (a draft in .tmp/, or another dot or generated
 * folder) into it at its own path, so Godot compiles it and names it as the checkout does.
 */
function linkLeftOut(ctx: Context, project: string, path: string): void {
  const target = join(project, path)
  if (existsSync(target)) return
  mkdirSync(dirname(target), { recursive: true })
  symlinkSync(join(ctx.ws.root, path), target)
}

/** Godot compiling the scripts through gd/type_check.gd under the project's settings. */
function compile(ctx: Context, project: string, scripts: readonly string[], log: string) {
  return engine(
    ctx.ws,
    [
      '--headless',
      '--path',
      project,
      '--script',
      'res://godot_dev_tools/type_check.gd',
      '--',
      ...scripts.map((p) => `res://${p}`),
    ],
    { env: ctx.env, signal: ctx.signal, log, maxOutput: 2000000 },
  )
}

/** Compiles again with unsafe member access as an error, failing each member no type provides. */
async function checkMembers(
  ctx: Context,
  project: string,
  override: string,
  scripts: readonly string[],
): Promise<void> {
  writeFileSync(
    override,
    readFileSync(override, 'utf8') +
      '\ngdscript/warnings/unsafe_method_access=2\ngdscript/warnings/unsafe_property_access=2\n',
  )
  const unsafe = await compile(ctx, project, scripts, jobOf(ctx).log('types_members'))
  const unknown = unsafe.output
    .split('\n')
    .filter(
      (line) =>
        line.includes('is not present on the inferred type') &&
        !line.includes('inferred type "Variant"'),
    )
  if (unknown.length > 0)
    throw new ToolError(
      'UNKNOWN_MEMBER',
      'Cast values to a type that provides the member, or use call()/get().',
      { errors: unknown, log: unsafe.log },
    )
  if (unsafe.timedOut) throw new ToolError('PROCESS_TIMEOUT', 'Member checking timed out.', unsafe)
}

/** The engine's lines at exit: leaks and allocators it reports whatever the run did. */
const exitNoise =
  /leaked at exit|still in use at exit|PagedAllocator|Orphan StringName|^\s*at: (?:cleanup|clear|~)/u

/**
 * TYPES_FAILED for a failed compile: each compile error at its file and line first, as the log has
 * them near its top; with none to name, the output without the engine's exit noise.
 */
function typesFailed(result: Readonly<ProcessResult>, note: string): ToolError {
  const output = fullOutput(result)
  const errors = scriptErrors(output)
  const detail =
    errors.length > 0
      ? { errors }
      : {
          output: output
            .split('\n')
            .filter((line) => !exitNoise.test(line))
            .join('\n'),
        }
  const summary =
    errors.length === 0
      ? 'Scripts failed compilation'
      : `${errors.length} script error${errors.length === 1 ? '' : 's'}: ${errors.join('; ')}`
  return new ToolError('TYPES_FAILED', summary.replace(/\.?$/u, '.') + note, {
    ...detail,
    exitCode: result.exitCode,
    log: result.log,
  })
}

export async function typeCheck(
  ctx: Context,
  paths: readonly string[],
): Promise<Record<string, unknown>> {
  if (paths.length === 0) return { scripts: 0 }
  const importCache = await ensureImportCache(ctx)
  return inEngineProject(ctx, 'types_project', async (project) => {
    const scripts = subclasses(ctx, paths)
    for (const path of scripts) linkLeftOut(ctx, project, path)
    const log = jobOf(ctx).log('types')
    const override = await warningSettings(ctx, project)
    const base = await compile(ctx, project, scripts, log)
    if (base.exitCode !== 0) throw typesFailed(base, importCacheNote(importCache))
    await checkMembers(ctx, project, override, scripts)
    return { scripts: scripts.length, log, ...(importCache ? { importCache } : {}) }
  })
}

// The script selection `check types` and `check scripts` share.
export const scriptInput = z
  .object({
    files: z
      .array(z.string())
      .default([])
      .describe(
        'The scripts to check, as paths in the checkout. Default: none, unless --changed or --since.',
      ),
    changed: z
      .boolean()
      .default(false)
      .describe(
        'Check every script that differs from HEAD, staged or not, and every new one. Default false.',
      ),
    since: z
      .string()
      .optional()
      .describe(
        'A commit, branch or tag: check every script changed since HEAD left it (from their merge base, as test --since takes it), committed, staged or not, and every new one. Give files, changed or since, not two.',
      ),
  })
  .strict()

define({
  name: 'check types',
  description:
    'Compile the given scripts (a draft in .tmp/ included) and their subclasses as the gate does, with warnings as errors and unknown members failing. Use it on the scripts you edited before committing.',
  schema: scriptInput,
  positional: ['files'],
  job: true,
  needs: { memory: true },
  exclusive: true,
  dev: true,
  handler: (ctx, input) =>
    typeCheck(
      ctx,
      selectFiles(ctx.ws, input, (p) => p.endsWith('.gd')),
    ),
})
