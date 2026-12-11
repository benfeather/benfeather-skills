// How long a checkout keeps its jobs: retention past `jobs.keep`, the jobs evidence pins, and the
// jobs a merge or worktree remove adopts from a checkout about to go.

import { cpSync, existsSync, lstatSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import {
  atomicJson,
  readJson,
  type Workspace,
  listJobs,
  unsettled,
  ownEnv,
} from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { inGB, treeBytes } from '../core/disk.ts'
import { present } from '../core/narrow.ts'
import { sealedHashes, type JobRecord } from './record.ts'

/**
 * Rewrites an adopted record's paths under its old folder to the copy's, marking it interrupted.
 * @param from - Where it starts.
 * @param old - The old one.
 * @param copy - The copy.
 */
function adoptRecord(from: Workspace, old: string, copy: string): void {
  const record = readJson<JobRecord>(join(copy, 'job.json'))
  const moved = (path: string) =>
    path === old || path.startsWith(`${old}/`) ? copy + path.slice(old.length) : path
  record.artifacts = record.artifacts.map(moved)
  record.artifactHashes = Object.fromEntries(
    Object.entries(sealedHashes(record)).map(([path, hash]) => [moved(path), hash]),
  )
  if (unsettled(record)) {
    record.state = 'interrupted'
    record.finishedAt = new Date().toISOString()
  }
  record.adoptedFrom = from.root
  atomicJson(join(copy, 'job.json'), record)
}

/**
 * Copies every job of a checkout about to be removed into `into`'s jobs folder, by id, so a job ID
 * an issue or commit cites stays inspectable; ids `into` has already are left alone. Paths under
 * the job's old folder (its logs) are pointed at the copy; artifacts elsewhere in the removed tree,
 * such as --out shots, go with it. A job still running there can't finish here: it is marked
 * interrupted, except `activeId`, whose writer follows its copy. Returns the adopted ids.
 * @param from - Where it starts.
 * @param into - Where it goes.
 * @param activeId - The active id.
 * @returns The texts.
 */
export function adoptJobs(from: Workspace, into: Workspace, activeId?: string): string[] {
  const source = join(from.state, 'jobs')
  if (!existsSync(source)) return []
  const adopted: string[] = []
  for (const id of readdirSync(source)) {
    const old = join(source, id)
    const copy = join(into.state, 'jobs', id)
    if (!existsSync(join(old, 'job.json')) || existsSync(copy)) continue
    cpSync(old, copy, { recursive: true })
    try {
      if (id !== activeId) adoptRecord(from, old, copy)
    } catch {
      /* An unreadable record is still copied whole. */
    }
    adopted.push(id)
  }
  return adopted
}

/**
 * IDs of the jobs evidence manifests preserve, which retention never removes.
 * @param ws - The checkout.
 * @returns What it gives.
 */
function pinnedJobs(ws: Workspace): Set<string> {
  const directory = join(ws.state, 'evidence')
  const ids = new Set<string>()
  if (!existsSync(directory)) return ids
  for (const name of readdirSync(directory)) {
    const manifest = join(directory, name, 'manifest.json')
    if (!existsSync(manifest)) continue
    try {
      for (const job of readJson<{ jobs: { id: string }[] }>(manifest).jobs) ids.add(job.id)
    } catch {
      /* A malformed manifest pins nothing. */
    }
  }
  return ids
}

const adopted = (job: Readonly<JobRecord>) =>
  job.adoptedFrom !== undefined && job.adoptedFrom !== ''

/**
 * Removes the finished, unpinned jobs of `operation` past the newest `jobs.keep` (by start time,
 * newest first), and the jobs adopted from removed worktrees once they are `jobs.adoptedDays` old;
 * adopted jobs don't count towards `keep`, so this checkout's own runs never push them out. Running
 * and evidence-pinned jobs always stay. `jobs.prune: false` in the project profile, or
 * GODOT_CLI_KEEP_JOBS=1, keeps every job.
 * @param ws - The checkout.
 * @param operation - The operation.
 * @param jobs - The jobs.
 * @param profile - The profile.
 * @returns The texts.
 */
export function pruneJobs(
  ws: Workspace,
  operation: string,
  jobs: readonly Readonly<JobRecord>[] = listJobs(ws),
  profile = ws,
): string[] {
  const policy = config(profile).jobs
  if (!policy.prune || ownEnv()['GODOT_CLI_KEEP_JOBS'] === '1') return []
  const pinned = pinnedJobs(ws)
  const removed: string[] = []
  const cutoff = Date.now() - policy.adoptedDays * 86_400_000
  const expired = jobs.filter((j) => adopted(j) && Date.parse(j.finishedAt ?? j.startedAt) < cutoff)
  // The job being created is the newest of its operation, so it counts towards the limit.
  const own = jobs.filter((j) => !adopted(j) && j.operation === operation)
  for (const job of [...own.slice(policy.keep - 1), ...expired]) {
    if (unsettled(job) || pinned.has(job.id)) continue
    rmSync(join(ws.state, 'jobs', job.id), { recursive: true, force: true })
    removed.push(job.id)
  }
  return removed
}

const day = 86_400_000
const time = (job: Readonly<JobRecord>) => Date.parse(job.finishedAt ?? job.startedAt)

/** What prune removed, and what the job store keeps. */
export interface StorePrune {
  readonly dryRun: boolean
  readonly jobs: {
    readonly removed: readonly {
      readonly bytes: number
      readonly id: string
      readonly operation: string
      readonly finishedAt: string
    }[]
    readonly freedGB: number
    readonly kept: number
    readonly keptGB: number
  }
  readonly evidence: {
    readonly removed: readonly { readonly bytes: number; readonly path: string }[]
    readonly freedGB: number
  }
}

/**
 * This checkout's newest job of each operation, which the size cap leaves for job inspect.
 * @param jobs - The jobs.
 * @returns This checkout's newest job of each operation, which the size cap leaves for job inspect.
 */
function newestOwn(jobs: readonly Readonly<JobRecord>[]): Set<string> {
  const newest = new Map<string, Readonly<JobRecord>>()
  for (const job of jobs)
    if (!adopted(job) && time(job) >= time(newest.get(job.operation) ?? job))
      newest.set(job.operation, job)
  return new Set([...newest.values()].map((job) => job.id))
}

/**
 * The jobs to remove, oldest first: past `keep` of an operation in this checkout, adopted ones past
 * `adoptedDays`, then the oldest until the store fits in `maxGB`. Running and evidence-pinned jobs
 * always stay; so does this checkout's newest of each operation. A still-open branch's jobs are in
 * its own worktree's store, never here.
 * @param ws - The checkout.
 * @param now - The time now, in milliseconds since the epoch.
 * @returns The jobs to remove, oldest first.
 */
function retiredJobs(ws: Workspace, now: number) {
  const policy = config(ws).jobs
  const pinned = pinnedJobs(ws)
  const jobs = listJobs(ws).toSorted((a, b) => time(a) - time(b))
  const sized = jobs.map((job) => ({ job, bytes: treeBytes(join(ws.state, 'jobs', job.id)) }))
  const settled = sized.filter(({ job }) => !unsettled(job) && !pinned.has(job.id))
  // Each own job's rank among its operation's, newest first.
  const seen = new Map<string, number>()
  const rank = new Map<string, number>()
  for (const { id, operation } of jobs.filter((j) => !adopted(j)).toReversed()) {
    const nth = (seen.get(operation) ?? 0) + 1
    seen.set(operation, nth)
    rank.set(id, nth)
  }
  const aged = (job: Readonly<JobRecord>) =>
    adopted(job)
      ? time(job) < now - policy.adoptedDays * day
      : present(rank.get(job.id), `${job.id}'s rank`) > policy.keep
  const retired = new Set(settled.filter(({ job }) => aged(job)).map(({ job }) => job.id))
  const keep = newestOwn(jobs)
  let total = sized.reduce((sum, { job, bytes }) => (retired.has(job.id) ? sum : sum + bytes), 0)
  for (const { job, bytes } of settled) {
    if (total <= policy.maxGB * 2 ** 30) break
    if (retired.has(job.id) || keep.has(job.id)) continue
    retired.add(job.id)
    total -= bytes
  }
  return {
    removed: sized.filter(({ job }) => retired.has(job.id)),
    keptBytes: total,
    all: jobs.length,
  }
}

/**
 * Evidence copies under .tmp/evidence/ whose newest change is past `evidenceDays`.
 * @param ws - The checkout.
 * @param now - The time now, in milliseconds since the epoch.
 * @returns The store prune.
 */
function retiredEvidence(ws: Workspace, now: number) {
  const directory = join(ws.root, '.tmp/evidence')
  if (!existsSync(directory)) return []
  const cutoff = now - config(ws).jobs.evidenceDays * day
  return readdirSync(directory)
    .map((name) => join(directory, name))
    .filter((path) => {
      const entries = statSync(path).isDirectory() ? readdirSync(path) : []
      const changed = [path, ...entries.map((entry) => join(path, entry))].map(
        (entry) => lstatSync(entry).mtimeMs,
      )
      return Math.max(...changed) < cutoff
    })
    .map((path) => ({ path: relative(ws.root, path), bytes: treeBytes(path) }))
}

const freed = (removed: readonly { readonly bytes: number }[]) =>
  inGB(removed.reduce((sum, { bytes }) => sum + bytes, 0))

/**
 * Prunes the whole job store and the evidence copies merge makes, as merge does once a branch lands
 * and job prune does on demand; a dry run only lists them. `jobs.prune: false`, or
 * GODOT_CLI_KEEP_JOBS=1, keeps everything.
 * @param ws - The checkout.
 * @param dryRun - Whether dry run.
 * @param now - The time now, in milliseconds since the epoch.
 * @returns The store prune.
 */
export function pruneStore(ws: Workspace, dryRun: boolean, now = Date.now()): StorePrune {
  const keepAll = !config(ws).jobs.prune || ownEnv()['GODOT_CLI_KEEP_JOBS'] === '1'
  const jobs = keepAll ? { removed: [], keptBytes: 0, all: 0 } : retiredJobs(ws, now)
  const evidence = keepAll ? [] : retiredEvidence(ws, now)
  if (!dryRun) {
    for (const { job } of jobs.removed)
      rmSync(join(ws.state, 'jobs', job.id), { recursive: true, force: true })
    for (const { path } of evidence) rmSync(join(ws.root, path), { recursive: true, force: true })
  }
  const removed = jobs.removed.map(({ job, bytes }) => ({
    id: job.id,
    operation: job.operation,
    finishedAt: job.finishedAt ?? job.startedAt,
    bytes,
  }))
  return {
    dryRun,
    jobs: {
      removed,
      freedGB: freed(removed),
      kept: jobs.all - removed.length,
      keptGB: inGB(jobs.keptBytes),
    },
    evidence: { removed: evidence, freedGB: freed(evidence) },
  }
}
