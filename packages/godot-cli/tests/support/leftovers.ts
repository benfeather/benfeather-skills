// The suite's global setup: a folder of the run's own, and a failed run when a process it started
// outlives its tests. Each process a test starts names that folder, in the environment it inherits
// or on its command line, so another run's processes, from this worktree or any other, never count.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'

import { processTable } from '../../src/core/process-table.ts'

/** Names this run's own folder, to its tests and to every process they start. */
export const runFolderVariable = 'GODOT_CLI_TESTS_FOLDER'
/** Names the test file a process was started by. */
export const testFileVariable = 'GODOT_CLI_TESTS_FILE'

/** How long a process on its way out has: a lease's keeper ends within 5 s of what it watches. */
const goneWithinMs = 7000

/** How much of a command line the failure shows. */
const shownCharacters = 200

/** A process of a run, still alive. */
export interface Leftover {
  readonly pid: number
  readonly parent: number
  /** Its command line, and the test file that started it where its environment says. */
  readonly line: string
}

/**
 * Each of this user's processes with the environment it was started with, its variables apart by
 * spaces. macOS's ps, which alone reads one there, gives it after the command line.
 * @returns Each process's text, by pid.
 */
function environments(): Map<number, string> {
  if (process.platform !== 'linux') {
    const listing = execFileSync('/bin/ps', ['-Aww', '-E', '-o', 'pid=,command='], {
      encoding: 'utf8',
      maxBuffer: 2 ** 28,
    })
    return new Map(
      listing.split('\n').map((line) => [Number(line.trimStart().split(' ', 1)[0]), line]),
    )
  }
  return new Map(
    readdirSync('/proc')
      .filter((entry) => /^\d+$/u.test(entry))
      .map((pid) => {
        try {
          return [Number(pid), readFileSync(`/proc/${pid}/environ`, 'utf8').replaceAll('\0', ' ')]
        } catch {
          // Another user's, or it ended.
          return [Number(pid), '']
        }
      }),
  )
}

/**
 * The live processes of the run whose folder is `folder`.
 * @param folder - The run's folder.
 * @returns The processes.
 */
export function processesOf(folder: string): Leftover[] {
  const started = environments()
  return (processTable() ?? []).flatMap(({ pid, command, parent }) => {
    const environment = started.get(pid) ?? ''
    const whole = command.join(' ')
    if (!`${whole} ${environment}`.includes(folder)) return []
    const line = whole.replaceAll(/\s+/gu, ' ').slice(0, shownCharacters)
    const file = new RegExp(`${testFileVariable}=(\\S+)`, 'u').exec(environment)?.[1]
    try {
      return [{ pid, parent: parent(), line: file === undefined ? line : `${line} (${file})` }]
    } catch {
      // It ended after the table was read.
      return []
    }
  })
}

/**
 * The run's processes that no test stopped; Vitest's own workers are this process's children.
 * @param folder - The run's folder.
 * @returns The processes, once none is left or those on their way out have had time to go.
 */
async function leftovers(folder: string): Promise<Leftover[]> {
  const deadline = performance.now() + goneWithinMs
  for (;;) {
    const left = processesOf(folder).filter(({ parent }) => parent !== process.pid)
    if (left.length === 0 || performance.now() >= deadline) return left
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(50)
  }
}

/**
 * Makes the run's folder, and names it to the workers Vitest starts from here on.
 * @returns The run's teardown.
 */
export function setup(): () => Promise<void> {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'godot-cli-'))
  ownEnv()[runFolderVariable] = folder
  return async () => {
    const left = await leftovers(folder)
    // Reported below; stopped here, since one may hold the runner's own output open.
    for (const { pid } of left)
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* Already gone. */
      }
    rmSync(folder, { recursive: true, force: true })
    if (left.length > 0)
      throw new Error(
        `The suite left ${left.length} processes running; each test stops what it starts, children included:\n${left.map(({ pid, line }) => `  ${pid} ${line}`).join('\n')}`,
      )
  }
}
