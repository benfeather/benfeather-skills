// merge's text report: how the branch was updated, merged and cleaned up, line by line.

import { basename } from 'node:path'

import { ToolError } from 'dev-runtime'

import type { MergeRefresh, MergeReport } from './merge-target.ts'

const short = (sha: string | undefined) => sha?.slice(0, 9) ?? '?'

/** How master came into the branch, then the tests it ran and the scenarios it played, and why. */
function updateLine(r: MergeReport): string {
  const checks = [
    ...(r.verdict === undefined ? [] : [`Checks: ${r.verdict.line}.`]),
    ...(r.tests === null ? [] : [testsLine(r.tests)]),
    ...(r.scenarios === null ? [] : [scenariosLine(r.scenarios)]),
  ]
  return [mergedLine(r), ...checks].join('\n')
}

function mergedLine(r: MergeReport): string {
  const u = r.update
  if (u === null) throw new ToolError('INTERNAL_ERROR', 'The merge has no update to report.')
  if (u.state === 'already landed')
    return `${r.branch} (${short(u.to)}) is already in ${r.remote}/${r.into}; pulling and cleaning up.`
  if (u.state === 'up to date')
    return `${r.branch} (${short(u.to)}) already holds ${r.remote}/${r.into}.`
  return `Merged ${r.remote}/${r.into} into ${r.branch} through the gate: ${short(u.from)}..${short(u.to)}.`
}

function refreshLine(refresh: MergeRefresh): string {
  if (!('failed' in refresh) || refresh.failed === '') return `Refresh: ${JSON.stringify(refresh)}`
  const failure =
    typeof refresh.failed === 'string'
      ? refresh.failed
      : `${refresh.failed.code}: ${refresh.failed.message}`
  return `Refresh FAILED: ${failure}. Run godot-dev editor refresh (or import) before trusting the editor's copy.`
}

function removedLine(r: MergeReport, removed: NonNullable<MergeReport['removed']>): string {
  const worktree =
    removed.worktree !== null && removed.worktree !== '' ? `${removed.worktree} and ` : ''
  const jobs =
    r.adoptedJobs.length > 0 && r.adoptedJobsStore !== undefined
      ? `, keeping its ${r.adoptedJobs.length} jobs in ${r.adoptedJobsStore}/`
      : ''
  const scratch = r.scratch
    ? `, after moving its scratch (${r.scratch.paths.join(', ')}) to ${r.scratch.keptIn}/`
    : ''
  return `Removed ${worktree}branch ${removed.branch}${jobs}${scratch}.`
}

function prunedLines({ pruned }: MergeReport): string[] {
  if (!pruned) return []
  const { jobs, evidence } = pruned
  return [
    `Pruned ${jobs.removed.length} old jobs (${jobs.freedGB} GB) and ${evidence.removed.length} evidence copies (${evidence.freedGB} GB); the job store keeps ${jobs.kept} (${jobs.keptGB} GB).`,
  ]
}

/** The tests merge ran, or the earlier merge whose pass on this tree it returned, and why. */
function testsLine(choice: NonNullable<MergeReport['tests']>): string {
  const names = choice.tests.map((test) => basename(test, '.gd')).join(', ')
  if (choice.tests.length === 0) return `Ran no GUT tests: ${choice.reason}.`
  if (choice.reused === undefined) return `Ran GUT tests (${names}): ${choice.reason}.`
  return `Ran no GUT tests: job ${choice.reused} passed the same ones (${names}) on this tree; ${choice.reason}.`
}

function scenariosLine(choice: NonNullable<MergeReport['scenarios']>): string {
  const played =
    choice.scenarios.length === 0
      ? 'Played no scenarios'
      : `Played scenarios (${choice.scenarios.join(', ')})`
  return `${played}: ${choice.reason}`
}

function prLine(r: MergeReport): string {
  const pr = r.pr
  if (pr === null) throw new ToolError('INTERNAL_ERROR', 'The merge has no pull request to report.')
  const rewrote = pr.rewritten
    ? "; rewrote its title and body from this run's fields and evidence, with those kept from the runs before"
    : ''
  return `${pr.created ? 'Opened' : 'Found'} PR #${pr.number} ${pr.url}${rewrote}.`
}

/** The PR's merge, and the issues merge closed itself as GitHub didn't. */
function landedLines(r: MergeReport): string[] {
  const lines =
    r.state === 'merged' && r.pr !== null ? [`Merged PR #${r.pr.number} with a merge commit.`] : []
  if (r.closed.length > 0)
    lines.push(
      `Closed ${r.closed.map((n) => `#${n}`).join(', ')}: GitHub closes issues only from PRs into the default branch, not ${r.into}.`,
    )
  return lines
}

/** The text form of merge's result. */
export function mergeText(data: unknown): string {
  const r = data as MergeReport
  const lines = r.evidence.map((e) => `Copied ${e.item} to ${e.copiedTo}.`)
  if (r.update !== null) lines.push(updateLine(r))
  if (r.pushed !== null)
    lines.push(`Pushed ${r.pushed.branch} (${short(r.pushed.commit)}) to ${r.pushed.remote}.`)
  if (r.pr !== null) lines.push(prLine(r))
  lines.push(...landedLines(r))
  if (r.pulled !== null)
    lines.push(`Pulled ${r.into}: ${short(r.pulled.from)}..${short(r.pulled.to)}.`)
  if (r.refresh !== null) lines.push(refreshLine(r.refresh))
  if (r.removed !== null) lines.push(removedLine(r, r.removed))
  lines.push(
    ...prunedLines(r),
    ...r.warnings.map((w) => `Warning (${w.step}): ${w.code}: ${w.message}`),
  )
  if (r.state !== null) lines.push(`State: ${r.state}.`)
  if (r.next !== null && r.next !== '') lines.push(`Next: ${r.next}`)
  return lines.join('\n')
}
