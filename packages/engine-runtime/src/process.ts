import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { logTail } from './log-tail.ts'
import type { ProcessPeak } from './memory-watch.ts'
import type { MemoryLimit } from './memory.ts'
import { closeFiles, openLog, readInput } from './process-files.ts'
import { captureOutput, outputEnd, type OutputTail } from './process-output.ts'
import { childEnvironment, ownProcess, stopSignal } from './process-owner.ts'
import { controlProcess, stopGroup, type ProcessControl } from './process-stop.ts'
import { ToolError } from './tool-error.ts'

/**
 * What the watchdog saw of a run: the most its processes held together and the most one of them
 * held (what a per-process limit is held to), and the GPU's use.
 */
export interface RunUsage {
  readonly peakMemoryBytes: number
  readonly peakProcessBytes: number
  /** The most each of its processes held at one measure, with its command line. */
  readonly processPeaks: readonly ProcessPeak[]
  /** Whether one of its processes was seen holding a GPU device open (Linux). */
  readonly gpuSeen: boolean
}

/** How a run ended: its command, exit code, output and log. */
export interface ProcessResult {
  readonly command: readonly string[]
  readonly exitCode: number
  /** The last `maxOutput` characters of its stdout and stderr, or of its log when it had one. */
  readonly output: string
  /**
   * Present, and true, only when `output` lost its front to `maxOutput`: what a caller parses from
   * it is then the end of the whole alone.
   */
  readonly truncated?: true
  readonly timedOut: boolean
  /** The signal that ended it, when one did: no verdict of its own, whatever its exit code. */
  readonly signal?: string
  readonly log: string | null
  /** Milliseconds it queued for an engine slot and memory before it started, when it had to. */
  readonly slotWaitMs?: number
  /** Why it ran with less than it asked of a pool: its memory claim capped to the budget. */
  readonly note?: string
  /** What the watchdog saw of it, given `usage` and a memory limit. */
  readonly usage?: RunUsage
}
/** How to run a command: where, with what environment, for how long and within what memory. */
export interface ProcessOptions {
  readonly cwd: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly log?: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly input?: string
  readonly failPattern?: RegExp
  /**
   * How many characters of its output the result keeps, from the end: 16,000 by default, the tail a
   * log needs. A caller that parses the whole of it, such as a file listing, sets this above its
   * largest, or refuses a result marked `truncated`.
   */
  readonly maxOutput?: number
  readonly timeoutSignal?: NodeJS.Signals
  /** How long a stopped group has before SIGKILL; engines need time to write a backtrace. */
  readonly killGraceMs?: number
  /** Return the result of a process stopped by the signal instead of throwing. */
  readonly resultOnAbort?: boolean
  /**
   * Runs at the timeout before the process group is signalled, given its leader's pid: a hung
   * process's stacks are taken here, while it still hangs. A failure is ignored.
   */
  readonly beforeTimeout?: (pid: number) => Promise<void>
  /**
   * When the process times out, as a time in ms since the epoch, read every 250 ms; undefined sets
   * none yet. It moves as the process works, as a test batch's does with each test it starts;
   * `timeoutMs` still bounds the whole run.
   */
  readonly deadline?: () => number | undefined
  /** What the run's group and descendants may hold resident (memoryLimit), else MEMORY_LIMIT. */
  readonly memory?: MemoryLimit
  /** Where the watchdog reads the machine's available memory against `memory`'s floor. */
  readonly available?: (() => number) | undefined
  /** Record the run's peak memory and whether it drew on the GPU, in the result's `usage`. */
  readonly usage?: boolean
  /** Given the process's pid once it is spawned: a launch whose grants pass to its process. */
  readonly started?: (pid: number) => void
}

