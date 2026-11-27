import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from 'dev-runtime'
import { z } from 'zod'

import { engine } from '../core/environment.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { dropAutoloads, namedAutoload } from './autoload-free.ts'
import { describeImportMessages, readImportLog } from './log.ts'
import type { ScriptChange } from './post-import-scripts.ts'

const responseSchema = z.record(
  z.string(),
  z.union([z.object({ dependencies: z.array(z.string()) }), z.object({ error: z.string() })]),
)

/**
 * Resolves pending hooks against the private project's imported UID and resource caches. Godot runs
 * the resolver with none of the game's autoloads, whose loads would join every hook's set and whose
 * errors would fail every import, so the project must be done importing.
 */
export async function resolvePostImport(
  ctx: Context,
  project: string,
  scripts: readonly ScriptChange[],
  files: ReadonlyMap<string, string>,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const request = join(jobOf(ctx).directory, 'post-import-request.json')
  const response = join(jobOf(ctx).directory, 'post-import-response.json')
  rmSync(response, { force: true })
  const autoloads = dropAutoloads(project)
  const resolver = join(import.meta.dirname, 'resolve_post_import.gd')
  writeFileSync(
    request,
    JSON.stringify({ scripts: scripts.map(({ script }) => script), files: [...files.keys()] }),
  )
  const result = await engine(
    ctx,
    ['--headless', '--path', project, '--script', resolver, '--', request, response],
    {
      log: jobOf(ctx).log('post_import'),
      timeoutMs: 180_000,
    },
  )
  const errors = readImportLog(result.output).errors
  const paths = scripts.map(({ script }) => script)
  if (result.exitCode !== 0 || result.timedOut || errors.length > 0)
    throw new ToolError(
      'IMPORT_FAILED',
      [
        `Could not resolve post-import scripts ${paths.join(', ')}.`,
        exitReason(result),
        autoloadAdvice(namedAutoload(errors, autoloads)),
        describeImportMessages(errors),
      ]
        .filter((part) => part !== '')
        .join(' '),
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
      return [script, entry.dependencies.toSorted()]
    }),
  )
}

function exitReason(result: { readonly timedOut: boolean; readonly exitCode: number }): string {
  if (result.timedOut) return 'Godot timed out after 180 s.'
  return result.exitCode === 0 ? '' : `Godot exited with code ${String(result.exitCode)}.`
}

function autoloadAdvice(autoload: string | undefined): string {
  return autoload === undefined
    ? ''
    : `One may name autoload ${autoload}: godot-dev resolves a post-import script without the game's autoloads, so a hook must not name one. If it does, reach ${autoload} by node path instead.`
}

function readResponse(path: string): z.infer<typeof responseSchema> | undefined {
  try {
    return responseSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch {
    return undefined
  }
}
