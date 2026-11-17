// Evidence: the artifacts of passed jobs copied out of job retention's reach, each checked against
// the digest its job sealed when it finished.

import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  rmSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { atomicJson, ToolError, type Workspace } from './context.ts'
import { inspectJob, sealedHashes, type JobRecord } from './job-store.ts'
import { present } from './narrow.ts'

/** A file's SHA-256, read a megabyte at a time. */
export function fileHash(path: string): string {
  const hash = createHash('sha256')
  const fd = openSync(path, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    for (;;) {
      const count = readSync(fd, buffer)
      if (count === 0) break
      hash.update(buffer.subarray(0, count))
    }
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

function validateEvidence(job: Readonly<JobRecord>): void {
  if (job.state !== 'passed')
    throw new ToolError('EVIDENCE_FAILED', `Job ${job.id} has state ${job.state}`)
  if (job.sourceChanged)
    throw new ToolError(
      'EVIDENCE_SOURCE_CHANGED',
      `Sources changed while job ${job.id} ran; verify the final tree again.`,
    )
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
  directory: string,
  pinned: number,
): { job: JobRecord; copied: PinnedArtifact[] } {
  const copied: PinnedArtifact[] = []
  try {
    const job = inspectJob(ws, id)
    validateEvidence(job)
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
export function pinPassed(ws: Workspace, jobIds: readonly string[]): PinReport {
  const directory = join(ws.state, 'evidence', randomUUID())
  mkdirSync(directory, { recursive: true })
  const jobs: JobRecord[] = []
  const artifacts: PinnedArtifact[] = []
  const failed: PinFailure[] = []
  for (const id of jobIds) {
    try {
      const { job, copied } = pinJob(ws, id, directory, artifacts.length)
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
export function pinEvidence(ws: Workspace, jobIds: readonly string[]): string {
  const report = pinPassed(ws, jobIds)
  const first = report.failed[0]
  if (first) {
    if (report.manifest !== null) rmSync(dirname(report.manifest), { recursive: true, force: true })
    throw new ToolError(first.code, first.message)
  }
  return present(report.manifest, 'the manifest')
}
