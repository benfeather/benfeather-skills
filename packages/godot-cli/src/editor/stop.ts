import { ToolError } from '@benfeather-skills/engine-runtime'

import { editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { displayProcess } from './display.ts'
import { releaseEditorPorts } from './ports.ts'
import { stopProcess } from './processes.ts'
import { quitEditors } from './wait.ts'

/** What editor stop closed: the editors that quit, and the editor and display processes it stopped. */
export type StoppedEditor = {
  readonly closed: readonly { pid: number; forced: boolean }[]
  readonly editor: unknown
  readonly display: unknown
}

/**
 * Stops the editor godot-cli started in the checkout, its private display and its hold on its
 * ports.
 * @param ctx - The operation's context.
 * @returns The editor and display processes stopped.
 */
export async function stopManaged(ctx: Context): Promise<Omit<StoppedEditor, 'closed'>> {
  const editor = await stopProcess(ctx, 'editor')
  const display = await stopProcess(ctx, displayProcess)
  releaseEditorPorts(ctx.ws)
  return { editor, display }
}

/**
 * Closes a worktree's editor and stops its private display. The main checkout's editor belongs to
 * whoever works there, so closing it takes `main`.
 *
 * @param ctx - The operation's context, whose checkout's editor closes.
 * @param input - Seconds each editor has to quit before it is killed, and whether the main
 *   checkout's may close.
 * @returns The editors that quit, and the editor and display processes stopped.
 * @throws ToolError EDITOR_MAIN_CHECKOUT, in the main checkout without `main`.
 */
export async function editorStop(
  ctx: Context,
  input: Readonly<{ grace: number; main: boolean }>,
): Promise<StoppedEditor> {
  if (!ctx.ws.isWorktree && !input.main)
    throw new ToolError(
      'EDITOR_MAIN_CHECKOUT',
      "This is the main checkout, whose editor its owner uses; pass main to close it anyway, or give the worktree's checkout.",
    )
  const closed = await quitEditors(ctx, editorPids(ctx.ws, true), input.grace * 1000)
  return { closed, ...(await stopManaged(ctx)) }
}
