import { join } from 'node:path'

import { fullOutput, ToolError, withGpu } from 'dev-runtime'
import { z } from 'zod'

import { helperRoot } from '../core/config.ts'
import { engine } from '../core/environment.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { isRegex, runLines } from './engine-run-output.ts'
import { engineRunText } from './engine-run-text.ts'
import { engineRunStop, requireEngineRun } from './engine-run-verdict.ts'
import { importCacheNote, ensureImportCache } from './godot.ts'
import { onProvidedDisplay } from './provided-display.ts'
import { renders, type Render, vulkanPinning, withDisplay } from './visuals.ts'

/** Godot's own arguments: those before its script's --. */
function ownArguments(forward: readonly string[]): readonly string[] {
  return forward.includes('--') ? forward.slice(0, forward.indexOf('--')) : forward
}

/**
 * Godot's arguments and environment with their -s script run through gd/script_runner.gd, which
 * loads it, named in GODOT_DEV_SCRIPT, once the autoloads are up; unchanged without one, or with
 * --check-only.
 */
function throughRunner(forward: readonly string[], env: Context['env']) {
  const own = ownArguments(forward)
  const at = own.findIndex((arg) => arg === '-s' || arg === '--script')
  const script = at === -1 ? undefined : own[at + 1]
  if (script === undefined || own.includes('--check-only')) return { forward, env }
  const runner = join(helperRoot, 'script_runner.gd')
  return { forward: forward.with(at + 1, runner), env: { ...env, GODOT_DEV_SCRIPT: script } }
}

/** Where an engine run draws: Godot's arguments, and the render withDisplay gives it. */
export type DisplayPlan = Readonly<{
  forward: readonly string[]
  /** Headless leaves the environment's display as it is: unused under --headless, else render run's. */
  render: Render
}>

/**
 * Where a run draws: on a private Xvfb display when render asks for software or gpu; on render
 * run's display when render is unset inside one; otherwise nowhere, with --headless added to
 * Godot's own arguments unless they hold it. A desktop's display in the environment is never drawn
 * on.
 */
export function displayPlan(
  forward: readonly string[],
  env: Context['env'],
  render?: Render,
): DisplayPlan {
  if (ownArguments(forward).includes('--headless')) return { forward, render: 'headless' }
  if (render !== undefined && render !== 'headless') return { forward, render }
  if (render === undefined && onProvidedDisplay(env)) return { forward, render: 'headless' }
  return { forward: ['--headless', ...forward], render: 'headless' }
}

/** An engine run's input, as runEngine needs it. */
type EngineRunInput = Readonly<{
  forward: readonly string[]
  timeout: number
  allowErrors: boolean
  render?: Render | undefined
}>

/**
 * Godot on the arguments, through the script runner, where displayPlan says (holding the GPU lease
 * for gpu), stopped at the first line engineRunStop names.
 */
function runEngine(ctx: Context, input: EngineRunInput) {
  const plan = displayPlan(input.forward, ctx.env, input.render)
  const { forward, env } = throughRunner(plan.forward, ctx.env)
  return withGpu(ctx.ws, plan.render, { env, signal: ctx.signal }, (leased) =>
    withDisplay(plan.render, leased, ctx.signal, (drawn) =>
      engine(ctx.ws, forward, {
        env: { ...drawn },
        signal: ctx.signal,
        log: jobOf(ctx).log('engine'),
        timeoutMs: input.timeout * 1000,
        failPattern: engineRunStop(input.allowErrors),
      }),
    ),
  )
}

define({
  name: 'engine run',
  description: `Run Godot on the checkout with process ownership and network isolation; its arguments follow --. Use it for a one-off engine command no other operation covers; editors, imports and exports have their own. It fails, as the gate's run step does, when Godot exits nonzero or logs an error (a SCRIPT ERROR from a -s script, any ERROR: line, or a leak at exit), naming the first error lines and the log; allowErrors keeps the exit status as the only verdict. Without allowErrors it stops Godot at the first SCRIPT ERROR rather than wait out the timeout, as a -s script that errors before its quit() never exits. It takes a slot of the machine's Godot pool, waiting while none is free; one run under network run or render run uses theirs. Godot runs on the checkout itself, not a copy (only its network is private): a ResourceSaver.save or other write to res:// changes the checkout's files, though a scene or resource saved headless loses its UIDs, so scene work goes through an editor. A -s script under .tmp/ loads by res://.tmp/ or its absolute path. Godot itself loads a -s script before the autoloads, so a class it reaches that names one fails to compile with Identifier not found; engine run instead has gd/script_runner.gd load the script once they are up and become it, calling its _initialize() a frame later (a MainLoop script so runs on a SceneTree, with the autoloads); with --check-only Godot loads it itself. Its Godot runs with GODOT_MCP_RUNTIME=0, out of the MCP registry, so it can't evict the open editor. It runs headless by default: Godot gets --headless and draws nothing, so a run never touches the desktop's display. render software or gpu draws on a private Xvfb display with software Vulkan (lavapipe) or the graphics card, holding the machine's GPU lease; inside render run, a run with render unset draws on render run's display. A run that finds no display stops at once with DISPLAY_UNAVAILABLE. ${vulkanPinning}`,
  schema: z
    .object({
      forward: z
        .array(z.string())
        .min(1)
        .describe(
          'Godot\'s arguments, one word each; a --headless among them keeps the run headless whatever render says. On the CLI give them after -- (engine run -- -s /abs/x.gd): --forward="-s x" is a single word Godot doesn\'t split, so it never sees -s.',
        ),
      timeout: z.coerce
        .number()
        .positive()
        .default(300)
        .describe('Seconds before the engine is stopped. Default 300.'),
      render: z
        .enum(renders)
        .optional()
        .describe(
          "headless (the default): Godot gets --headless. software or gpu: it draws on a private Xvfb display, never the desktop's. Unset inside render run: it draws on render run's display.",
        ),
      allowErrors: z
        .boolean()
        .default(false)
        .describe(
          'Pass even though Godot logs errors (SCRIPT ERROR, ERROR: lines, leaks), for a command expected to log them; the exit status still counts. Default false: a logged error fails the run.',
        ),
      grep: z
        .string()
        .min(1)
        .refine(isRegex, 'not a valid JavaScript regular expression')
        .optional()
        .describe(
          "A JavaScript regular expression (one alternation for several: 'FK-grip|measure'): the result's lines are the log's lines it matches, in order, up to 80 with a count of the rest, whether the run passes or fails. Without it, a passing run's lines are its output without the engine's boilerplate (banner, driver lines, editor and import progress, leaks at exit).",
        ),
    })
    .strict(),
  text: engineRunText,
  job: true,
  needs: { memory: true },
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    if (
      input.forward.some(
        (arg) => ['--editor', '-e', '--import'].includes(arg) || arg.startsWith('--export'),
      )
    )
      throw new ToolError(
        'USE_MANAGED_OPERATION',
        'Use import, editor start or export for editor processes.',
      )
    const importCache = await ensureImportCache(ctx)
    const result = await runEngine(ctx, input)
    const grep = input.grep === undefined ? undefined : new RegExp(input.grep, 'u')
    const shown = runLines(fullOutput(result), grep)
    requireEngineRun({
      result,
      allowErrors: input.allowErrors,
      note: importCacheNote(importCache),
      grep: input.grep === undefined ? undefined : { pattern: input.grep, shown },
    })
    return { ...result, ...shown, ...(importCache ? { importCache } : {}), ...(input.grep === undefined ? {} : { grep: input.grep }) }
  },
})