function start(
  program: string,
  command: readonly string[],
  options: Readonly<Pick<ProcessOptions, 'cwd' | 'env'>>,
  stdio: readonly [number | undefined, number | undefined],
): ChildProcess {
  const [input, log] = stdio
  return spawn(program, command.slice(1), {
    cwd: options.cwd,
    env: options.env,
    detached: process.platform !== 'win32',
    stdio: [input ?? 'ignore', log ?? 'pipe', log ?? 'pipe'],
  })
}

/**
 * How the child ended: its exit code (1 when a signal ended it) and that signal, if one did.
 * @param child - The child.
 * @param program - Its program, for the error should it not start.
 * @returns Its exit code and signal.
 */
function ending(
  child: ChildProcess,
  program: string,
): Promise<Pick<ProcessResult, 'exitCode' | 'signal'>> {
  return new Promise((resolve, reject) => {
    child.once('error', (error) => {
      reject(new ToolError('PROCESS_START_FAILED', `Cannot start ${program}`, String(error)))
    })
    child.once('exit', (code, signal) => {
      resolve({ exitCode: code ?? 1, ...(signal === null ? {} : { signal }) })
    })
  })
}

/** A run whose process has ended, with what watched it. */
interface EndedRun {
  readonly command: readonly string[]
  readonly options: ProcessOptions
  readonly signal: AbortSignal | undefined
  readonly control: ProcessControl
}

/**
 * The result of a run whose process has ended with `output`, or the error that stopped it: over its
 * memory limit, or aborted when the caller wants no result then.
 * @param run - The ended run.
 * @param run.command - Its command.
 * @param run.options - Its options.
 * @param run.signal - What could cancel it.
 * @param run.control - Its control.
 * @param ended - Its exit code and signal.
 * @param output - Its output's tail.
 * @param output.text - The tail's text.
 * @param output.truncated - Whether the tail lost its start.
 * @returns The result.
 */
function settle(
  { command, options, signal, control }: EndedRun,
  ended: Pick<ProcessResult, 'exitCode' | 'signal'>,
  { text, truncated }: OutputTail,
): ProcessResult {
  const overMemory = control.memoryError(ended.exitCode)
  if (overMemory) throw overMemory
  if (options.resultOnAbort !== true) signal?.throwIfAborted()
  const usage = control.usage()
  return {
    command,
    ...ended,
    output: text,
    ...(truncated ? { truncated } : {}),
    timedOut: control.timedOut(),
    log: options.log ?? null,
    ...(usage ? { usage } : {}),
  }
}

/**
 * Runs `command` in its own process group, its output captured and logged, stopped at its timeout,
 * its signal or its memory limit; recorded in its job when it runs in one.
 * @param command - The command.
 * @param options - How it runs.
 * @returns The result.
 */
export async function run(
  command: readonly string[],
  options: ProcessOptions,
): Promise<ProcessResult> {
  const program = command[0]
  if (program === undefined || program === '')
    throw new ToolError('INVALID_ARGUMENT', 'A command is required.')
  const signal = stopSignal(options)
  signal?.throwIfAborted()
  const log = options.log ?? ''
  const fd = openLog(log)
  const input = options.input === undefined ? undefined : readInput(options.input)
  const env = childEnvironment(options.env)
  const child = start(program, command, { cwd: options.cwd, env }, [input?.inputFd, fd])
  if (child.pid !== undefined) options.started?.(child.pid)
  const releaseOwnership = ownProcess(child, command, env)
  const limit = options.maxOutput ?? 16000
  const captured = captureOutput(child, limit)
  const drain = outputEnd(child)
  const control = controlProcess(child, options, signal)
  try {
    const ended = await ending(child, program)
    // The group may contain descendants even after its leader exits.
    stopGroup(child)
    await drain()
    const output = fd === undefined ? captured() : logTail(log, limit)
    return settle({ command, options, signal, control }, ended, output)
  } finally {
    control.dispose()
    stopGroup(child, 'SIGKILL')
    releaseOwnership()
    closeFiles(fd, input)
  }
}

/**
 * `text` less its ANSI colour escapes, which engines write.
 * @param text - The text.
 * @returns It, less its escapes.
 */
