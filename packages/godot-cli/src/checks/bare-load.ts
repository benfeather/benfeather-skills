import { ToolError, fullOutput } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { engine } from '../core/environment.ts'
import { present } from '../core/narrow.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { inEngineProject, importCacheNote, ensureImportCache } from '../engine/godot.ts'
import { selectFiles } from './checks.ts'

// A bare `-s` run compiles its script, and every class it reaches, before the autoloads exist. A
// class a -s script reaches that names an autoload, or a class that leads to one, fails it with
// `Identifier not found: <Autoload>`, which `check types` passes, since it registers the autoloads.
// This finds it in seconds, where only running the script would, minutes later. GUT loads the tests
// once the autoloads are up, so with no scripts named it skips. `check scripts` runs it after
// type-checking, so it lives here rather than beside `check types`.

const ADVICE =
  'Only the first test to reach a broken script is named; the rest that reach it fail too. A -s test compiles before the autoloads exist: reach the classes that name an autoload untyped (a group, get_node()) or through a base class that names none.'

export interface BareLoadReport {
  failing: string[]
  errors: string[]
  summary: string | null
}

/**
 * Reads gd/bare_load.gd's output: each script that failed, and the compile errors at their root in
 * first-party files, each once (the scripts a test reaches compile again for each test).
 * @param output - The output.
 * @returns The bare load report.
 */
export function parseBareLoad(output: string): BareLoadReport {
  const lines = Bun.stripANSI(output).split('\n')
  const failing = new Set<string>()
  const errors = new Set<string>()
  let current = ''
  let summary: string | null = null
  lines.forEach((line, i) => {
    current = /^Loading (\S+)/u.exec(line)?.[1] ?? current
    const fails = /^Fails bare: (\S+)/u.exec(line)?.[1]
    if (fails !== undefined) failing.add(fails)
    if (/^\d+ scripts loaded bare/u.test(line)) summary = line.trim()
    const error = rootError(line, lines[i + 1] ?? '')
    if (error !== null) {
      if (current) failing.add(current)
      errors.add(error)
    }
  })
  return {
    failing: [...failing].map((path) => path.replace(/^res:\/\//u, '')).toSorted(),
    errors: [...errors],
    summary,
  }
}

/**
 * Each compile error in first-party files a Godot run logs, as `path:line: error`, once: the root
 * errors, not those of the scripts that depend on them.
 * @param output - The output.
 * @returns Each compile error in first-party files a Godot run logs, as `path:line: error`, once.
 */
export function scriptErrors(output: string): string[] {
  const lines = Bun.stripANSI(output).split('\n')
  const errors = lines.map((line, i) => rootError(line, lines[i + 1] ?? ''))
  return [...new Set(errors.filter((error) => error !== null))]
}

// A compile error with the first-party file and line its next line names, as `path:line: error`.
function rootError(line: string, next: string): string | null {
  if (!line.startsWith('SCRIPT ERROR:') || line.includes('Failed to compile depended')) return null
  const at = /\(res:\/\/([^)]+?):(\d+)\)/u.exec(next)
  if (!at || present(at[1], 'a path').startsWith('addons/')) return null
  return `${at[1]}:${at[2]}: ${line.replace(/^SCRIPT ERROR:\s*/u, '')}`
}

/**
 * Godot loading each script bare, through gd/bare_load.gd, in the private project.
 * @param ctx - The operation's context.
 * @param project - The project.
 * @param scripts - The scripts.
 * @returns What it gives.
 */
function loadBare(ctx: Context, project: string, scripts: readonly string[]) {
  return engine(
    ctx,
    [
      '--headless',
      '--path',
      project,
      '-s',
      'res://godot_cli_tools/bare_load.gd',
      '--',
      ...scripts.map((p) => `res://${p}`),
    ],
    {
      env: { ...ctx.env, GODOT_MCP_RUNTIME: '0' },
      log: jobOf(ctx).log('bare_load'),
      maxOutput: 2000000,
    },
  )
}

/**
 * Compiles each script as a bare `-s` run does, before the autoloads exist.
 * @param ctx - The operation's context.
 * @param paths - The paths.
 * @returns What it gives.
 */
export async function bareLoad(ctx: Context, paths: readonly string[]): Promise<unknown> {
  if (paths.length === 0)
    return {
      skipped: true,
      reason: 'GUT loads the tests once the autoloads are up; name the -s scripts to load bare.',
    }
  const scripts = paths
  // A class missing from the cache fails every script naming it with "Could not find type".
  const importCache = await ensureImportCache(ctx)
  return inEngineProject(ctx, 'bare_project', async (project) => {
    const result = await loadBare(ctx, project, scripts)
    const report = parseBareLoad(fullOutput(result))
    if (
      result.exitCode !== 0 ||
      result.timedOut ||
      report.summary === null ||
      report.errors.length > 0
    )
      throw new ToolError(
        'BARE_LOAD_FAILED',
        report.errors.length > 0
          ? `${report.failing.length} scripts fail to compile bare. ${ADVICE}${importCacheNote(importCache)}`
          : `Godot exited ${result.exitCode} with no compile error; see the log.${importCacheNote(importCache)}`,
        { ...report, log: result.log },
      )
    return {
      scripts: scripts.length,
      summary: report.summary,
      log: result.log,
      ...(importCache ? { importCache } : {}),
    }
  })
}

define({
  name: 'check bare-load',
  description:
    'Compile explicitly selected scripts before autoload registration, as raw Godot `-s` or `--check-only` does, and report the first-party error at the root of each failure. Use it for scripts that must support raw startup. Use `check types` for `engine run -- -s` scripts, scenario drivers, and GUT tests, which load after autoload registration. With no scripts it skips.',
  schema: z
    .object({
      files: z
        .array(z.string())
        .default([])
        .describe(
          'Scripts to load bare, relative to the project root or as res:// paths. Default: none, and it skips.',
        ),
    })
    .strict(),
  positional: ['files'],
  job: true,
  readsMarkdown: false,
  needs: { memory: true },
  exclusive: true,
  dev: true,
  handler: (ctx, input) =>
    bareLoad(
      ctx,
      input.files.length > 0
        ? selectFiles(ctx.ws, { files: input.files.map((p) => p.replace(/^res:\/\//u, '')) }, (p) =>
            p.endsWith('.gd'),
          )
        : [],
    ),
})
