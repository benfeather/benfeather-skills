import { mkdirSync, writeFileSync } from 'node:fs'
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

/**
 * Plays copies of the game sharing a local network until they all end or the signal aborts; the
 * first hosts, and the others start once it does. Each copy logs to copy_N.log in the request's
 * folder and, once it ends, writes its exit status to copy_N.exit, for play to watch it start.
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
  const tasks: Promise<unknown>[] = []
  let hostEnded = false
  /** Marks copy i's end with how it ended, for play's watch and the host's ready wait. */
  const ended = (i: number, outcome: string) => {
    writeFileSync(join(dir, `copy_${i}.exit`), outcome)
    if (i === 1) hostEnded = true
  }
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
        ).then(
          ({ exitCode }) => {
            ended(i, String(exitCode))
          },
          (error: unknown) => {
            ended(i, 'stopped')
            throw error
          },
        ),
      )
      if (i === 1)
        // A host that ends before it is ready ends the group at once, starting no other copy.
        await waitForLog(join(dir, 'copy_1.log'), new RegExp(network.hostReadyPattern, 'u'), {
          signal: controller.signal,
          timeoutMs: 60000,
          ended: () => hostEnded,
        })
    }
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
