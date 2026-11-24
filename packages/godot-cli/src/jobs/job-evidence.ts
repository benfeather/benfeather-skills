// Evidence: the artifacts of passed jobs (or a failed one cited as such) copied out of job
// retention's reach, each checked against the digest its job sealed when it finished.

import { randomUUID } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'

import {
  atomicJson,
  fileHash,
  ToolError,
  type Workspace,
  inspectJob,
  sealedHashes,
  type JobRecord,
  sourceChanges,
} from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { present } from '../core/narrow.ts'
import { loadable, sourceOf } from '../game-tests/reference-graph.ts'
import { couldLoad } from '../game-tests/runs-all.ts'
import { jobTally } from './view.ts'

/** How a pin treats a failed job: refused, unless the caller cites it as failed knowingly. */
export interface PinOptions {
  /**
   * Pin a failed job's record and artifacts like a passed one's: its failures are known and
   * accepted.
   */
  readonly acceptFailed?: boolean
}

/**
 * The operations whose run reads only what Godot loads and the toolkit's settings, so a change to
 * any other file while one ran leaves its evidence standing. Every other job, a check of docs or
 * tools or a wrapper of any command, is judged on every file.
 */
const godotRuns = new Set([
  'check bare-load',
  'play',
  'scenario run',
  'scene clips',
  'scene movie',
  'scene shot',
  'scene trace',
  'test',
  'test stress',
])

/** The toolkit's settings a Godot run reads besides the game: its profile, scenarios and env. */
function runSettings(ws: Workspace, path: string): boolean {
  if (path === 'godot-dev.json' || /^\.env(?:\.|$)/u.test(path)) return true
  let manifest: string | undefined
  try {
    manifest = config(ws).scenarios?.manifest
  } catch {
    // An unreadable profile is itself a changed setting, which godot-dev.json counts above.
  }
  return manifest !== undefined && relative(ws.root, resolve(ws.root, manifest)) === path
}

/**
 * Whether a Godot run on the sources at revision `base` could have read the path: a setting, a
 * .gdignore that hides or shows files, or a file Godot could load there or can load now.
 */
function runCouldRead(
  ws: Workspace,
  base: string,
  path: string,
  memo: Map<string, boolean>,
): boolean {
  if (runSettings(ws, path) || basename(path) === '.gdignore') return true
  const source = sourceOf(path)
  return couldLoad(ws, base, source) || loadable(ws, source, memo)
}

/** How many changed paths a refusal names before it counts the rest. */
const namedCount = 10

/**
 * The paths changed while the job ran that it could have read: for a Godot run, only those, so a
 * doc edited beside a long sweep doesn't void it. Null when its record can't name them, as a record
 * from before per-file digests can't.
 */
function changesRead(ws: Workspace, job: Readonly<JobRecord>): string[] | null {
  const changed = sourceChanges(ws, job.provenance, job.finalProvenance)
  // None named for a changed source is a change no path's content shows, as a file's mode.
  if (changed === null || changed.length === 0) return null
  if (!godotRuns.has(job.operation)) return changed
  const head = (job.provenance as { head?: unknown }).head
  const base = typeof head === 'string' ? head : 'HEAD'
  const memo = new Map<string, boolean>()
  return changed.filter((path) => runCouldRead(ws, base, path, memo))
}

/** The changed paths a refusal names, the first few and a count of the rest; none when unknown. */
function namedChanges(changed: readonly string[] | null): string {
  if (changed === null) return ''
  const more = changed.length - namedCount
  return `: ${changed.slice(0, namedCount).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`
}

/** The refusal of a job whose readable sources changed while it ran, naming them when it can. */
function sourceChangedError(ws: Workspace, job: Readonly<JobRecord>): ToolError | null {
  const changed = job.sourceChanged ? changesRead(ws, job) : []
  if (changed?.length === 0) return null
  return new ToolError(
    'EVIDENCE_SOURCE_CHANGED',
    `Sources job ${job.id} could read changed while it ran${namedChanges(changed)}; verify the final tree again.`,
    { changed },
  )
}

function validateEvidence(
  ws: Workspace,
  job: Readonly<JobRecord>,
  { acceptFailed = false }: PinOptions,
): void {
  if (job.state !== 'passed' && !(acceptFailed && job.state === 'failed'))
    throw new ToolError('EVIDENCE_FAILED', `Job ${job.id} has state ${job.state}`)
  const changed = sourceChangedError(ws, job)
  if (changed !== null) throw changed
  for (const path of job.artifacts)
    if (!existsSync(path)) throw new ToolError('EVIDENCE_MISSING', `Missing evidence: ${path}`)
}

