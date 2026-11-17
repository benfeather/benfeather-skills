import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { config } from '../core/config.ts'
import { workspace } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { run, waitForLog } from '../core/process.ts'

/** How play starts several copies: the checkout, how many, the port they meet on, game options. */
export interface PlayRequest {
  readonly root: string
  readonly copies: number
  readonly port: string
  readonly args: readonly string[]
}

/**
 * Plays copies of the game sharing a local network until they all end or the signal aborts; the
 * first hosts, and the others start once it does.
 */
export async function playCopies(
  request: PlayRequest,
  signal: AbortSignal,
  env = process.env,
): Promise<void> {
  const { root, copies, port, args } = request
  const profile = config(workspace(root))
  const network = present(profile.scenarios, 'the scenarios config')
  const dir = join(root, '.tmp/godot-dev/play', String(Date.now()))
  mkdirSync(dir, { recursive: true })
  const controller = new AbortController()
  signal.addEventListener('abort', () => {
    controller.abort()
  })
  const tasks: Promise<unknown>[] = []
  try {
    for (let i = 1; i <= copies; i++) {
      tasks.push(
        run(
          [
            env['GODOT'] ?? profile.engine.executable,
            '--path',
            root,
            '--',
            ...network.commonArgs,
            network.portFlag,
            port,
            ...args,
          ],
          {
            cwd: root,
            env: { ...env, ...profile.engine.environment, GODOT_MCP_RUNTIME: '0' },
            signal: controller.signal,
            timeoutMs: 2147483647,
            log: join(dir, `copy_${i}.log`),
          },
        ),
      )
      if (i === 1)
        await waitForLog(join(dir, 'copy_1.log'), new RegExp(network.hostReadyPattern, 'u'), {
          signal: controller.signal,
          timeoutMs: 60000,
        })
    }
    await Promise.all(tasks)
  } finally {
    controller.abort()
    await Promise.allSettled(tasks)
  }
}

if (import.meta.main) {
  const [root, copies, port, ...args] = process.argv.slice(2) as [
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
  await playCopies({ root, copies: Number(copies), port, args }, controller.signal)
}
