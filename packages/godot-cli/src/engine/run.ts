import { z } from 'zod'

import { godotArgs } from '../core/godot-args.ts'
import { define } from '../core/operations.ts'
import { importCacheNote } from './godot.ts'
import { refuseManagedMode } from './managed-mode.ts'
import { runEngine } from './run-engine.ts'
import { engineRunLog, grepPattern, runLines } from './run-output.ts'
import { engineRunText } from './run-text.ts'
import { failingErrorLines, requireEngineRun } from './run-verdict.ts'
import { displayField, renders, vulkanPinning } from './visuals.ts'

define({
  name: 'engine run',
  description: `Run Godot on the checkout with process ownership and network isolation; its arguments follow --. Use it for a one-off engine command no other operation covers; editors, imports and exports have their own. It fails, as the gate's run step does, when Godot exits nonzero or logs an error (a SCRIPT ERROR from a -s script, any ERROR: line, or a leak at exit), naming the first error lines and the log; allowErrors keeps the exit status as the only verdict. Without allowErrors it stops Godot at the first SCRIPT ERROR rather than wait out the timeout, as a -s script that errors before its quit() never exits. It takes a slot of the machine's Godot pool, waiting while none is free; one run under network run or render run uses theirs. Godot runs on the checkout itself, not a copy (only its network is private; on macOS it plays on the machine's loopback, whose ports runs share, and reaches nothing else): a ResourceSaver.save or other write to res:// changes the checkout's files, though a scene or resource saved headless loses its UIDs, so scene work goes through an editor. A -s script under .tmp/ loads by res://.tmp/ or its absolute path. Godot itself loads a -s script before the autoloads, so a class it reaches that names one fails to compile with Identifier not found; engine run instead has gd/script_runner.gd load the script once they are up and become it, calling its _initialize() a frame later (a MainLoop script so runs on a SceneTree, with the autoloads); with --check-only Godot loads it itself. Its Godot runs with GODOT_MCP_RUNTIME=0, out of the MCP registry, so it can't evict the open editor. It runs headless by default: Godot gets --headless and draws nothing, so a run never touches the desktop's display. render software or gpu draws on a private display, an Xvfb or with display wayland a headless Wayland compositor (sway, Godot on its Wayland driver), with software Vulkan (lavapipe) or the graphics card, holding one slot of the machine's GPU lease, or all of it with timed; inside render run, a run with render unset draws on render run's display. macOS has neither display nor lavapipe: there render gpu draws with no window, in Godot's embedded mode, and software fails with RENDERER_UNAVAILABLE. A run that finds no display stops at once with DISPLAY_UNAVAILABLE. A drawn run presents its whole window, at --resolution, to its display, so the frame times a script measures there include presenting, a cost that grows with the window and on Linux's Xvfb can exceed the frame's own: to capture or time a large picture, give a small --resolution and draw into a SubViewport of the picture's size (the godot skill's performance.md). ${vulkanPinning}`,
  schema: z
    .object({
      forward: z
        .array(z.string())
        .min(1)
        .describe(
          "Godot's own command line, one word each, read once as Godot reads it: a --headless among its own arguments keeps the run headless whatever render says, its -s or --script names the script, and words after its own -- are the script's. --editor, -e, --import and --export-* are refused for editor start, import and export. On the CLI give them after -- (engine run -- -s /abs/x.gd -- --verbose-log); --forward is not a flag.",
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
          "headless (the default): Godot gets --headless. software or gpu: it draws on a private display (display picks Xvfb or Wayland), never the desktop's; on macOS gpu draws with no window, and software is unavailable. Unset inside render run: it draws on render run's display.",
        ),
      display: displayField,
      timed: z
        .boolean()
        .default(false)
        .describe(
          "The run times frames: drawn on the GPU, it takes the whole GPU lease and draws alone. The times are the script's own, and a whole frame's includes presenting the window. Default false: it shares the card with other drawn runs.",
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
        .refine(
          (pattern) => grepPattern(pattern) !== undefined,
          'not a valid JavaScript regular expression',
        )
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
    const godot = godotArgs(input.forward)
    refuseManagedMode(godot)
    const { result, importCache } = await runEngine(ctx, { ...input, godot })
    const grep = input.grep === undefined ? undefined : grepPattern(input.grep)
    const text = engineRunLog(result)
    const shown = runLines(text, grep)
    requireEngineRun({
      result,
      text,
      logged: failingErrorLines(ctx.ws, text),
      allowErrors: input.allowErrors,
      note: importCacheNote(importCache),
      grep: input.grep === undefined ? undefined : { pattern: input.grep, shown },
    })
    return {
      ...result,
      ...shown,
      ...(importCache ? { importCache } : {}),
      ...(input.grep === undefined ? {} : { grep: input.grep }),
    }
  },
})