interface PinnedArtifact {
  original: string
  preserved: string
  sha256: string
}

/** A job evidence pin left out, and why. */
export interface PinFailure {
  id: string
  code: string
  message: string
}

/** What one evidence pin kept: its manifest (null if it kept nothing), and the jobs left out. */
export interface PinReport {
  manifest: string | null
  pinned: string[]
  failed: PinFailure[]
}

function pinArtifact(
  job: Readonly<JobRecord>,
  original: string,
  preserved: string,
): PinnedArtifact {
  const expected = sealedHashes(job)[original]
  if (expected === undefined || expected === '')
    throw new ToolError(
      'EVIDENCE_UNSEALED',
      `Job ${job.id} has no completed digest for ${original}; rerun it.`,
    )
  copyFileSync(original, preserved, constants.COPYFILE_FICLONE)
  const digest = fileHash(preserved)
  if (digest !== expected) {
    rmSync(preserved, { force: true })
    throw new ToolError('EVIDENCE_CHANGED', `Artifact changed after job ${job.id}: ${original}`)
  }
  return { original, preserved, sha256: digest }
}

function pinFailure(id: string, error: unknown): PinFailure {
  return error instanceof ToolError
    ? { id, code: error.code, message: error.message }
    : { id, code: 'EVIDENCE_ERROR', message: String(error) }
}

/** One job's artifacts copied into `directory` after `pinned` others; it fails whole or not at all. */
function pinJob(
  ws: Workspace,
  id: string,
  at: Readonly<{ directory: string; pinned: number; options: PinOptions }>,
): { job: JobRecord; copied: PinnedArtifact[] } {
  const { directory, pinned, options } = at
  const copied: PinnedArtifact[] = []
  try {
    const job = inspectJob(ws, id)
    validateEvidence(ws, job, options)
    for (const original of job.artifacts) {
      const index = String(pinned + copied.length).padStart(4, '0')
      copied.push(pinArtifact(job, original, join(directory, `${index}-${basename(original)}`)))
    }
    return { job, copied }
  } catch (error) {
    for (const artifact of copied) rmSync(artifact.preserved, { force: true })
    throw error
  }
}

/**
 * Pin each job that passed on unchanged sources with its artifacts intact into one evidence folder,
 * and name each other job with why it was left out; a job is pinned whole or not at all.
 */
export function pinPassed(
  ws: Workspace,
  jobIds: readonly string[],
  options: PinOptions = {},
): PinReport {
  const directory = join(ws.state, 'evidence', randomUUID())
  mkdirSync(directory, { recursive: true })
  const jobs: JobRecord[] = []
  const artifacts: PinnedArtifact[] = []
  const failed: PinFailure[] = []
  for (const id of jobIds) {
    try {
      const { job, copied } = pinJob(ws, id, { directory, pinned: artifacts.length, options })
      jobs.push(job)
      artifacts.push(...copied)
    } catch (error) {
      failed.push(pinFailure(id, error))
    }
  }
  if (jobs.length === 0) {
    rmSync(directory, { recursive: true, force: true })
    return { manifest: null, pinned: [], failed }
  }
  const manifest = join(directory, 'manifest.json')
  atomicJson(manifest, {
    version: 1,
    jobs,
    artifacts,
    ...(failed.length > 0 ? { failed } : {}),
    createdAt: new Date().toISOString(),
  })
  return { manifest, pinned: jobs.map((job) => job.id), failed }
}

/** Pin every job or none: the first job left out fails it, with nothing kept. */
export function pinEvidence(
  ws: Workspace,
  jobIds: readonly string[],
  options: PinOptions = {},
): string {
  const report = pinPassed(ws, jobIds, options)
  const first = report.failed[0]
  if (first) {
    if (report.manifest !== null) rmSync(dirname(report.manifest), { recursive: true, force: true })
    throw new ToolError(first.code, first.message)
  }
  return present(report.manifest, 'the manifest')
}

/** The part of a failed job's result that names its failure, whatever its operation. */
const failureSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) })

/**
 * What a failed job failed on, for a reader of the evidence citing it: its tally's count and
 * failures, without the passes, else its error's code and first line.
 */
export function failedChecks(job: Readonly<JobRecord>): string {
  const verdicts = jobTally(job)
  if (verdicts !== null && verdicts !== '')
    return verdicts
      .split('; ')
      .filter((part) => !part.startsWith('ok '))
      .join('; ')
  const failure = failureSchema.safeParse(job.result)
  if (!failure.success) return 'its result names no failure'
  const { code, message } = failure.data.error
  return `${code}: ${message.split('\n')[0] ?? ''}`
}
