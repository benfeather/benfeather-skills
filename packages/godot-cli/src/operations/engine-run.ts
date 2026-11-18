import { join } from 'node:path'

import { ToolError, fullOutput } from 'dev-runtime'
import { z } from 'zod'

import { helperRoot } from '../core/config.ts'
import { engine } from '../core/environment.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { engineErrors, importCacheNote, ensureImportCache } from './godot.ts'
import { vulkanPinning, withDisplay } from './visuals.ts'

const SHOWN_ERRORS = 12

/** The first lines of Godot's output that engineErrors fails: errors and leaks at exit. */
export function engineErrorLines(text: string): string[] {
  const line = new RegExp(engineErrors.source, 'u')
  return text
    .split('\n')
    .filter((l) => line.test(l))
    .slice(0, SHOWN_ERRORS)
}

/**
 * Godot's arguments and environment with their -s script run through gd/script_runner.gd, which
 * loads it, named in GODOT_DEV_SCRIPT, once the autoloads are up; unchanged without one, or with
 * --check-only.
 */
function throughRunner(forward: readonly string[], env: Context['env']) {
  const own = forward.includes('--') ? forward.slice(0, forward.indexOf('--')) : forward
  const at = own.findIndex((arg) => arg === '-s' || arg === '--script')
  const script = at === -1 ? undefined : own[at + 1]
  if (script === undefined || own.includes('--check-only')) return { forward, env }
  const runner = join(helperRoot, 'script_runner.gd')
  return { forward: forward.with(at + 1, runner), env: { ...env, GODOT_DEV_SCRIPT: script } }
}

/**
 * Whether Godot's own arguments (those before its script's --) draw, and the environment has no
 * display to draw on, as an agent's shell has none: such a run gets a private one.
 */
export function needsDisplay(forward: readonly string[], env: Context['env']): boolean {
  const own = forward.includes('--') ? forward.slice(0, forward.indexOf('--')) : forward
  const shown = (env['DISPLAY'] ?? '') !== '' || (env['WAYLAND_DISPLAY'] ?? '') !== ''
  return !own.includes('--headless') && !shown
}

/**
 * Godot on the arguments, through the script runner, on a private display when it draws
 * (needsDisplay).
 */
function runEngine(ctx: Context, given: readonly string[], timeout: number) {
  const { forward, env } = throughRunner(given, ctx.env)
  return withDisplay(
    needsDisplay(forward, env) ? 'software' : 'headless',
    env,
    ctx.signal,
    (drawn) =>
      engine(ctx.ws, forward, {
        env: { ...drawn },
        signal: ctx.signal,
        log: jobOf(ctx).log('engine'),
        timeoutMs: timeout * 1000,
      }),
  )
}

define({
  name: 'engine run',
  description: `Run Godot on the checkout with process ownership and network isolation; its arguments follow --. Use it for a one-off engine command no other operation covers; editors, imports and exports have their own. It fails, as the gate's run step does, when Godot exits nonzero or logs an error (a SCRIPT ERROR from a -s script, any ERROR: line, or a leak at exit), naming the first error lines; allowErrors keeps the exit status as the only verdict. It takes a slot of the machine's Godot pool, waiting while none is free; one run under network run or render run uses theirs. Godot runs on the checkout itself, not a copy (only its network is private): a ResourceSaver.save or other write to res:// changes the checkout's files, though a scene or resource saved headless loses its UIDs, so scene work goes through an editor. A -s script under .tmp/ loads by res://.tmp/ or its absolute path. Godot itself loads a -s script before the autoloads, so a class it reaches that names one fails to compile with Identifier not found; engine run instead has gd/script_runner.gd load the script once they are up and become it, calling its _initialize() a frame later (a MainLoop script so runs on a SceneTree, with the autoloads); with --check-only Godot loads it itself. Its Godot runs with GODOT_MCP_RUNTIME=0, out of the MCP registry, so it can't evict the open editor. A run without --headless draws: on the display its environment has, as inside render run, else on a private Xvfb display with software Vulkan (lavapipe); for the graphics card, run it inside render run --mode gpu. ${vulkanPinning}`,
  schema: z
    .object({
      forward: z
        .array(z.string())
        .min(1)
        .describe(
          'Godot\'s arguments, one word each. On the CLI give them after -- (engine run -- --headless -s /abs/x.gd): --forward="--headless -s x" is a single word Godot doesn\'t split, so it runs drawn and never sees --headless.',
        ),
      timeout: z.coerce
        .number()
        .positive()
        .default(300)
        .describe('Seconds before the engine is stopped. Default 300.'),
      allowErrors: z
        .boolean()
        .default(false)
        .describe(
          'Pass even though Godot logs errors (SCRIPT ERROR, ERROR: lines, leaks), for a command expected to log them; the exit status still counts. Default false: a logged error fails the run.',
        ),
    })
    .strict(),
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
    const result = await runEngine(ctx, input.forward, input.timeout)
    if (result.exitCode !== 0 || result.timedOut)
      throw new ToolError(
        result.timedOut ? 'PROCESS_TIMEOUT' : 'PROCESS_FAILED',
        `Godot ${result.timedOut ? 'timed out' : `exited ${result.exitCode}`}.${importCacheNote(importCache)}`,
        result,
      )
    const errors = input.allowErrors ? [] : engineErrorLines(fullOutput(result))
    if (errors.length > 0)
      throw new ToolError(
        'ENGINE_ERROR',
        `Godot exited 0 but logged ${errors.length === SHOWN_ERRORS ? 'at least ' : ''}${errors.length} errors, first: ${errors[0]} (pass allowErrors if they are expected).${importCacheNote(importCache)}`,
        { ...result, errors },
      )
    return { ...result, ...(importCache ? { importCache } : {}) }
  },
})
