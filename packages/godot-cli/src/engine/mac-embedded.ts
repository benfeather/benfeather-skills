// How Godot draws on macOS with no window.
import type { AdmissionContext } from '../core/engine-admission.ts'
import { checkedVersion, versionAtLeast } from '../core/environment.ts'
import type { Render } from './visuals.ts'

// Godot's embedded mode, which the editor's Game tab runs a game in: a background process with no
// window or Dock icon, drawing with the GPU, so a run never takes the focus of the person at the
// Mac. It crashes without a debugger, which --debug gives it, and the last two keep that debugger
// from stopping at a prompt.
const windowless = ['--embedded', '--debug', '--ignore-error-breaks', '--skip-breakpoints']

// Godot 4.8 won't start embedded mode without the editor's window and pid (#229). It reads neither
// here, with no editor's debugger to connect to, so any will do. An older Godot starts without them,
// and with a window would no longer let the game set its own size, which 4.8 never lets it.
const embeddedFrom48 = ['--wid', '1', '--editor-pid', '1']

/**
 * The arguments that start a Godot of `version` in embedded mode.
 * @param version - Its version; undefined is taken as older than 4.8.
 * @returns The arguments.
 */
export const embeddedArgs = (version: string | undefined): readonly string[] =>
  version !== undefined && versionAtLeast(version, '4.8.0')
    ? [...windowless, ...embeddedFrom48]
    : windowless

/**
 * The version embeddedArgs needs of the Godot that draws a run: only macOS's embedded mode differs
 * by it, so any other run is spared asking.
 * @param ctx - The operation's context, whose env chooses the Godot.
 * @param render - The render.
 * @returns The version, or undefined.
 */
export async function embeddedVersion(
  ctx: Pick<AdmissionContext, 'ws' | 'signal' | 'env'>,
  render: Render,
): Promise<string | undefined> {
  if (process.platform !== 'darwin' || render === 'headless') return undefined
  const version = await checkedVersion(ctx, ctx.env)
  return version
}