// oxlint-disable-next-line no-control-regex -- the escape is the character being stripped
const strip = (text: string): string => text.replaceAll(/\u001B\[[0-9;]*m/gu, '')

/**
 * The whole of a process's output: its log when it had one, which `output` only tails.
 * @param result - The process's result.
 * @returns The output.
 */
export function fullOutput(result: Readonly<ProcessResult>): string {
  try {
    if (result.log !== null && result.log !== '') return strip(readFileSync(result.log, 'utf8'))
  } catch {
    /* The log was removed with its job project. */
  }
  return strip(result.output)
}

const SHOWN_ARGUMENTS = 8

/**
 * A command's first and last arguments: the program and wrappers, then what it ran on.
 * @param command - The command.
 * @returns The shortened command.
 */
export function shortCommand(command: readonly string[]): string[] {
  if (command.length <= SHOWN_ARGUMENTS + 1) return [...command]
  const half = SHOWN_ARGUMENTS / 2
  const rest = command.length - SHOWN_ARGUMENTS
  return [...command.slice(0, half), `… ${rest} more arguments`, ...command.slice(-half)]
}

/**
 * The result of a run that exited 0 in time, else PROCESS_FAILED or PROCESS_TIMEOUT with it.
 * @param result - The process's result.
 * @returns The result, if it succeeded.
 */
export function requireSuccess(result: Readonly<ProcessResult>): ProcessResult {
  // The command is cut short: a formatter given every file in the checkout passes thousands.
  if (result.exitCode !== 0 || result.timedOut)
    throw new ToolError(
      result.timedOut ? 'PROCESS_TIMEOUT' : 'PROCESS_FAILED',
      `${result.command[0]} ${result.timedOut ? 'timed out' : `exited ${result.exitCode}`}`,
      { ...result, command: shortCommand(result.command) },
    )
  return result
}

/**
 * Reads a log as it grows: each call returns its text and the lines from `after` on, or from the
 * start once the log is rewritten or shorter than that.
 * @param path - The log.
 * @param from - The offset to read from.
 * @returns Reads the lines written since the last read.
 */
function logReader(path: string, from: number): () => { text: string; lines: string[] } {
  let after = from
  let previous = ''
  return () => {
    let text = ''
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      /* The process has not created its log yet. */
    }
    const lines = text.split('\n')
    if (lines.length - 1 < after || (previous !== '' && !text.startsWith(previous))) after = 0
    previous = text
    return { text, lines: lines.slice(after) }
  }
}

/**
 * Waits for a line of the log at `path` to match `pattern`, and returns that line; fails with
 * PROCESS_ENDED once `ended` says its writer has ended, or WAIT_TIMEOUT at the deadline.
 * @param path - The log.
 * @param pattern - What the line must match.
 * @param options - What ends the wait, its timeout, the offset to read from and whether the writer has ended.
 * @returns The matching line.
 */
export async function waitForLog(
  path: string,
  pattern: RegExp,
  options: Readonly<{
    signal?: AbortSignal
    timeoutMs?: number
    after?: number
    ended?: () => boolean
  }> = {},
): Promise<string> {
  const deadline = Date.now() + (options.timeoutMs ?? 300000)
  const read = logReader(path, options.after ?? 0)
  for (;;) {
    options.signal?.throwIfAborted()
    // Asked before the read, so a line written just before the process ended still matches.
    const ended = options.ended?.() === true
    const { text, lines } = read()
    const match = lines.find((line) => pattern.test(line))
    if (match !== undefined) return match
    if (ended)
      throw new ToolError(
        'PROCESS_ENDED',
        `Process ended before ${pattern} appeared in ${path}`,
        text.slice(-2000),
      )
    if (Date.now() >= deadline)
      throw new ToolError(
        'WAIT_TIMEOUT',
        `No line matched ${pattern} in ${path}`,
        text.slice(-2000),
        { retryable: true },
      )
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(100)
  }
}
