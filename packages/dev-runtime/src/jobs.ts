// Jobs as they run: a job's record kept as it goes, its cancellation, and the jobs this process
// runs, which a launch inside one (by GODOT_DEV_JOB_DIR) finds to mark it waiting or stop with it.

import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { fileHash } from './file-hash.ts'
import { publishJobLink } from './job-link.ts'
import {
  cancelRequest,
  inspectJob,
  jobChildren,
  jobDirectory,
  listJobs,
  observable,
  signalChildren,
  unsettled,
  type JobRecord,
} from './job-store.ts'
import { wrapperEnded } from './job-wrapper.ts'
import { atomicJson } from './json-file.ts'
import { pidNamespace } from './pid-namespace.ts'
import { alive, processIdentity } from './process-identity.ts'
import { ToolError } from './tool-error.ts'
import { provenance, type Workspace } from './workspace.ts'

/**
 * The variable that tells a job's processes, and the launches inside them, which job they run for:
 * its folder. The name predates blender-dev, which shares it.
 */
export const jobVariable = 'GODOT_DEV_JOB_DIR'

/** How a job starts: queued for its tool's lease, and the tool's pruning of older jobs. */
export interface JobOptions {
  /** Queued: it waits (for godot-dev's checkout lease) until `begin()`. */
  readonly queued?: boolean
  /** Removes older jobs past the tool's retention, given the jobs there were before this one. */
  readonly prune?: (previous: readonly Readonly<JobRecord>[]) => void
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
/** The cancellation signal of the job that owns `directory`, when it runs in this process. */
export function jobSignal(directory: string | undefined): AbortSignal | undefined {
  return runningJob(directory)?.signal
}

/** The job that owns `directory`, when it runs in this process. */
export function runningJob(directory: string | undefined): Job | undefined {
  return directory !== undefined && directory !== '' ? running.get(directory) : undefined
}

/** A running job: its folder and record, kept as it goes, and its cancellation. */
export class Job {
  readonly directory: string
  readonly record: JobRecord
  private readonly controller = new AbortController()
  private readonly poll: ReturnType<typeof setInterval>
  /** Whether the job this one was started inside (GODOT_DEV_JOB_DIR) has ended; never without one. */
  private readonly wrapperEnded: () => boolean
  /** A queued job waits for the checkout lease, cancellable by its ID, until `begin()`. */
  readonly ws: Workspace
  constructor(ws: Workspace, operation: string, input: unknown, options: JobOptions = {}) {
    const queued = options.queued ?? false
    this.ws = ws
    // Interrupted jobs' copies are reaped before this one starts any of its own.
    const previous = listJobs(ws)
    const id = `${new Date().toISOString().replaceAll(/[:.]/gu, '-')}-${randomUUID().slice(0, 8)}`
    this.directory = join(ws.state, 'jobs', id)
    this.record = {
      version: 1,
      id,
      operation,
      input,
      workspace: ws.root,
      state: queued ? 'queued' : 'running',
      pid: process.pid,
      identity: processIdentity(process.pid),
      namespace: pidNamespace(),
      dedicated,
      startedAt: new Date().toISOString(),
      ...(queued ? { queuedAt: new Date().toISOString() } : {}),
      finishedAt: null,
      provenance: provenance(ws),
      finalProvenance: null,
      sourceChanged: false,
      artifacts: [],
      artifactHashes: {},
      result: null,
    }
    this.save()
    options.prune?.(previous)
    running.set(this.directory, this)
    // A run started inside another job (network run -- render run) ends with it: a cancelled or
    // timed-out wrapper's inner run must not start once its wait for the GPU or a slot ends.
    const wrapper = process.env[jobVariable]
    this.wrapperEnded =
      wrapper !== undefined && wrapper !== '' && wrapper !== this.directory
        ? wrapperEnded(wrapper)
        : () => false
    // `job cancel` from another process asks through a file: a host must never be signalled.
    this.poll = setInterval(() => {
      this.refresh()
    }, 200)
    this.poll.unref()
  }
  /** Cancels the job now if a cancel request, or its wrapper's end, waits to be seen. */
  refresh(): void {
    if (existsSync(cancelRequest(this.directory)) || this.wrapperEnded()) this.cancel()
  }
  /** The job holds the checkout lease: it runs from now, on the sources as they are now. */
  begin(): void {
    if (this.record.state !== 'queued') return
    this.record.state = 'running'
    this.record.startedAt = new Date().toISOString()
    this.record.provenance = provenance(this.ws)
    this.save()
  }
  /**
   * The job changed the sources itself (merge's pull): it is judged on them from now, so only a
   * change made behind its back marks it sourceChanged.
   */
  adoptSources(): void {
    this.record.provenance = provenance(this.ws)
    this.save()
  }
  /** Aborted when the job is cancelled; every `run()` the job starts stops with it. */
  get signal(): AbortSignal {
    return this.controller.signal
  }
  cancel(): void {
    if (!this.signal.aborted)
      this.controller.abort(new ToolError('CANCELLED', `Job ${this.record.id} was cancelled.`))
  }
  private queued = { slots: 0, gpu: 0 }
  /**
   * Marks the job as waiting for `slots` more engine slots, or for the GPU lease, beside whatever
   * its other launches wait for, until the returned function is called.
   */
  waitFor(slots: number, gpu = false): () => void {
    const add = (sign: 1 | -1) => {
      this.queued = gpu
        ? { ...this.queued, gpu: this.queued.gpu + sign }
        : { ...this.queued, slots: this.queued.slots + sign * slots }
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
  private markWaiting(since: string): void {
    const { slots, gpu } = this.queued
    if (slots > 0 || gpu > 0)
      this.record.waiting = { slots, since, ...(gpu > 0 ? { gpu: true } : {}) }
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
    atomicJson(join(this.directory, 'job.json'), this.record)
    publishJobLink(this.record.id, this.record.artifacts)
  }
  finish(state: JobRecord['state'], result: unknown): void {
    clearInterval(this.poll)
    running.delete(this.directory)
    // Sources that can't be read at the end (a file gone mid-hash) still let the job record its end;
    // its provenance then differs, so evidence pin refuses the run.
    try {
      this.record.finalProvenance = provenance(this.ws)
    } catch (error) {
      this.record.finalProvenance = {
        error: error instanceof Error ? error.message : String(error),
      }
    }
    this.record.sourceChanged =
      JSON.stringify(this.record.provenance) !== JSON.stringify(this.record.finalProvenance)
    this.record.artifactHashes = Object.fromEntries(
      this.record.artifacts
        .filter((path) => existsSync(path) && statSync(path).isFile())
        .map((path) => [path, fileHash(path)]),
    )
    // A cancel request reaches the job, not the caller's signal: its failure is the cancellation.
    this.record.state = this.signal.aborted && state === 'failed' ? 'cancelled' : state
    this.record.result = result
    this.record.finishedAt = new Date().toISOString()
    this.save()
  }
}

/**
 * What a cancel could not confirm: the job's owner, or process groups it still records, run in a pid
 * namespace the cancelling process can't see (a sandbox, or a run escalated out of one).
 */
export interface UnverifiedCancel {
  readonly reason: string
  /** Whether the job's owner is among them, unsettled. */
  readonly owner: boolean
  /** The pids of the unseen process groups the job still records as active. */
  readonly children: readonly number[]
}

/** A cancelled job's record, and what the cancel could not confirm, when it could not. */
export type CancelledJob = JobRecord & { readonly unverified?: UnverifiedCancel }

/** What a cancel of `job` could not confirm, if anything. */
function unverified(ws: Workspace, job: Readonly<JobRecord>): UnverifiedCancel | undefined {
  const owner = unsettled(job) && !observable(job)
  const children = jobChildren(ws, job.id)
    .filter((child) => child.active && !observable(child))
    .map((child) => child.pid)
  if (!owner && children.length === 0) return undefined
  return {
    reason: `job ${job.id} runs processes in another pid namespace (a sandbox, or a run escalated out of one) that this one can't see, so they were neither confirmed stopped nor signalled; its records are kept. Run job cancel again from the context that started it`,
    owner,
    children,
  }
}

/**
 * Cancels a running job. A dedicated job worker gets SIGTERM; any other owner (the CLI, the MCP
 * server) gets a cancel request it polls, so the host itself is never signalled. When the owner has
 * not settled the job within `waitMs`, its process groups get SIGTERM directly. A job whose owner
 * or groups this process can't observe is left as it is, saying so (unverified), for a retry.
 */
export async function cancelJob(ws: Workspace, id: string, waitMs = 10_000): Promise<CancelledJob> {
  const job = inspectJob(ws, id)
  if (!unsettled(job)) return withGaps(ws, job)
  const directory = jobDirectory(ws, id)
  const local = running.get(directory)
  if (local === undefined) {
    atomicJson(cancelRequest(directory), {
      requestedAt: new Date().toISOString(),
      pid: process.pid,
    })
    if (job.dedicated === true && observable(job) && alive(job.pid, job.identity))
      process.kill(job.pid, 'SIGTERM')
  } else local.cancel()
  const deadline = Date.now() + waitMs
  let current = inspectJob(ws, id)
  while (unsettled(current) && Date.now() < deadline) {
    await Bun.sleep(100)
    current = inspectJob(ws, id)
  }
  if (unsettled(current)) signalChildren(ws, id, 'SIGTERM')
  return withGaps(ws, current)
}

function withGaps(ws: Workspace, job: JobRecord): CancelledJob {
  const gaps = unverified(ws, job)
  return gaps === undefined ? job : { ...job, unverified: gaps }
}
