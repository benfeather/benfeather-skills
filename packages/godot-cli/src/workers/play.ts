import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { run, waitForLog } from 'dev-runtime'

import { config } from '../core/config.ts'
import { workspace } from '../core/context.ts'
import { present } from '../core/narrow.ts'

/**
 * How play starts several copies: the checkout, the folder for their logs, how many, the port they
 * meet on, game options.
 */
export interface PlayRequest {
  readonly root: string
  readonly dir: string
  readonly copies: number
  readonly port: string
  readonly args: readonly string[]
}

/** Writes how a copy ended to `marker` through a rename, so play never reads one half written. */
function mark(marker: string, outcome: string): void {
  const temp = `${marker}.tmp`
  writeFileSync(temp, outcome)
  renameSync(temp, marker)
}

/**
 * Plays one copy until it ends, then marks how it ended in `marker` (its exit status, or stopped)
 * and calls `ended`.
 */
async function playCopy(
  command: readonly string[],
  options: Parameters<typeof run>[1],
  { marker, ended }: Readonly<{ marker: string; ended: () => void }>,
): Promise<void> {
  try {
    const { exitCode } = await run(command, options)
    mark(marker, String(exitCode))
  } catch (error) {
    mark(marker, 'stopped')
    throw error
  } finally {
    ended()
  }
}

/**
 * Plays copies of the game sharing a local network until they all end or the signal aborts; the
 * first hosts, and the others start once it does, while a host that ends before it is ready ends
 * the group at once. Each copy logs to copy_N.log in the request's folder and, once it ends, writes
 * its exit status to copy_N.exit, for play to watch it start.
 */
export async function playCopies(
  request: PlayRequest,
  signal: AbortSignal,
  env = process.env,
): Promise<void> {
  const { root, dir, copies, port, args } = request
  const profile = config(workspace(root))
  const network = present(profile.scenarios, 'the scenarios config')
  mkdirSync(dir, { recursive: true })
  const controller = new AbortController()
  signal.addEventListener('abort', () => {
    controller.abort()
  })
  const command = [
    env['GODOT'] ?? profile.engine.executable,
    '--path',
    root,
    '--',
    ...network.commonArgs,
    network.portFlag,
    port,
    ...args,
  ]
  const options = {
    cwd: root,
    env: { ...env, ...profile.engine.environment, GODOT_MCP_RUNTIME: '0' },
    signal: controller.signal,
    timeoutMs: 2147483647,
  }
  const host = { ended: false }
  const copy = (i: number, ended = () => {}) =>
    playCopy(
      command,
      { ...options, log: join(dir, `copy_${i}.log`) },
      { marker: join(dir, `copy_${i}.exit`), ended },
    )
  const tasks = [
    copy(1, () => {
      host.ended = true
    }),
  ]
  try {
    await waitForLog(join(dir, 'copy_1.log'), new RegExp(network.hostReadyPattern, 'u'), {
      signal: controller.signal,
      timeoutMs: 60000,
      ended: () => host.ended,
    })
    for (let i = 2; i <= copies; i++) tasks.push(copy(i))
    await Promise.all(tasks)
  } finally {
    controller.abort()
    await Promise.allSettled(tasks)
  }
}

if (import.meta.main) {
  const [root, dir, copies, port, ...args] = process.argv.slice(2) as [
    string,
    string,
    string,
    string,
    ...string[],
  ]
  const controller = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      controller.abort()
    })
  await playCopies({ root, dir, copies: Number(copies), port, args }, controller.signal)
}
