import { existsSync, readFileSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { define, z, type Context } from '../core/operations.ts'
import { godotCall, type Call } from './mcp.ts'

interface ScriptPair {
  readonly source: string
  readonly target: string
}

/**
 * A script's res:// path, which must name a .gd file.
 * @param target - The target.
 * @returns A script's res:// path, which must name a .gd file.
 */
function scriptPath(target: string): string {
  if (!target.endsWith('.gd'))
    throw new ToolError('INVALID_ARGUMENT', `${target} is not a .gd script.`)
  return target.startsWith('res://') ? target : `res://${target}`
}

/**
 * The bridge calls that push scripts one at a time, each a script with a new class_name first.
 * @param ctx - The operation's context.
 * @param scripts - The scripts.
 * @returns The bridge calls that push scripts one at a time, each a script with a new class_name
 *   first.
 */
function scriptWriteCalls(ctx: Context, scripts: readonly ScriptPair[]): Call[] {
  const planned = scripts.map(({ source, target }) => {
    const content = readFileSync(localPath(ctx.ws, source, true), 'utf8')
    const path = scriptPath(target)
    const isNew = /^class_name\s+\w+/mu.test(content) && !existsSync(localPath(ctx.ws, path))
    return { path, content, isNew }
  })
  // The editor crashed (signal 11 in _register_global_class_script) after five scripts, one a new
  // class, went in one batch: each goes alone and is reread before the next.
  return planned
    .toSorted((a, b) => Number(b.isNew) - Number(a.isNew))
    .flatMap(({ path, content }) => [
      { name: 'script_write', arguments: { file_path: path, content } },
      { name: 'editor_refresh', arguments: { file_paths: [path] } },
      { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
      { name: 'script_check', arguments: { file_path: path } },
    ])
}

/**
 * Source and target paths in turn, as pairs.
 * @param paths - The paths.
 * @returns The script pair list.
 */
function pairsOf(paths: readonly string[]): ScriptPair[] {
  if (paths.length % 2)
    throw new ToolError('INVALID_ARGUMENT', 'Give each script as a source and a target.')
  return paths.flatMap((source, i) =>
    i % 2 ? [] : [{ source, target: present(paths[i + 1], 'a target path') }],
  )
}

function scriptPairs(
  input: Readonly<{ pairs: readonly string[]; scripts: readonly ScriptPair[] }>,
): ScriptPair[] {
  const all = [...pairsOf(input.pairs), ...input.scripts]
  if (all.length === 0)
    throw new ToolError('INVALID_ARGUMENT', 'Name at least one script to write.')
  return all
}

define({
  name: 'mcp script-write',
  description:
    'Write local files into the open editor as scripts, one at a time (script_write, editor_refresh, editor_wait_for_idle, script_check each), a script declaring a new class_name first; use it to change scripts in the main checkout while the editor has them open. It stops at the first call that fails.',
  schema: z
    .object({
      pairs: z
        .array(z.string())
        .default([])
        .describe(
          'Source and target paths in turn: a local file holding the new text (such as .tmp/a.gd), then the script it replaces (relative or res://); default none.',
        ),
      scripts: z
        .array(
          z
            .object({
              source: z.string().describe('The local file holding the new script text.'),
              target: z.string().describe('The script to write, as a relative or res:// .gd path.'),
            })
            .strict(),
        )
        .default([])
        .describe('The same pairs as objects, after any in pairs; default none.'),
    })
    .strict(),
  positional: ['pairs'],
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx, input) => godotCall(ctx, scriptWriteCalls(ctx, scriptPairs(input))),
})
