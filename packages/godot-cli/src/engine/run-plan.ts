import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { helperRoot } from '../core/config.ts'
import type { GodotArgs } from '../core/godot-args.ts'
import type { Context } from '../core/operations.ts'
import type { Display } from './display-server.ts'
import { onProvidedDisplay } from './provided-display.ts'
import type { Render } from './visuals.ts'

/**
 * Godot's command line and environment with its -s script run through gd/script_runner.gd, which
 * loads it, named in GODOT_CLI_SCRIPT, once the autoloads are up; unchanged without one, or with
 * --check-only.
 * @param godot - The godot.
 * @param env - The environment it runs under.
 * @returns Godot's command line and environment with its -s script run through gd/script_runner.gd,
 *   which loads it.
 */
export function throughRunner(
  godot: GodotArgs,
  env: Context['env'],
): Readonly<{ godot: GodotArgs; env: Context['env'] }> {
  if (godot.script === undefined || godot.checkOnly) return { godot, env }
  const runner = join(helperRoot, 'script_runner.gd')
  return { godot: { ...godot, script: runner }, env: { ...env, GODOT_CLI_SCRIPT: godot.script } }
}

/** Where an engine run draws: Godot's command line, and the render withDisplay gives it. */
export type DisplayPlan = Readonly<{
  godot: GodotArgs
  /** Headless leaves the environment's display as it is: unused under --headless, else render run's. */
  render: Render
}>

/**
 * Where a run draws: on a private display (Xvfb, or a headless sway for display wayland) when
 * render asks for software or gpu; on render run's display when render is unset inside one;
 * otherwise nowhere, made headless unless Godot's own arguments already are. A desktop's display in
 * the environment is never drawn on.
 *
 * @param godot - The godot.
 * @param env - The environment it runs under.
 * @param render - The render.
 * @param display - The display.
 * @returns Where a run draws.
 * @throws ToolError INVALID_ARGUMENT for display wayland on a run that opens no private display
 */
export function displayPlan(
  godot: GodotArgs,
  env: Context['env'],
  render?: Render,
  display?: Display,
): DisplayPlan {
  const plan = plannedRender(godot, env, render)
  if (display === 'wayland' && plan.render === 'headless')
    throw new ToolError(
      'INVALID_ARGUMENT',
      "display wayland opens a private Wayland display only for a drawn run: give render software or gpu, and no --headless among Godot's arguments.",
    )
  return plan
}

function plannedRender(godot: GodotArgs, env: Context['env'], render?: Render): DisplayPlan {
  if (godot.headless) return { godot, render: 'headless' }
  if (render !== undefined && render !== 'headless') return { godot, render }
  if (render === undefined && onProvidedDisplay(env)) return { godot, render: 'headless' }
  return { godot: { ...godot, headless: true }, render: 'headless' }
}
