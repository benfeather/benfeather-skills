import {
  fullOutput,
  requireSuccess,
  ToolError,
  type ProcessResult,
} from '@benfeather-skills/engine-runtime'

import { withoutKnownErrors, type KnownErrors } from './known-errors.ts'

/**
 * The lines of Godot's output that fail an engine run: engine, script and shader errors, and leaks
 * at exit. X11's "NO GRAB" (a window taking the mouse with no window manager to focus it, as on a
 * private display) is no error of the game's, so it fails nothing.
 */
export const engineErrors =
  /^(?:(?:USER )?(?:SCRIPT |SHADER )?ERROR:(?! NO GRAB\s*$)|.*(?:leaked at exit|still in use at exit))/mu

/**
 * Fails an engine run that exited non-zero or logged an engine error or leak.
 *
 * @param result - The engine run.
 * @param name - What ran, for the error's message.
 * @param known - The errors that don't fail it (engine.knownErrors).
 * @throws ToolError ENGINE_ERROR, or requireSuccess's error for a failed exit.
 */
export function assertEngine(result: ProcessResult, name: string, known: KnownErrors): void {
  requireSuccess(result)
  if (engineErrors.test(withoutKnownErrors(fullOutput(result), known)))
    throw new ToolError('ENGINE_ERROR', `${name} logged an engine error or leak.`, result)
}
