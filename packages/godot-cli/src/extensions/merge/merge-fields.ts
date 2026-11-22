// What a merge run keeps for its rerun until the branch lands: its PR fields, the branch it lands
// on (--into) and evidence, beside
// the half-done merge in the branch's worktree, so a rerun after a conflict or a failed check needs
// no argument again, and one rewriting the open PR's body gives only what changed. The worktree's
// own git directory holds them, and goes with it.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

import type { Workspace } from 'dev-runtime'

import { gitPath } from '../../core/context.ts'
import { cleanupStep } from './merge-cleanup.ts'
import { copyEvidence, evidenceFolder } from './merge-evidence.ts'
import { prFields, type MergeInput, type MergeReport } from './merge-target.ts'

/** The input a PR opens with, and the evidence copied for it. */
type Kept = Pick<
  MergeInput,
  (typeof prFields)[number] | 'as' | 'into' | 'closes' | 'refs' | 'humanCheck'
> & {
  readonly evidence: MergeReport['evidence']
}

const keptPath = (worktree: string | null) =>
  worktree === null || !existsSync(worktree) ? null : gitPath(worktree, 'godot-dev-merge.json')

function read(worktree: string | null): Kept | null {
  const path = keptPath(worktree)
  return path !== null && existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Kept) : null
}

/** The input, each PR field it leaves out taken from the run before's, if one kept them. */
export function recallInput(worktree: string | null, input: MergeInput): MergeInput {
  const kept = read(worktree)
  if (kept === null) return input
  const fields = Object.fromEntries(prFields.map((f) => [f, input[f] ?? kept[f]]))
  return {
    ...input,
    ...fields,
    as: input.as ?? kept.as,
    into: input.into ?? kept.into,
    closes: input.closes.length > 0 ? input.closes : kept.closes,
    refs: input.refs.length > 0 ? input.refs : kept.refs,
    humanCheck: input.humanCheck || kept.humanCheck,
  }
}

/** Whether the run gives a PR field, an issue or evidence: an open PR's body is written again then. */
export const givesNew = (input: MergeInput): boolean =>
  input.evidence.length + input.closes.length + input.refs.length > 0 ||
  prFields.some((f) => input[f] !== undefined)

/**
 * Copies the run's evidence (merge-evidence.ts), after the run before's evidence it doesn't give
 * again.
 */
export function gatherEvidence(
  ws: Workspace,
  worktree: string | null,
  input: MergeInput,
): MergeReport['evidence'] {
  const kept = read(worktree)?.evidence ?? []
  const folder = evidenceFolder(ws, input)
  const copied = copyEvidence(ws, { worktree, folder, items: input.evidence, kept })
  const given = new Set(copied.map((e) => e.item))
  return [...kept.filter((e) => !given.has(e.item)), ...copied]
}

/**
 * Keeps the run's PR fields and evidence for a rerun, until the branch lands: with no evidence, the
 * run before's.
 */
export function keep(
  worktree: string | null,
  input: MergeInput,
  evidence: MergeReport['evidence'] = read(worktree)?.evidence ?? [],
): void {
  const path = keptPath(worktree)
  if (path === null) return
  const { as, into, closes, refs, humanCheck } = input
  const fields = Object.fromEntries(prFields.map((f) => [f, input[f]]))
  writeFileSync(path, JSON.stringify({ ...fields, as, into, closes, refs, humanCheck, evidence }))
}

/** Forgets them once the branch has landed: a cleanup step (cleanupStep), so a failure warns. */
export const forget = (report: MergeReport): Promise<MergeReport> =>
  cleanupStep(report, 'forget-input', (r) => {
    const path = keptPath(r.worktree)
    if (path !== null) rmSync(path, { force: true })
    return r
  })
