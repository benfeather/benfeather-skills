import type { ChildProcess } from 'node:child_process'

import { followLog } from './log-follow.ts'
import { watchMemory, type MemoryWatch, type ProcessMemory } from './memory-watch.ts'
import { scopeVerdict } from './memory.ts'
import type { ProcessOptions, RunUsage } from './process.ts'
import { detailsObject, ToolError } from './tool-error.ts'

type Stop = (kind?: NodeJS.Signals) => void

/**
 * Sends `signal` to the child's process group (the child alone on Windows); quiet once it is gone.
 * @param child - The group's leader.
 * @param signal - The signal.
 */
export function stopGroup(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  // No pid (a start that failed) names no group, and 0 would name this process's own.
  const pid = child.pid ?? 0
  if (pid === 0) return
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, signal)
  } catch {
    /* Already gone. */
  }
}

/**
 * Signals each of `processes`, which may lead groups of their own, as a scenario's copies do.
 * @param processes - The processes.
 * @param signal - The signal.
 */
function signalEach(processes: readonly ProcessMemory[], signal: NodeJS.Signals): void {
  for (const { pid } of processes)
    try {
      process.kill(pid, signal)
    } catch {
      /* Already gone. */
    }
}

/**
 * Watches the child's memory when the run has a limit: past it, the watchdog has killed its biggest
 * process, and the rest of its group and descendants are stopped as at a timeout.
 * @param child - The run's leader.
 * @param options - The run's options, which may set its memory limit.
 * @param stop - Stops the run.
 * @returns The watch, or undefined with no limit.
 */
function monitorMemory(
  child: ChildProcess,
  options: ProcessOptions,
  stop: Stop,
): MemoryWatch | undefined {
  if (!options.memory || child.pid === undefined || child.pid === 0) return undefined
  return watchMemory(
    child.pid,
    options.memory,
    (processes) => {
      stop()
      signalEach(processes, 'SIGTERM')
      setTimeout(() => {
        signalEach(processes, 'SIGKILL')
      }, options.killGraceMs ?? 1500).unref()
    },
    { lookForGpu: options.usage === true, available: options.available },
  )
}

/**
 * The MEMORY_LIMIT error of a run that exited `code` past its limit, stopped by the watchdog or by
 * the kernel at its systemd scope's MemoryMax; or the watchdog's LOW_MEMORY of a run past its claim
 * under the machine's floor.
 * @param child - The run's leader.
 * @param options - The run's options, which may set its memory limit.
 * @param watch - The run's memory watch, if any.
 * @param code - The run's exit code.
 * @returns MEMORY_LIMIT or LOW_MEMORY, or undefined.
 */
function overMemory(
  child: ChildProcess,
  options: ProcessOptions,
  watch: MemoryWatch | undefined,
  code: number,
): ToolError | undefined {
  const scoped = watch !== undefined && options.memory !== undefined && code !== 0
  const error =
    watch?.error() ?? (scoped ? scopeVerdict(child.spawnargs, options.memory) : undefined)
  if (!error) return undefined
  const details = { ...detailsObject(error.details), log: options.log ?? null }
  return new ToolError(error.code, error.message, details, { retryable: error.retryable })
}

function monitorFailure(options: ProcessOptions, stop: Stop): Timer | undefined {
  const { failPattern, log } = options
  return failPattern && log !== undefined && log !== ''
    ? setInterval(
        (next: () => string) => {
          if (failPattern.test(next())) stop()
        },
        150,
        followLog(log),
      )
    : undefined
}

function onTimeout(child: ChildProcess, options: ProcessOptions, stop: Stop): void {
  const before =
    options.beforeTimeout && child.pid !== undefined && child.pid !== 0
      ? options.beforeTimeout(child.pid)
      : undefined
  if (!before) {
    stop(options.timeoutSignal)
    return
  }
  // A process that exited meanwhile has had its group reaped; its pid may be another's now.
  const running = () => child.exitCode === null && child.signalCode === null
  void (async () => {
    try {
      await before
    } catch {
      /* Its stacks are a bonus; the timeout stops the group regardless. */
    }
    if (running()) stop(options.timeoutSignal)
  })()
}

/** A started run's controls: its timeout, its watchdog's findings and their disposal. */
export interface ProcessControl {
  readonly timedOut: () => boolean
  /** What the watchdog saw of the run, when it watched one (a memory limit) and was asked to. */
  readonly usage: () => RunUsage | undefined
  /** The MEMORY_LIMIT or LOW_MEMORY error of a run the watchdog or kernel stopped (overMemory). */
  readonly memoryError: (code: number) => ToolError | undefined
  readonly dispose: () => void
}

/**
 * Stops a running child's group when `signal` aborts, its log matches the fail pattern, its time
 * runs out or its processes outgrow their memory limit, then kills what is left after the grace.
 * Dispose of it once the child has exited.
 * @param child - The run's leader.
 * @param options - The run's options.
 * @param signal - What cancels the run, if anything.
 * @returns The run's control.
 */
export function controlProcess(
  child: ChildProcess,
  options: ProcessOptions,
  signal: AbortSignal | undefined,
): ProcessControl {
  let timedOut = false
  let killTimer: Timer | undefined
  const stop: Stop = (kind = 'SIGTERM') => {
    stopGroup(child, kind)
    killTimer ??= setTimeout(() => {
      stopGroup(child, 'SIGKILL')
    }, options.killGraceMs ?? 1500)
  }
  const onAbort = () => {
    stop()
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  const timeOut = () => {
    if (timedOut) return
    timedOut = true
    onTimeout(child, options, stop)
  }
  const timer = setTimeout(timeOut, options.timeoutMs ?? 120000)
  const { deadline } = options
  const watch = deadline
    ? setInterval(() => {
        if (Date.now() > (deadline() ?? Infinity)) timeOut()
      }, 250)
    : undefined
  const monitor = monitorFailure(options, stop)
  const memory = monitorMemory(child, options, stop)
  return {
    timedOut: () => timedOut,
    usage: () =>
      memory && options.usage === true
        ? {
            peakMemoryBytes: memory.peakBytes(),
            peakProcessBytes: memory.peakProcessBytes(),
            processPeaks: memory.processPeaks(),
            gpuSeen: memory.gpuSeen(),
          }
        : undefined,
    memoryError: (code) => overMemory(child, options, memory, code),
    dispose: () => {
      clearTimeout(timer)
      if (watch) clearInterval(watch)
      if (monitor) clearInterval(monitor)
      memory?.stop()
      if (killTimer) clearTimeout(killTimer)
      signal?.removeEventListener('abort', onAbort)
    },
  }
}
