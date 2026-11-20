import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

import { ToolError, type Workspace } from 'dev-runtime'

import { readablePath, workspace } from '../../core/context.ts'
import { present } from '../../core/narrow.ts'
import { pinEvidence } from '../../jobs/job-evidence.ts'
import type { MergeReport } from './merge-target.ts'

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
}

interface RejectedEvidence {
  readonly item: string
  readonly code: string
  readonly message: string
}

/**
 * An item as the worktree reads it: a path the main checkout names inside the worktree (such as
 * .agents/worktrees/x/.tmp/godot-dev/evidence/ID, which evidence pin prints) becomes absolute.
 */
function inSource(ws: Workspace, source: Workspace | null, item: string): string {
  const full = resolve(ws.root, item)
  return source !== null && full.startsWith(source.root + sep) ? full : item
}

/** A job pinned in its own checkout, or a path in the worktree or the main checkout's .tmp. */
function findEvidence(ws: Workspace, source: Workspace | null, item: string): FoundEvidence {
  const owner = jobOwner([source, ws], item)
  return owner
    ? { item, kind: 'job', from: dirname(pinEvidence(owner, [item])) }
    : { item, kind: 'path', from: readablePath(source ?? ws, inSource(ws, source, item)) }
}

/** Each item found, or the reason it can't be used. */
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
 * Copies each evidence path, or pins each job's artifacts, into the main checkout's
 * .tmp/evidence/<name>/, which outlives an integration branch's worktree; a path already there (an
 * earlier run's copy, or the folder itself) stays as it is.
 */
export function copyEvidence(
  ws: Workspace,
  worktree: string | null,
  name: string,
  items: readonly string[],
): MergeReport['evidence'] {
  if (items.length === 0) return []
  if (!/^[\w.-]+$/u.test(name))
    throw new ToolError('INVALID_ARGUMENT', '--as takes letters, digits, ., _ and - only.')
  const found = gatherEvidence(ws, worktree, items)
  const target = join(ws.mainRoot, '.tmp/evidence', name)
  mkdirSync(target, { recursive: true })
  return found.map(({ item, kind, from }) => {
    const full = resolve(from)
    // The folder itself, or a path in it, is where an earlier run (or the worker) left it.
    if (full === target || full.startsWith(target + sep)) return { item, kind, copiedTo: full }
    const copiedTo = join(target, kind === 'job' ? item : basename(from))
    cpSync(from, copiedTo, { recursive: true })
    return { item, kind, copiedTo }
  })
}
