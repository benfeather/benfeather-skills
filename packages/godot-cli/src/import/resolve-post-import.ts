import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from 'dev-runtime'
import { z } from 'zod'

import { helperRoot } from '../core/config.ts'
import { engine } from '../core/environment.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { describeImportMessages, readImportLog } from './log.ts'
import type { ScriptChange } from './post-import-scripts.ts'

const responseSchema = z.record(
  z.string(),
  z.union([z.object({ dependencies: z.array(z.string()) }), z.object({ error: z.string() })]),
)

/** Resolves pending hooks against the private project's imported UID and resource caches. */
export async function resolvePostImport(
  ctx: Context,
  project: string,
  scripts: readonly ScriptChange[],
  files: ReadonlyMap<string, string>,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const request = join(jobOf(ctx).directory, 'post-import-request.json')
  const response = join(jobOf(ctx).directory, 'post-import-response.json')
  rmSync(response, { force: true })
  const runner = join(helperRoot, 'script_runner.gd')
  const resolver = join(import.meta.dirname, 'resolve_post_import.gd')
  writeFileSync(
    request,
    JSON.stringify({ scripts: scripts.map(({ script }) => script), files: [...files.keys()] }),
  )
  const result = await engine(
    ctx,
    ['--headless', '--path', project, '--script', runner, '--', request, response],
    {
      env: { ...ctx.env, GODOT_DEV_SCRIPT: resolver },
      log: jobOf(ctx).log('post_import'),
      timeoutMs: 180_000,
    },
  )
  const errors = readImportLog(result.output).errors
  const paths = scripts.map(({ script }) => script)
  if (result.exitCode !== 0 || result.timedOut || errors.length > 0)
    throw new ToolError(
      'IMPORT_FAILED',
      `Could not resolve post-import scripts ${paths.join(', ')}. ${describeImportMessages(errors)}`.trim(),
      { log: result.log },
    )
  const resolved = readResponse(response)
  if (resolved === undefined)
    throw new ToolError('IMPORT_FAILED', 'Godot did not report the resolved post-import scripts.', {
      scripts: paths,
      log: result.log,
    })
  return new Map(
    paths.map((script) => {
      const entry = resolved[script]
      if (entry === undefined || 'error' in entry)
        throw new ToolError(
          'IMPORT_FAILED',
          `Post-import script ${script} ${entry?.error ?? 'was missing from the engine response'}.`,
          { script, log: result.log },
        )
      return [script, entry.dependencies.filter((path) => files.has(path)).toSorted()]
    }),
  )
}

function readResponse(path: string): z.infer<typeof responseSchema> | undefined {
  try {
    return responseSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch {
    return undefined
  }
}
