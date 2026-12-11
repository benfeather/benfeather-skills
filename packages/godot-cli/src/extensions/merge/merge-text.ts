// merge check's text report: how the target came in, the checks it ran, and the commit they passed.

import { basename } from 'node:path'

import type { MergeReport } from './merge-target.ts'

const short = (sha: string) => sha.slice(0, 9)

function mergedLine(r: MergeReport): string {
  const u = r.update
  if (u === null) return `${r.branch}: not checked.`
  if (u.state === 'up to date') return `${r.branch} (${short(u.from)}) already holds ${r.into}.`
  return `Merged ${r.into} into ${r.branch} through the commit hooks: ${short(u.from)}..${short(u.to)}.`
}

/**
 * The tests it ran, or the earlier run whose pass on this tree it returned, and why.
 * @param choice - The choice.
 * @returns The tests it ran, or the earlier run whose pass on this tree it returned, and why.
 */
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

/**
 * The text form of merge check's result.
 * @param data - The data.
 * @returns The text form of merge check's result.
 */
export function mergeText(data: unknown): string {
  const r = data as MergeReport
  const lines = [mergedLine(r)]
  if (r.verdict !== undefined) lines.push(`Checks: ${r.verdict.line}.`)
  if (r.tests !== null) lines.push(testsLine(r.tests))
  if (r.scenarios !== null) lines.push(scenariosLine(r.scenarios))
  lines.push(...r.evidence.map((e) => `Copied ${e.item} to ${e.copiedTo}.`))
  if (r.checked !== null) lines.push(`Checked: ${r.checked} (land exactly this commit).`)
  return lines.join('\n')
}
