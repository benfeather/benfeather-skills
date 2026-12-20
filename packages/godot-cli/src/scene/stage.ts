// Running a JSON-job runner on a scene: gd/stage.gd behind scene shot, scene movie and scene
// trace, gd/inspect_scene.gd behind scene inspect. A job file in, Godot run on it in the job's
// private engine project, a result file out.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

import {
  ToolError,
  fullOutput,
  type ProcessResult,
  type Workspace,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { withEngineTurn, type Drawing } from '../engine/engine-turn.ts'
import {
  ensureImportCache,
  importCacheNote,
  inEngineProject,
  type ImportCacheReport,
} from '../engine/godot.ts'
import { engineRunStop, failingErrorLines } from '../engine/run-verdict.ts'
import type { Render } from '../engine/visuals.ts'

/**
 * A stage run: Godot's result, the runner's JSON outcome ({} when it wrote none), how it drew and
 * whether logged errors pass it.
 */
export interface Staged {
  readonly result: ProcessResult
  readonly outcome: Readonly<Record<string, unknown>>
  readonly render: Render
  readonly importCache: ImportCacheReport | null
  readonly allowErrors: boolean
  /** The output's lines that fail it unless errors are allowed (failingErrorLines). */
  readonly logged: readonly string[]
}

/**
 * What a stage run takes beside its job: how it draws, Godot's extra arguments, its cap, and
 * whether logged errors pass it (engine run's rule: unless they do, the first SCRIPT ERROR stops
 * Godot and fails the run).
 */
export interface StageRun {
  readonly render: Render
  /** The display server a drawn run asks for; x11 unless given. */
  readonly display?: Drawing['display']
  readonly timeout: number
  readonly allowErrors: boolean
  readonly extra?: readonly string[]
  /** Stages extra inputs inside the private project before Godot starts. */
  readonly prepareProject?: ((project: string) => void) | undefined
  /** The runner in gd/ that runStage starts; gd/stage.gd unless given. */
  readonly runner?: string
  /** Whether the run holds the whole GPU lease, for a frame time; a trace always does. */
  readonly timed?: boolean
}

/** The input fields every scene command shares: the scene, a setup script and whether errors pass. */
export const sceneFields = {
  scene: z.string().describe('The scene: res://levels/arena.tscn, or its path in the project.'),
  setup: z
    .string()
    .optional()
    .describe(
      "A script with func setup(root: Node) -> void (it may await), run once the scene is ready and before anything is captured; root is the scene's root. Added to the tree first when it extends Node. Give its path inside the project (res://, project-relative or absolute); scratch scripts and their helpers can live together under .tmp/<dir>/.",
    ),
  allowErrors: z
    .boolean()
    .default(false)
    .describe(
      "Pass even though Godot logs errors (SCRIPT ERROR, ERROR: lines, leaks), for a scene expected to log them. Default false: a logged error fails the run, and the first SCRIPT ERROR, from the scene's scripts or godot-cli's own runner, stops Godot at once.",
    ),
}

/**
 * A timeout field, in seconds, defaulting to `seconds`.
 * @param seconds - The seconds.
 * @returns A timeout field, in seconds, defaulting to `seconds`.
 */
export const timeoutField = (seconds: number): z.ZodDefault<z.ZodCoercedNumber> =>
  z.coerce
    .number()
    .positive()
    .default(seconds)
    .describe(`Seconds before Godot is stopped; default ${seconds}.`)

/**
 * The scene's res:// path; fails when the project has no such file.
 * @param ctx - The operation's context.
 * @param given - What was given.
 * @returns The scene's res:// path.
 */
export function scenePath(ctx: Context, given: string): string {
  const full = localPath(ctx.ws, given, true)
  return `res://${full.slice(ctx.ws.root.length + 1)}`
}

/**
 * Why the run failed as a whole: the process, the runner's own error, or no result.
 * @param staged - The staged tree.
 * @returns Why the run failed as a whole.
 */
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
    return z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch (error) {
    return { error: `the runner's result is not JSON (${String(error)})` }
  }
}

/**
 * The runner's outcome read as `schema` says it writes it.
 *
 * @param staged - The staged tree.
 * @param schema - The schema.
 * @param runner - The runner.
 * @returns The runner's outcome read as `schema` says it writes it.
 * @throws ToolError INTERNAL_ERROR naming `runner` when it wrote something else.
 */
export function outcomeOf<T>(
  staged: Pick<Staged, 'outcome'>,
  schema: z.ZodType<T>,
  runner: string,
): T {
  const parsed = schema.safeParse(staged.outcome)
  if (!parsed.success)
    throw new ToolError(
      'INTERNAL_ERROR',
      `${runner} wrote a result godot-cli can't read: ${z.prettifyError(parsed.error)}`,
    )
  return parsed.data
}

/**
 * Writes the job (with a result path added) into the job's folder, then runs the runner on it in a
 * private engine project, on a private display unless headless, and reads the result. It plays no
 * sound (Godot's Dummy audio driver, which headless implies), so a machine with no sound card or
 * server (CI's runner) draws it without the audio drivers' errors. Unless errors are allowed, Godot
 * stops at its first SCRIPT ERROR, as in engine run (engineRunStop). For gpu it first takes its GPU
 * turn (withEngineTurn), then refreshes the import cache and snapshots the project on the tree it
 * took back: the checkout lease is set down while it waits, so the tree may have changed.
 * @param ctx - The operation's context.
 * @param runner - The runner.
 * @param job - The job.
 * @param run - The run.
 * @returns The staged.
 */
