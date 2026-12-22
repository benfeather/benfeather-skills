import { ToolError, alive, processIdentity } from '@benfeather-skills/engine-runtime'

import { registryEditors } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { godotCall } from '../mcp/mcp.ts'
import { errorMessage } from '../core/error-message.ts'
import { awaitFirstScan } from './first-scan.ts'
import type { ManagedProcess } from './processes.ts'

function signalPid(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch {
    /* Already gone. */
  }
}

/**
 * Asks each editor to quit, then kills the ones still running after the grace period.
 * @param pids - The pids.
 * @param graceMs - The grace ms.
 * @returns What it gives.
 */
async function closeEditors(
  pids: readonly number[],
  graceMs: number,
): Promise<{ pid: number; forced: boolean }[]> {
  const owned = pids.map((pid) => ({ pid, identity: processIdentity(pid) }))
  const running = () => owned.filter((p) => alive(p.pid, p.identity))
  for (const { pid } of owned) signalPid(pid, 'SIGTERM')
  const deadline = Date.now() + graceMs
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  while (running().length > 0 && Date.now() < deadline) await Bun.sleep(100)
  const forced = running()
  for (const { pid } of forced) signalPid(pid, 'SIGKILL')
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 50 && running().length > 0; i++) await Bun.sleep(100)
  if (running().length > 0)
    throw new ToolError('EDITOR_STOP_FAILED', 'An editor survived SIGKILL.', running())
  return owned.map(({ pid }) => ({ pid, forced: forced.some((p) => p.pid === pid) }))
}

/**
 * Asks the checkout's editor to quit through its bridge, so it saves its caches on the way out (the
 * script documentation cache above all: without it the next start rebuilds every script's docs, and
 * the extensions_refresh a connecting MCP server sends crashes it), then closes any editor still
 * running after the grace period as closeEditors does.
 * @param ctx - The operation's context.
 * @param pids - The pids.
 * @param graceMs - The grace ms.
 * @returns What it gives.
 */
export async function quitEditors(
  ctx: Context,
  pids: readonly number[],
  graceMs: number,
): Promise<{ pid: number; forced: boolean }[]> {
  const owned = pids.map((pid) => ({ pid, identity: processIdentity(pid) }))
  if (owned.length > 0) {
    const quit = { code: 'get_tree().quit()', channel: 'editor' }
    try {
      await godotCall(ctx, [{ name: 'execute_code', arguments: quit }])
    } catch {
      // An editor that doesn't answer is closed by signal below.
    }
    const deadline = Date.now() + graceMs
    while (owned.some((p) => alive(p.pid, p.identity)) && Date.now() < deadline)
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      await Bun.sleep(100)
  }
  // The grace period is spent: one still running has two seconds to answer SIGTERM.
  return closeEditors(pids, Math.min(graceMs, 2000))
}

/**
 * Waits for a registry entry from an editor other than the ones just closed.
 * @param ctx - The operation's context.
 * @param closed - The closed.
 * @param launcher - The launcher.
 * @param deadline - The deadline.
 * @returns What it gives.
 */
export async function awaitRegistration(
  ctx: Context,
  closed: readonly number[],
  launcher: ManagedProcess,
  deadline: number,
): Promise<{ pid: number; port: number }> {
  while (Date.now() < deadline) {
    const entry = registryEditors(ctx.ws).find((e) => !closed.includes(e.pid))
    if (entry) return entry
    if (!alive(launcher.pid, launcher.identity))
      throw new ToolError('EDITOR_EXITED', 'The new editor exited before it registered.', {
        log: launcher.log,
      })
    ctx.signal.throwIfAborted()
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(250)
  }
  throw new ToolError('EDITOR_TIMEOUT', 'Editor did not register within the timeout.', {
    log: launcher.log,
  })
}

function lastFailure(error: unknown): string {
  return errorMessage(error)
}

/**
 * Throws once another call can't help: the editor has exited, or the deadline has passed.
 * @param launcher - The launcher.
 * @param deadline - The deadline.
 * @param failure - The failure.
 * @param tries - The tries.
 */
function assertRetryable(
  launcher: ManagedProcess,
  deadline: number,
  failure: string,
  tries: number,
): void {
  if (!alive(launcher.pid, launcher.identity))
    throw new ToolError('EDITOR_EXITED', 'The new editor exited before it answered a call.', {
      log: launcher.log,
    })
  if (Date.now() >= deadline)
    throw new ToolError(
      'EDITOR_NOT_READY',
      `The editor (pid ${launcher.pid}) registered but answered no call before the timeout; it is still running, so read its log, then try a call or godot-cli editor restart. Last failure: ${failure}`,
      { log: launcher.log, tries },
    )
}

/**
 * Waits until the editor answers a call. Its MCP plugin listens and registers before the editor has
 * loaded, and the add-on closes a session whose auth it hasn't read within 2 s of the connection,
 * so a call made while the editor loads fails AUTH_FAILED ("auth timeout").
 * @param ctx - The operation's context.
 * @param launcher - The launcher.
 * @param deadline - The deadline.
 * @returns The number.
 */
export async function awaitAnswer(
  ctx: Context,
  launcher: ManagedProcess,
  deadline: number,
): Promise<number> {
  for (let tries = 1; ; tries++) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      await godotCall(ctx, [{ name: 'editor_get_console', arguments: { limit: 1 } }])
      return tries
    } catch (error) {
      assertRetryable(launcher, deadline, lastFailure(error), tries)
      ctx.signal.throwIfAborted()
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      await Bun.sleep(1000)
    }
  }
}

/**
 * Waits until the editor a launcher opened is ready for calls: registered, its first scan over, and
 * answering through the MCP server.
 * @param ctx - The operation's context.
 * @param closed - The editors just closed, whose registry entries may outlast them.
 * @param launcher - The launcher.
 * @param deadline - The deadline.
 * @returns Its registry entry, and how many calls it took to get an answer.
 */
export async function awaitReady(
  ctx: Context,
  closed: readonly number[],
  launcher: ManagedProcess,
  deadline: number,
): Promise<{ registry: { pid: number; port: number }; answered: number }> {
  const registry = await awaitRegistration(ctx, closed, launcher, deadline)
  await awaitFirstScan(ctx, launcher, registry.pid, deadline)
  return { registry, answered: await awaitAnswer(ctx, launcher, deadline) }
}
