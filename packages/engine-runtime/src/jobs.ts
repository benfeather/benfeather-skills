// Jobs as they run: a job's record kept as it goes, its cancellation, and the jobs this process
// runs, which a launch inside one (by ENGINE_RUNTIME_JOB_DIR) finds to mark it waiting or stop with it.

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { readCancelRequest, ShutdownError } from './job-cancellation.ts'
import { jobPoll } from './job-poll.ts'
import { listJobs, saveJob, type FloorWaiting, type JobRecord } from './job-store.ts'
import { ownEnv } from './own-env.ts'
import type { PoolKind } from './pool-kind.ts'
import { processRecord } from './process-record.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/**
 * The variable that tells a job's processes, and the launches inside them, which job they run for:
 * its folder.
 */
export const jobVariable = 'ENGINE_RUNTIME_JOB_DIR'

/**
 * How a job starts: queued for its tool's lease, the tool's pruning of older jobs, and the tool's
 * hooks into its record, which engine-runtime writes but never reads.
 */
export interface JobOptions {
  /** Queued: it waits (for its tool's lease) until `begin()`. */
  readonly queued?: boolean
  /** Removes older jobs past the tool's retention, given the jobs there were before this one. */
  readonly prune?: (previous: readonly Readonly<JobRecord>[]) => void
  /**
   * The provenance of the job's sources, read as it begins running and as it ends; the record is
   * sourceChanged when the two differ. Without it the job records none.
   */
  readonly provenance?: () => unknown
  /** The tool's own fields, added to the record as the job finishes, before it is saved. */
  readonly seal?: (record: Readonly<JobRecord>) => Readonly<Record<string, unknown>>
}

let dedicated = false
/**
 * Marks this process as a job's dedicated supervisor, which `job cancel` may SIGTERM. Only the
 * detached job worker calls it; its SIGTERM handler cancels the job it runs.
 */
export function dedicateToJob(): void {
  dedicated = true
}

const running = new Map<string, Job>()
/**
 * The cancellation signal of the job that owns `directory`, when it runs in this process.
 * @param directory - The job's folder, if any.
 * @returns Its signal, or undefined.
 */
export function jobSignal(directory: string | undefined): AbortSignal | undefined {
  return runningJob(directory)?.signal
}

/**
 * The job that owns `directory`, when it runs in this process.
 * @param directory - The job's folder, if any.
 * @returns The job, or undefined.
 */
export function runningJob(directory: string | undefined): Job | undefined {
  return directory !== undefined && directory !== '' ? running.get(directory) : undefined
}

