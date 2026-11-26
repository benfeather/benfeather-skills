import { join } from 'node:path'

import { helperRoot } from '../core/config.ts'
import type { GodotArgs } from '../core/godot-args.ts'
import type { Context } from '../core/operations.ts'
import { onProvidedDisplay } from './provided-display.ts'
import type { Render } from './visuals.ts'

/**
 * Godot's command line and environment with its -s script run through gd/script_runner.gd, which
 * loads it, named in GODOT_DEV_SCRIPT, once the autoloads are up; unchanged without one, or with
 * --check-only.
 */
export function throughRunner(
  godot: GodotArgs,
  env: Context['env'],
): Readonly<{ godot: GodotArgs; env: Context['env'] }> {
  if (godot.script === undefined || godot.checkOnly) return { godot, env }
  const runner = join(helperRoot, 'script_runner.gd')
  return { godot: { ...godot, script: runner }, env: { ...env, GODOT_DEV_SCRIPT: godot.script } }
}

/** Where an engine run draws: Godot's command line, and the render withDisplay gives it. */
export type DisplayPlan = Readonly<{
  godot: GodotArgs
  /** Headless leaves the environment's display as it is: unused under --headless, else render run's. */
  render: Render
}>

/**
 * Where a run draws: on a private Xvfb display when render asks for software or gpu; on render
 * run's display when render is unset inside one; otherwise nowhere, made headless unless Godot's
 * own arguments already are. A desktop's display in the environment is never drawn on.
 */
export function displayPlan(godot: GodotArgs, env: Context['env'], render?: Render): DisplayPlan {
  if (godot.headless) return { godot, render: 'headless' }
  if (render !== undefined && render !== 'headless') return { godot, render }
  if (render === undefined && onProvidedDisplay(env)) return { godot, render: 'headless' }
  return { godot: { ...godot, headless: true }, render: 'headless' }
}
