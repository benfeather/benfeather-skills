import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  atomicJson,
  files,
  ToolError,
  type Workspace,
  listJobs,
  unsettled,
  alive,
} from 'dev-runtime'
import { z } from 'zod'

import { projectConfigSchema } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { openEditors } from '../editor/editor.ts'
import { managedProcesses } from '../editor/processes.ts'

function assertIdle(ws: Workspace): void {
  const running = managedProcesses(ws).filter((p) => p.pid !== 0 && alive(p.pid, p.identity))
  const jobs = listJobs(ws).filter((job) => unsettled(job))
  if (openEditors(ws).length > 0 || running.length > 0 || jobs.length > 0)
    throw new ToolError(
      'WORKSPACE_BUSY',
      'Stop running editors, processes and jobs before cleaning.',
      { running, jobs },
    )
}

/**
 * The folders a checkout's tools regenerate: clean removes them, and merge leaves them out of
 * scratch.
 */
export const generatedFolders: readonly string[] = [
  '.godot',
  '.fallow',
  'node_modules',
  'build',
  '.direnv',
  'android',
]

/** The generated folders clean removes, and .tmp with its evidence when asked. */
function cleanPaths(evidence: boolean): string[] {
  const paths = [...generatedFolders]
  if (evidence) paths.push('.tmp')
  return paths
}

function clean(ctx: Context, input: Readonly<{ apply: boolean; evidence: boolean }>): unknown {
  assertIdle(ctx.ws)
  const paths = cleanPaths(input.evidence)
  if (input.apply)
    for (const path of paths) rmSync(localPath(ctx.ws, path), { recursive: true, force: true })
  return { applied: input.apply, paths, evidencePreserved: !input.evidence }
}

define({
  name: 'clean',
  description:
    'List, or with --apply delete, the generated folders (.godot, node_modules, build...) once no editor, process or job is running.',
  schema: z
    .object({
      apply: z
        .boolean()
        .default(false)
        .describe('Delete the folders; default only lists what would go.'),
      evidence: z
        .boolean()
        .default(false)
        .describe('Delete .tmp too, with its jobs and evidence; default keeps it.'),
    })
    .strict(),
  exclusive: true,
  handler: clean,
})

define({
  name: 'files',
  description:
    "List the checkout's files, tracked and untracked but not ignored, leaving out generated folders.",
  schema: z.object({}).strict(),
  handler: (ctx) => files(ctx.ws),
})

define({
  name: 'config schema',
  description:
    "Return the JSON Schema of the project profile, godot-dev.json, with every field's meaning.",
  schema: z.object({}).strict(),
  handler: () => z.toJSONSchema(projectConfigSchema, { io: 'input' }),
})

define({
  name: 'init',
  description:
    'Write a godot-dev.json project profile holding the portable defaults, for a project that has none; it never overwrites one.',
  schema: z.object({}).strict(),
  exclusive: true,
  handler: (ctx) => {
    const path = join(ctx.ws.root, 'godot-dev.json')
    if (existsSync(path))
      throw new ToolError(
        'DESTINATION_EXISTS',
        'godot-dev.json already exists; edit it using the published schema.',
      )
    const profile = projectConfigSchema.parse({})
    atomicJson(path, profile)
    return {
      profile: path,
      next: 'Run godot-dev doctor. Configure optional scenarios, and asset pipelines when needed.',
    }
  },
})
