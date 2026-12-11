import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

import { inspectJob, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { readablePath, workspace } from '../../core/context.ts'
import { present } from '../../core/narrow.ts'
import { failedChecks, pinEvidence } from '../../jobs/job-evidence.ts'
import { outputPath } from '../../output/output-path.ts'
import { acceptedFailed, type MergeInput, type MergeReport } from './merge-target.ts'

function jobOwner(candidates: readonly (Workspace | null)[], item: string): Workspace | null {
  if (!/^[\w.-]+$/u.test(item)) return null
  return (
    candidates.find((c) => c !== null && existsSync(join(c.state, 'jobs', item, 'job.json'))) ??
    null
  )
}

interface FoundEvidence {
  readonly item: string
  readonly kind: 'job' | 'path'
  readonly from: string
  /** A failed job's failures, cited knowingly (acceptedFailed). */
  readonly failed?: string
}

interface RejectedEvidence {
  readonly item: string
  readonly code: string
  readonly message: string
}

/**
 * An item as the worktree reads it: a path the main checkout names inside the worktree (such as
 * .agents/worktrees/x/.tmp/godot-cli/evidence/ID, which evidence pin prints) becomes absolute.
 * @param ws - The checkout.
 * @param source - The source.
 * @param item - The item.
 * @returns An item as the worktree reads it.
 */
function inSource(ws: Workspace, source: Workspace | null, item: string): string {
  const full = resolve(ws.root, item)
  return source !== null && full.startsWith(source.root + sep) ? full : item
}

/**
 * A job pinned in its own checkout, or a path in the worktree or the main checkout's .tmp. A failed
 * job is refused unless the item cites it as failed:<id>, which pins it with its failures named.
 * @param ws - The checkout.
 * @param source - The source.
 * @param item - The item.
 * @returns A job pinned in its own checkout, or a path in the worktree or the main checkout's .tmp.
 */
function findEvidence(ws: Workspace, source: Workspace | null, item: string): FoundEvidence {
  const acceptFailed = item.startsWith(acceptedFailed)
  const id = acceptFailed ? item.slice(acceptedFailed.length) : item
  const owner = jobOwner([source, ws], id)
  if (owner === null) {
    if (acceptFailed)
      throw new ToolError(
        'EVIDENCE_NOT_JOB',
        `${acceptedFailed} names a job, and ${id} is none here.`,
      )
    return { item, kind: 'path', from: readablePath(source ?? ws, inSource(ws, source, item)) }
  }
  const job = inspectJob(owner, id)
  if (job.state === 'failed' && !acceptFailed)
    throw new ToolError(
      'EVIDENCE_FAILED',
      `Job ${id} failed (${failedChecks(job)}); cite it as ${acceptedFailed}${id} to land with these failures known and accepted.`,
    )
  const from = dirname(pinEvidence(owner, [id], { acceptFailed }))
  return job.state === 'failed'
    ? { item: id, kind: 'job', from, failed: failedChecks(job) }
    : { item: id, kind: 'job', from }
}

/**
 * Each item found, or the reason it can't be used.
 * @param ws - The checkout.
 * @param source - The source.
 * @param items - The items.
 * @returns Each item found, or the reason it can't be used.
 */
function sortEvidence(ws: Workspace, source: Workspace | null, items: readonly string[]) {
  const found: FoundEvidence[] = []
  const failed: RejectedEvidence[] = []
  for (const item of items)
    try {
      found.push(findEvidence(ws, source, item))
    } catch (error) {
      if (!(error instanceof ToolError)) throw error
      failed.push({ item, code: error.code, message: error.message })
    }
  return { found, failed }
}

/**
 * Finds every evidence item, and pins each job, before anything is copied or merged: one error
 * names each item that can't be used, so a rerun needs dropping them only once.
 * @param ws - The checkout.
 * @param worktree - The worktree.
 * @param items - The items.
 * @returns The found evidence list.
 */
function gatherEvidence(
  ws: Workspace,
  worktree: string | null,
  items: readonly string[],
): FoundEvidence[] {
  const source = worktree !== null && worktree !== '' ? workspace(worktree) : null
  const { found, failed } = sortEvidence(ws, source, items)
  if (failed.length === 0) return found
  for (const f of found) if (f.kind === 'job') rmSync(f.from, { recursive: true, force: true })
  throw new ToolError(
    failed.length === 1 ? present(failed[0], 'a failed evidence check').code : 'EVIDENCE_REJECTED',
    `Nothing merged: ${failed.length} of ${items.length} evidence items can't be used. ${failed.map((f) => `${f.item}: ${f.code} ${f.message}`).join('; ')}. Rerun the jobs on the final tree, or leave these out.`,
    { failed },
  )
}

/**
 * The main checkout's .tmp/evidence/<as>/ for a run (--as, else the branch with / as -), which
 * outlives the branch's worktree.
 * @param ws - The checkout.
 * @param input - The input.
 * @returns The main checkout's .tmp/evidence/<as>/ for a run.
 */
export function evidenceFolder(ws: Workspace, input: Pick<MergeInput, 'as' | 'branch'>): string {
  const name = input.as ?? input.branch.replaceAll('/', '-')
  if (!/^[\w.-]+$/u.test(name))
    throw new ToolError('INVALID_ARGUMENT', '--as takes letters, digits, ., _ and - only.')
  return join(ws.mainRoot, '.tmp/evidence', name)
}

/**
 * The deepest folder holding every one of `paths`, all absolute.
 * @param paths - The paths.
 * @returns The deepest folder holding every one of `paths`, all absolute.
 */
function sharedFolder(paths: readonly string[]): string {
  const [first = [], ...rest] = paths.map((p) => dirname(p).split(sep))
  const agree = (parts: readonly string[]) => {
    const at = first.findIndex((part, i) => parts[i] !== part)
    return at < 0 ? first.length : at
  }
  return (
    first.slice(0, Math.min(first.length, ...rest.map((parts) => agree(parts)))).join(sep) || sep
  )
}

interface Placed extends FoundEvidence {
  /** Where the item is: in the folder already, or to be copied there. */
  readonly copiedTo: string
  readonly copy: boolean
}

/**
 * Where each item goes in `folder`: a job by its id, a path by its place under the folder this
 * run's paths share, so two items with one basename (holster/report.json, red/report.json) stay
 * two. A path already in the folder (an earlier run's copy, or the folder itself) stays where it
 * is, as does a job an earlier run kept there: a job's evidence never changes once it ends.
 * @param folder - The folder.
 * @param found - What was found.
 * @returns Where each item goes in `folder`.
 */
function place(folder: string, found: readonly FoundEvidence[]): Placed[] {
  const inFolder = (full: string) => full === folder || full.startsWith(folder + sep)
  const outside = found.filter((f) => f.kind === 'path' && !inFolder(resolve(f.from)))
  const shared = sharedFolder(outside.map((f) => resolve(f.from)))
  return found.map((f) => {
    const full = resolve(f.from)
    if (inFolder(full)) return { ...f, copiedTo: full, copy: false }
    const at = f.kind === 'job' ? f.item : relative(shared, full)
    if (f.kind === 'job' && existsSync(join(folder, at, 'manifest.json')))
      return { ...f, copiedTo: join(folder, at), copy: false }
    return { ...f, copiedTo: join(folder, at), copy: true }
  })
}

/**
 * Each copy that would overwrite another item's, this run's or one an earlier run kept.
 * @param placed - What was placed.
 * @param kept - What is kept.
 * @returns Each copy that would overwrite another item's, this run's or one an earlier run kept.
 */
function clashes(placed: readonly Placed[], kept: MergeReport['evidence']): string[] {
  const owners = new Map(kept.map((k) => [k.copiedTo, { item: k.item, from: '' }]))
  const found: string[] = []
  for (const p of placed.filter((x) => x.copy)) {
    const owner = owners.get(p.copiedTo)
    const from = resolve(p.from)
    if (owner && owner.item !== p.item && owner.from !== from)
      found.push(`${p.item} and ${owner.item} both copy to ${p.copiedTo}`)
    owners.set(p.copiedTo, { item: p.item, from })
  }
  return found
}

/** What copyEvidence copies: the run's items, into folder, beside the copies `kept` lists. */
export interface EvidenceCopy {
  readonly worktree: string | null
  readonly folder: string
  readonly items: readonly string[]
  /** The copies earlier runs on the branch made, which this run's must not overwrite. */
  readonly kept?: MergeReport['evidence']
}

/**
 * Whether `to` holds what `from` does: one file's bytes, or a folder's names and files, alike.
 * @param from - Where it starts.
 * @param to - Where it ends.
 * @returns Whether `to` holds what `from` does.
 */
function sameContents(from: string, to: string): boolean {
  if (!existsSync(to)) return false
  const [a, b] = [statSync(from), statSync(to)]
  if (a.isDirectory() !== b.isDirectory()) return false
  if (!a.isDirectory()) return readFileSync(from).equals(readFileSync(to))
  const names = readdirSync(from).toSorted()
  const there = readdirSync(to).toSorted()
  return (
    names.length === there.length &&
    names.every((name, i) => name === there[i] && sameContents(join(from, name), join(to, name)))
  )
}

/**
 * Checks each copy may be written (outputPath): it may replace only a copy an earlier run on the
 * branch kept, wherever the folder lies, or one that already holds the same contents, as after a
 * retry with the same evidence.
 * @param ws - The checkout.
 * @param placed - What was placed.
 * @param kept - What is kept.
 */
function requireCopiable(ws: Workspace, placed: readonly Placed[], kept: readonly string[]): void {
  const owned = { paths: kept, fix: 'pass a distinct --as, or delete it from the evidence folder' }
  for (const p of placed.filter((x) => x.copy && !sameContents(x.from, x.copiedTo))) {
    const folder = statSync(p.from).isDirectory()
    outputPath(
      { ws },
      folder
        ? { asked: p.copiedTo, name: basename(p.copiedTo), kind: 'folder', overwrite: false, owned }
        : {
            asked: `${dirname(p.copiedTo)}/`,
            name: basename(p.copiedTo),
            kind: 'file',
            overwrite: false,
            owned,
          },
    )
  }
}

/**
 * Removes the jobs this run pinned for its evidence, when it fails before copying them.
 * @param placed - What was placed.
 */
function unpin(placed: readonly Placed[]): void {
  for (const p of placed) if (p.kind === 'job') rmSync(p.from, { recursive: true, force: true })
}

/**
 * Copies each evidence path, or pins each job's artifacts, into `folder` (evidenceFolder). Two
 * items that would land on one path (one an earlier run copied included) fail EVIDENCE_CLASH, and a
 * copy over a file no earlier run kept, and that holds other contents, OUTPUT_EXISTS, before
 * anything is copied or merged.
 * @param ws - The checkout.
 * @param run - The run.
 * @returns What it gives.
 */
export function copyEvidence(ws: Workspace, run: EvidenceCopy): MergeReport['evidence'] {
  if (run.items.length === 0) return []
  const placed = place(run.folder, gatherEvidence(ws, run.worktree, run.items))
  const kept = run.kept ?? []
  const clash = clashes(placed, kept)
  if (clash.length > 0) {
    unpin(placed)
    throw new ToolError(
      'EVIDENCE_CLASH',
      `Nothing merged: ${clash.join('; ')}. Give each such item in one run, so each keeps its own folder, or pass a distinct --as.`,
      { clash },
    )
  }
  try {
    requireCopiable(
      ws,
      placed,
      kept.map((k) => k.copiedTo),
    )
  } catch (error) {
    unpin(placed)
    throw error
  }
  mkdirSync(run.folder, { recursive: true })
  return placed.map(({ item, kind, from, copiedTo, copy, failed }) => {
    if (copy) cpSync(from, copiedTo, { recursive: true })
    return failed === undefined ? { item, kind, copiedTo } : { item, kind, copiedTo, failed }
  })
}
