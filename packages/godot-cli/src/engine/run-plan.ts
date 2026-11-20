import { join } from 'node:path'

import { helperRoot } from '../core/config.ts'
import type { Context } from '../core/operations.ts'
import { onProvidedDisplay } from './provided-display.ts'
import type { Render } from './visuals.ts'

/** Godot's own arguments: those before its script's --. */
function ownArguments(forward: readonly string[]): readonly string[] {
  return forward.includes('--') ? forward.slice(0, forward.indexOf('--')) : forward
}

/**
 * Godot's arguments and environment with their -s script run through gd/script_runner.gd, which
 * loads it, named in GODOT_DEV_SCRIPT, once the autoloads are up; unchanged without one, or with
 * --check-only.
 */
export function throughRunner(
  forward: readonly string[],
  env: Context['env'],
): Readonly<{ forward: readonly string[]; env: Context['env'] }> {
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