/** A running job: its folder and record, kept as it goes, and its cancellation. */
export class Job {
  private storeDirectory: string
  /**
   * The folder holding the running job and its logs.
   * @returns The folder.
   */
  get directory(): string {
    return this.storeDirectory
  }
  readonly record: JobRecord
  private readonly controller = new AbortController()
  private readonly poll: ReturnType<typeof setInterval>
  /** Whether the job should cancel: asked to, or the job it was started inside has ended. */
  private due: ReturnType<typeof jobPoll>
  private readonly wrapper = ownEnv()[jobVariable]
  private removedProvenance: unknown
  private readonly hooks: Pick<JobOptions, 'provenance' | 'seal'>
  /** A queued job waits for its tool's lease, cancellable by its ID, until `begin()`. */
  readonly ws: Workspace
  constructor(ws: Workspace, operation: string, input: unknown, options: JobOptions = {}) {
    const queued = options.queued ?? false
    this.ws = ws
    this.hooks = options
    // Interrupted jobs' copies are reaped before this one starts any of its own.
    const previous = listJobs(ws)
    const id = `${new Date().toISOString().replaceAll(/[:.]/gu, '-')}-${randomUUID().slice(0, 8)}`
    this.storeDirectory = join(ws.state, 'jobs', id)
    this.record = {
      version: 1,
      id,
      operation,
      input,
      workspace: ws.root,
      state: queued ? 'queued' : 'running',
      ...processRecord(process.pid),
      dedicated,
      startedAt: new Date().toISOString(),
      ...(queued ? { queuedAt: new Date().toISOString() } : {}),
      finishedAt: null,
      // A queued job reads its sources as it begins; reading them here too would cost every run.
      provenance: queued ? null : (options.provenance?.() ?? null),
      finalProvenance: null,
      sourceChanged: false,
      artifacts: [],
      result: null,
    }
    this.save()
    options.prune?.(previous)
    running.set(this.directory, this)
    // A run started inside another job (network run -- render run) ends with it: a cancelled or
    // timed-out wrapper's inner run must not start once its wait for the GPU or a slot ends.
    this.due = jobPoll(this.directory, this.wrapper)
    // `job cancel` from another process asks through a file: a host must never be signalled.
    this.poll = setInterval(() => {
      this.refresh()
    }, 200)
    this.poll.unref()
  }
  /**
   * Cancels the job now if a cancel request, or its wrapper's end, waits to be seen, and keeps its
   * heartbeat.
   */
  refresh(): void {
    const cause = this.due()
    if (cause === undefined) return
    this.record.cancellation ??= { kind: cause }
    this.cancel()
  }
  /** The job holds its tool's lease: it runs from now, on the sources as they are now. */
  // fallow-ignore-next-line unused-class-member -- godot-cli's Job calls it; godot-cli joins this workspace in M3 (#42)
  begin(): void {
    if (this.record.state !== 'queued') return
    this.record.state = 'running'
    this.record.startedAt = new Date().toISOString()
    this.record.provenance = this.hooks.provenance?.() ?? null
    this.save()
  }
  /**
   * Aborted when the job is cancelled; every `run()` the job starts stops with it.
   * @returns The signal.
   */
  get signal(): AbortSignal {
    return this.controller.signal
  }
  cancel(): void {
    if (!this.signal.aborted)
      this.controller.abort(new ToolError('CANCELLED', `Job ${this.record.id} was cancelled.`))
  }
  private queued = { slots: 0, gpu: 0, memory: 0 }
  /**
   * Marks the job as waiting for `amount` more of a `kind` pool: engine slots, the GPU lease, or
   * bytes of engine memory, beside whatever its other launches wait for, until the returned
   * function is called.
   * @param amount - How much more it waits for.
   * @param kind - The pool.
   * @returns The function that ends the wait.
   */
  // fallow-ignore-next-line unused-class-member -- godot-cli's Job calls it; godot-cli joins this workspace in M3 (#42)
  waitFor(amount: number, kind: PoolKind = 'engine'): () => void {
    const add = (sign: 1 | -1) => {
      const { queued } = this
      if (kind === 'gpu') this.queued = { ...queued, gpu: queued.gpu + sign }
      else if (kind === 'memory') this.queued = { ...queued, memory: queued.memory + sign * amount }
      else this.queued = { ...queued, slots: queued.slots + sign * amount }
    }
    add(1)
    const since = this.record.waiting?.since ?? new Date().toISOString()
    this.markWaiting(since)
    let done = false
    return () => {
      if (done) return
      done = true
      add(-1)
      this.markWaiting(since)
    }
  }
  private floor: FloorWaiting | undefined
  /**
   * Marks the job as waiting for the machine's available memory to reach `floor`, until the
   * returned function is called.
   * @param floor - The floor it waits for.
   * @returns The function that ends the wait.
   */
  // fallow-ignore-next-line unused-class-member -- memory-floor.ts calls it through FloorWaiter.job, which Fallow misses once godot-cli subclasses Job
  waitForFloor(floor: Readonly<FloorWaiting>): () => void {
    this.floor = floor
    const since = this.record.waiting?.since ?? new Date().toISOString()
    this.markWaiting(since)
    return () => {
      this.floor = undefined
      this.markWaiting(since)
    }
  }
  private markWaiting(since: string): void {
    const { slots, gpu, memory } = this.queued
    const { floor } = this
    if (slots > 0 || gpu > 0 || memory > 0 || floor !== undefined)
      this.record.waiting = {
        slots,
        since,
        ...(gpu > 0 ? { gpu: true } : {}),
        ...(memory > 0 ? { memory } : {}),
        ...(floor === undefined ? {} : { floor }),
      }
    else delete this.record.waiting
    this.save()
  }
  log(name: string): string {
    const path = join(this.directory, 'logs', name.replaceAll(/[^a-zA-Z0-9_.-]/gu, '_') + '.log')
    this.artifact(path)
    return path
  }
  artifact(path: string): void {
    if (!this.record.artifacts.includes(path)) {
      this.record.artifacts = [...this.record.artifacts, path]
      this.save()
    }
  }
  save(): void {
    saveJob(this.directory, this.record)
  }
  /**
   * After removing the original checkout, continue writing in the copy of the job's folder, its
   * final provenance read before the checkout goes, and `adoption` (the tool's fields saying where
   * it came from) in the record the copy is first saved with. A failed removal leaves the job
   * writing in its original store.
   * @param directory - The copy's folder.
   * @param removeOriginal - Removes the original checkout.
   * @param adoption - The tool's fields saying where the job came from.
   */
  followCopy(
    directory: string,
    removeOriginal: () => void,
    adoption: Readonly<Record<string, unknown>> = {},
  ): void {
    const original = this.directory
    const finalProvenance = this.readFinalProvenance()
    removeOriginal()
    this.removedProvenance = finalProvenance
    running.delete(original)
    this.storeDirectory = directory
    running.set(directory, this)
    Object.assign(this.record, adoption)
    this.record.artifacts = this.record.artifacts.map((path) =>
      path === original || path.startsWith(`${original}/`)
        ? directory + path.slice(original.length)
        : path,
    )
    this.due = jobPoll(directory, this.wrapper)
    this.save()
  }
  private readFinalProvenance(): unknown {
    // Sources that can't be read at the end (a file gone mid-hash) still let the job record its end;
    // its provenance then differs, so it is sourceChanged.
    try {
      return this.hooks.provenance?.() ?? null
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }
  finish(state: JobRecord['state'], result: unknown, signal?: AbortSignal): void {
    this.refresh()
    clearInterval(this.poll)
    running.delete(this.directory)
    this.record.finalProvenance = this.removedProvenance ?? this.readFinalProvenance()
    // One that ended in its queue ran on no sources, so none changed under it.
    if (this.record.state === 'queued') this.record.provenance = this.record.finalProvenance
    this.record.sourceChanged =
      JSON.stringify(this.record.provenance) !== JSON.stringify(this.record.finalProvenance)
    // A cancel request reaches the job, not the caller's signal: its failure is the cancellation.
    this.record.state = this.signal.aborted && state === 'failed' ? 'cancelled' : state
    const reason: unknown = signal?.reason
    if (reason instanceof ShutdownError) this.record.cancellation = reason.shutdown
    if (this.record.state === 'cancelled') this.record.cancellation ??= { kind: 'unknown' }
    this.record.result = result
    this.record.finishedAt = new Date().toISOString()
    Object.assign(this.record, this.hooks.seal?.(this.record))
    const requested = readCancelRequest(this.directory)
    if (requested !== undefined) this.record.cancelRequest = requested
    this.save()
  }
}
