import { admit, admittedCommand } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { engineCaller } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import { desktopEnvironment, privateCommand } from '../core/environment.ts'
import { define, type Context } from '../core/operations.ts'
import { startProcess, type ManagedProcess } from '../editor/processes.ts'
import { copiesCommand } from './copies-command.ts'
import { copiesStarted } from './play-copies.ts'
import { playImport } from './play-import.ts'
import { playStarted } from './play-start.ts'

/** The environment the game plays in: the desktop's, under the checkout's and the engine's. */
async function playEnvironment(ctx: Context): Promise<Record<string, string | undefined>> {
  const env: Record<string, string | undefined> = {
    ...(await desktopEnvironment()),
    ...ctx.env,
    ...config(ctx.ws).engine.environment,
    GODOT_MCP_RUNTIME: '0',
  }
  // The copies outlive play's job, so they are none of its children.
  delete env['GODOT_DEV_JOB_DIR']
  // On a Wayland desktop, Godot would take XWayland's DISPLAY first, where Vulkan can't present on
  // the NVIDIA card (no DRI3): the window never shows. Without DISPLAY it plays on Wayland.
  if ((env['WAYLAND_DISPLAY'] ?? '') !== '') delete env['DISPLAY']
  return env
}

/** Godot's arguments that start a scene other than the main one: a SceneTree script runs with -s. */
function sceneArguments(scene: string | undefined): string[] {
  if (scene === undefined) return []
  return scene.endsWith('.gd') ? ['-s', scene] : [scene]
}

/** One copy of the game, playing on its own. */
function soloCommand(
  ctx: Context,
  env: Readonly<Record<string, string | undefined>>,
  forward: readonly string[],
  scene?: string,
): string[] {
  return [
    env['GODOT'] ?? 'godot',
    '--path',
    ctx.ws.root,
    ...sceneArguments(scene),
    '--',
    ...forward,
  ]
}

/**
 * Starts the game, admitted as a drawn engine a copy that never queues (ADR 0005): it registers
 * over the pools at once and is listed as their holder until its process exits, which later
 * launches wait for.
 */
async function play(
  ctx: Context,
  input: Parameters<typeof copiesCommand>[1],
): Promise<ManagedProcess> {
  const env = await playEnvironment(ctx)
  const launch =
    input.copies === 1
      ? { command: soloCommand(ctx, env, input.forward, input.scene), dir: undefined }
      : copiesCommand(ctx, input)
  // A class_name script or an asset that landed without an import fails to load: a blank screen.
  const importCache = await playImport(ctx)
  const run = {
    operation: 'play',
    engines: engineClaims(ctx.ws, input.copies, { claim: 'drawn' }),
    readsImport: false,
    queue: 'never',
    holder: 'started',
    inside: engineCaller({ ...ctx, env }),
  } as const
  const started = await admit(ctx.ws, run, async (held) => {
    const admitted = admittedCommand(held, launch.command, { env, wrap: privateCommand })
    const process = startProcess(ctx, 'play', admitted.command, admitted.env)
    if (launch.dir === undefined) await playStarted(ctx, process, admitted.env)
    else
      await copiesStarted(
        ctx,
        { worker: process, dir: launch.dir, copies: input.copies },
        admitted.env,
      )
    return process
  })
  return { ...started, ...(importCache ? { importCache } : {}) }
}

define({
  name: 'play',
  description:
    "Play the game windowed in the background, one copy or several sharing a private local network; game options follow --. For a human to play; agents check visuals offscreen instead. A class_name script or an asset the import cache lacks (branches landed without an import) would leave a blank screen, so it first brings the cache up to date as the gate does: an open editor rescans, otherwise a headless import runs, in a slot of the machine's Godot pool. It holds the checkout lease for that import alone, and never waits for it: a current cache needs none, and when another run (an agent's scenario run) holds it, play starts the game on the current import without importing, and says so in importCache.skipped and importCache.reason. With no DISPLAY or WAYLAND_DISPLAY in its environment, it plays on the desktop session's own display, found from its sockets: the newest wayland-* in XDG_RUNTIME_DIR that accepts a connection, else the lowest X socket in /tmp/.X11-unix that accepts and no Xvfb holds (with the default ~/.Xauthority). Each copy is watched as it starts, until Godot names its renderer or 15 s pass: a copy whose display drivers all fail fails play with DISPLAY_UNAVAILABLE, and one that exits as it starts with PLAY_EXITED, each naming its log. With several copies, one that fails so stops them all, and play fails naming each failed copy (copy 1 hosts and the others start once it is ready, so a host that fails leaves them never started). Its copies take an engine slot each and claim their whole memory limit (engine.memoryGB) of the machine's engine memory at once, never waiting: they are listed as the pools' holders until the game exits, and agents' launches wait for them meanwhile; they run with GODOT_MCP_RUNTIME=0, out of the MCP registry: the MCP runtime tools don't reach them.",
  schema: z
    .object({
      copies: z.coerce
        .number()
        .int()
        .min(1)
        .max(16)
        .default(1)
        .describe('How many copies to start; default 1.'),
      port: z.coerce
        .number()
        .int()
        .min(1024)
        .max(65535)
        .default(24480)
        .describe('The local port several copies meet on; default 24480.'),
      forward: z
        .array(z.string())
        .default([])
        .describe("The game's own options, given after --; default none."),
      scene: z
        .string()
        .regex(/^res:\/\/.+\.(tscn|scn|gd)$/u)
        .optional()
        .describe(
          'A scene to play instead of the main one, as res://...tscn, or a SceneTree script as res://...gd (run with -s), such as a prototype; one copy only. Default the main scene.',
        ),
    })
    .strict(),
  job: true,
  readsMarkdown: false,
  dev: true,
  handler: play,
})
