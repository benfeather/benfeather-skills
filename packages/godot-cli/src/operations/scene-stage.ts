// Running a JSON-job runner on a scene: gd/stage.gd behind scene shot, scene movie and scene
// trace, gd/inspect_scene.gd behind scene inspect. A job file in, Godot run on it in the job's
// private engine project, a result file out.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, fullOutput, type ProcessResult } from 'dev-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { engine } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { engineErrorLines } from './engine-run.ts'
import {
  ensureImportCache,
  importCacheNote,
  inEngineProject,
  type ImportCacheReport,
} from './godot.ts'
import { withDisplay, type Render } from './visuals.ts'

/** A stage run: Godot's result, the runner's JSON outcome ({} when it wrote none) and how it drew. */
export interface Staged {
  readonly result: ProcessResult
  readonly outcome: Readonly<Record<string, unknown>>
  readonly render: Render
  readonly importCache: ImportCacheReport | null
}

/** What a stage run takes beside its job: how it draws, Godot's extra arguments, its cap. */
export interface StageRun {
  readonly render: Render
  readonly timeout: number
  readonly extra?: readonly string[]
  /** Stages extra inputs inside the private project before Godot starts. */
  readonly prepareProject?: ((project: string) => void) | undefined
}

/** The input fields every scene command shares: the scene, a setup script and whether errors pass. */
export const sceneFields = {
  scene: z.string().describe('The scene: res://levels/arena.tscn, or its path in the project.'),
  setup: z
    .string()
    .optional()
    .describe(
      "A script with func setup(root: Node) -> void (it may await), run once the scene is ready and before anything is captured; root is the scene's root. Added to the tree first when it extends Node.",
    ),
  allowErrors: z
    .boolean()
    .default(false)
    .describe(
      'Pass even though Godot logs errors (SCRIPT ERROR, ERROR: lines, leaks), for a scene expected to log them. Default false: a logged error fails the run.',
    ),
}

/** A timeout field, in seconds, defaulting to `seconds`. */
export const timeoutField = (seconds: number): z.ZodDefault<z.ZodCoercedNumber> =>
  z.coerce
    .number()
    .positive()
    .default(seconds)
    .describe(`Seconds before Godot is stopped; default ${seconds}.`)

/** The scene's res:// path; fails when the project has no such file. */
export function scenePath(ctx: Context, given: string): string {
  const full = localPath(ctx.ws, given, true)
  const relative = full.slice(ctx.ws.root.length + 1)
  return `res://${relative}`
}

/** Why the run failed as a whole: the process, the runner's own error, or no result. */
function stageProblem(staged: Staged): string | null {
  const { result, outcome } = staged
  if (result.timedOut) return 'Godot timed out'
  const error = typeof outcome['error'] === 'string' ? outcome['error'] : ''
  if (error !== '') return error
  if (result.exitCode !== 0) return `Godot exited ${result.exitCode}`
  if (Object.keys(outcome).length === 0) return 'the runner wrote no result'
  return null
}

function readOutcome(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {}
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch (error) {
    return { error: `the runner's result is not JSON (${String(error)})` }
  }
}

/**
 * Writes the job (with a result path added) into the job's folder, then runs the runner on it in a
 * private engine project, on a private display unless headless, and reads the result.
 */
export async function runJob(
  ctx: Context,
  runner: string,
  job: Readonly<Record<string, unknown> & { mode: string }>,
  run: StageRun,
): Promise<Staged> {
  if (!ctx.job) throw new ToolError('INTERNAL_ERROR', 'Scene commands require a job.')
  const importCache = await ensureImportCache(ctx)
  const jobFile = join(ctx.job.directory, `${job.mode}.job.json`)
  const resultFile = join(ctx.job.directory, `${job.mode}.result.json`)
  writeFileSync(jobFile, JSON.stringify({ ...job, result: resultFile }))
  const log = ctx.job.log(job.mode)
  const headless = run.render === 'headless' ? ['--headless'] : []
  const result = await inEngineProject(ctx, `${job.mode}_project`, (project) => {
    run.prepareProject?.(project)
    return withDisplay(run.render, ctx.env, ctx.signal, (env) =>
      engine(
        ctx.ws,
        [
          ...headless,
          ...(run.extra ?? []),
          '--path',
          project,
          '-s',
          `res://godot_dev_tools/${runner}`,
        ],
        {
          env: { ...env, GODOT_DEV_JOB: jobFile },
          signal: ctx.signal,
          log,
          timeoutMs: run.timeout * 1000,
          maxOutput: 2_000_000,
        },
      ),
    )
  })
  return { result, outcome: readOutcome(resultFile), render: run.render, importCache }
}

/** Runs gd/stage.gd on the scene, with the setup script, as the job's mode says. */
export function runStage(
  ctx: Context,
  input: Readonly<{ scene: string; setup?: string | undefined }>,
  job: Readonly<Record<string, unknown> & { mode: string }>,
  run: StageRun,
): Promise<Staged> {
  const setup = input.setup === undefined ? '' : scenePath(ctx, input.setup)
  return runJob(ctx, 'stage.gd', { ...job, scene: scenePath(ctx, input.scene), setup }, run)
}

/** `vulkan forward_plus on <adapter>`, from what the engine said, and how it was asked to draw. */
export function rendererFact(staged: Staged): string {
  const found = staged.outcome['renderer'] as
    | Readonly<{ driver?: string; method?: string; adapter?: string }>
    | undefined
  if (found === undefined) return `unknown (no result); asked for ${staged.render}`
  return `${found.driver ?? '?'} ${found.method ?? '?'} on ${found.adapter ?? '?'}; asked for ${staged.render}`
}

/**
 * Fails the run with code when it failed as a whole or (unless allowed) logged an error, naming the
 * first error and the log.
 */
export function requireStage(
  staged: Staged,
  code: string,
  what: string,
  allowErrors: boolean,
): void {
  const problem = stageProblem(staged)
  const errors = allowErrors ? [] : engineErrorLines(fullOutput(staged.result))
  if (problem === null && errors.length === 0) return
  const why =
    problem ??
    `Godot logged ${errors.length} errors, first: ${errors[0]} (pass allowErrors if they are expected)`
  throw new ToolError(
    code,
    `${what} failed: ${why}. Its log: ${staged.result.log ?? 'none'}.${importCacheNote(staged.importCache)}`,
    { errors, log: staged.result.log, outcome: staged.outcome },
  )
}