export function runJob(
  ctx: Context,
  runner: string,
  job: Readonly<Record<string, unknown> & { mode: string }>,
  run: StageRun,
): Promise<Staged> {
  const owner = jobOf(ctx)
  // A trace records every frame, so contention would change what it records; a shot or a movie
  // settles or steps its frames, and shares the card.
  const drawing = {
    render: run.render,
    display: run.display,
    timed: job.mode === 'trace' || run.timed === true,
  }
  return withEngineTurn(ctx, drawing, async (turn, draw) => {
    const importCache = await ensureImportCache(turn)
    const jobFile = join(owner.directory, `${job.mode}.job.json`)
    const resultFile = join(owner.directory, `${job.mode}.result.json`)
    writeFileSync(jobFile, JSON.stringify({ ...job, result: resultFile }))
    const silent = run.render === 'headless' ? ['--headless'] : ['--audio-driver', 'Dummy']
    const result = await inEngineProject(turn, `${job.mode}_project`, (project) => {
      run.prepareProject?.(project)
      return draw(
        [
          ...silent,
          ...(run.extra ?? []),
          '--path',
          project,
          '-s',
          `res://godot_cli_tools/${runner}`,
        ],
        {
          env: { ...turn.env, GODOT_CLI_JOB: jobFile },
          log: owner.log(job.mode),
          timeoutMs: run.timeout * 1000,
          maxOutput: 2_000_000,
          failPattern: engineRunStop(run.allowErrors),
        },
      )
    })
    const outcome = readOutcome(resultFile)
    return {
      result,
      outcome,
      render: run.render,
      importCache,
      allowErrors: run.allowErrors,
      logged: failingErrorLines(ctx.ws, fullOutput(result)),
    }
  })
}

/**
 * Runs the stage's runner (gd/stage.gd unless the run names another) on the scene, with the setup
 * script, as the job's mode says.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param job - The job.
 * @param run - The run.
 * @returns The staged.
 */
export function runStage(
  ctx: Context,
  input: Readonly<{ scene: string; setup?: string | undefined }>,
  job: Readonly<Record<string, unknown> & { mode: string }>,
  run: StageRun,
): Promise<Staged> {
  const setup = stageSetup(ctx.ws, input.setup)
  return runJob(
    ctx,
    run.runner ?? 'stage.gd',
    { ...job, scene: scenePath(ctx, input.scene), setup: setup.path },
    { ...run, prepareProject: setup.prepareProject },
  )
}

/**
 * `vulkan forward_plus on <adapter>`, from what the engine said, and how it was asked to draw.
 * @param staged - The staged tree.
 * @returns The text.
 */
export function rendererFact(staged: Staged): string {
  const found = z
    .object({
      driver: z.string().optional(),
      method: z.string().optional(),
      adapter: z.string().optional(),
    })
    .optional()
    .parse(staged.outcome['renderer'])
  if (found === undefined) return `unknown (no result); asked for ${staged.render}`
  return `${found.driver ?? '?'} ${found.method ?? '?'} on ${found.adapter ?? '?'}; asked for ${staged.render}`
}

/**
 * Fails the run with code when it (unless allowed) logged an error or failed as a whole, naming the
 * first error, else the failure, and the log. An error comes first: the SCRIPT ERROR that stopped
 * Godot is why it wrote no result.
 * @param staged - The staged tree.
 * @param code - The code.
 * @param what - What it is, as a message names it.
 */
export function requireStage(staged: Staged, code: string, what: string): void {
  const problem = stageProblem(staged)
  const errors = staged.allowErrors ? [] : staged.logged
  if (problem === null && errors.length === 0) return
  const why =
    errors.length > 0
      ? `Godot logged ${errors.length} errors, first: ${errors[0]} (pass allowErrors if they are expected)`
      : problem
  throw new ToolError(
    code,
    `${what} failed: ${why}. Its log: ${staged.result.log ?? 'none'}.${importCacheNote(staged.importCache)}`,
    { errors, log: staged.result.log, outcome: staged.outcome },
  )
}

/**
 * Resolves the setup script in the checkout and makes its scratch resources visible to Godot.
 *
 * @param ws - The project checkout.
 * @param given - The optional setup script path.
 * @returns The resource path and any preparation the private project needs.
 * @throws FILE_NOT_FOUND or PATH_OUTSIDE_WORKSPACE when the script cannot be read in the checkout.
 */
function stageSetup(
  ws: Workspace,
  given: string | undefined,
): Readonly<{ path: string; prepareProject?: (project: string) => void }> {
  if (given === undefined) return { path: '' }

  const script = relative(ws.root, setupFile(ws, given))
  const path = `res://${script}`
  if (!script.startsWith(`.tmp${sep}`)) return { path }

  return {
    path,
    prepareProject: (project) => {
      linkScratchSetup(ws.root, project, script)
    },
  }
}

function setupFile(ws: Workspace, given: string): string {
  try {
    return localPath(ws, given, true)
  } catch (error) {
    if (!(error instanceof ToolError) || error.code !== 'PATH_OUTSIDE_WORKSPACE') throw error
    throw new ToolError(
      error.code,
      `${error.message}. Copy the setup script and its helpers into this project's .tmp/<dir>/ and pass --setup=res://.tmp/<dir>/<script>.gd.`,
    )
  }
}

function linkScratchSetup(root: string, project: string, script: string): void {
  // Link the scratch folder at its res:// path so preloads resolve. For a setup directly in
  // .tmp/ or in the job store, link the file to avoid linking the private project into itself.
  const scratch = script.split(sep).slice(0, 2).join(sep)
  const source = realpathSync(join(root, scratch))
  const privateProject = realpathSync(project)
  const entry = privateProject.startsWith(`${source}${sep}`) ? script : scratch
  const target = join(project, entry)
  mkdirSync(dirname(target), { recursive: true })
  symlinkSync(join(root, entry), target)
}
