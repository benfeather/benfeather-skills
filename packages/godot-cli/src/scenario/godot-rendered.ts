import { godotArgs, godotWords } from '../core/godot-args.ts'
import type { Render } from '../engine/visuals.ts'

/**
 * A scenario run's options with an engine-side --headless (among --godot-args, before Godot's --)
 * moved to its render, as Godot plays every copy headless whatever the run asked: the run is then
 * planned, admitted, given its GPU turn and recorded as it draws, as engine run's is
 * (run-plan.ts).
 *
 * @param input - The run's options as given.
 * @returns The options, headless and without that --headless when Godot's own arguments carry it.
 */
export function godotRendered<
  T extends Readonly<{ render?: Render | undefined; godotArgs: readonly string[] }>,
>(input: T): T {
  const godot = godotArgs(input.godotArgs)
  if (!godot.headless) return input
  return { ...input, render: 'headless', godotArgs: godotWords({ ...godot, headless: false }) }
}
