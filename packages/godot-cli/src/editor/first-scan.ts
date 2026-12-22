// The wait for a new editor's first filesystem scan. Godot writes no file as that scan ends: its
// filesystem_cache10 comes before the script documentation is rebuilt, and its filesystem_update4
// only once a known file changes. So the editor is asked, through the toolkit's bridge.
import { ToolError, alive, nextLook } from '@benfeather-skills/engine-runtime'

import { registryBridges } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { bridgeCall } from './bridge-call.ts'
import type { ManagedProcess } from './processes.ts'

/** How long one ask waits: a scan holds up the editor's main thread, and its bridge with it. */
const askMs = 10_000

/** The longest between two asks, each a session of its own on the editor's main thread. */
const slowestMs = 100

/**
 * Why the editor's scan isn't known to be over, or undefined once the editor says it is.
 * @param ctx - The operation's context.
 * @param pid - The editor's process.
 * @returns Why.
 */
function scanPending(ctx: Context, pid: number): Promise<string | undefined> {
  const bridge = registryBridges(ctx.ws).find((entry) => entry.pid === pid)
  if (bridge === undefined) return Promise.resolve('The editor is not in the registry.')
  // The toolkit's wait on EditorFileSystem.is_scanning(), true until the first scan has ended;
  // with no time to wait, it answers at once.
  return bridgeCall(
    bridge,
    { method: 'editor.wait_for_idle', params: { timeout_ms: 0 } },
    AbortSignal.any([ctx.signal, AbortSignal.timeout(askMs)]),
  )
}

/**
 * Waits until the new editor says its first filesystem scan has ended. Every MCP server's first act
 * on connecting is extensions_refresh, a rescan; on an editor still on its first scan of a fresh
 * checkout, Godot crashes regenerating script documentation.
 * @param ctx - The operation's context.
 * @param launcher - The launcher.
 * @param pid - The editor's process, as the registry names it.
 * @param deadline - The deadline.
 * @throws ToolError EDITOR_EXITED when the editor ends first, EDITOR_NOT_READY at the deadline.
 */
export async function awaitFirstScan(
  ctx: Context,
  launcher: ManagedProcess,
  pid: number,
  deadline: number,
): Promise<void> {
  using looks = nextLook({ slowestMs, signal: ctx.signal })
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    const pending = await scanPending(ctx, pid)
    if (pending === undefined) return
    ctx.signal.throwIfAborted()
    if (!alive(launcher.pid, launcher.identity))
      throw new ToolError('EDITOR_EXITED', 'The new editor exited during its first scan.', {
        log: launcher.log,
      })
    if (Date.now() >= deadline)
      throw new ToolError(
        'EDITOR_NOT_READY',
        `The editor (pid ${launcher.pid}) had not ended its first scan before the timeout; it is still running, so read its log, then try a call or godot-cli editor restart. Last answer: ${pending}`,
        { log: launcher.log },
      )
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await looks.again(deadline - Date.now())
  }
}
