// The cleanup after GitHub merged the PR: a step that fails is a warning on the merged result, so
// the steps after it still run and the coordinator isn't told a landed branch failed.
import { asToolError } from 'dev-runtime'

import type { Context } from '../../core/operations.ts'
import { closeIssues } from './merge-close.ts'
import type { CleanupStep, MergeInput, MergeReport } from './merge-target.ts'

/**
 * Runs one cleanup step on the report; when it throws, returns the report it was given with a
 * warning naming the step and the error's code and message.
 */
export async function cleanupStep(
  report: MergeReport,
  step: CleanupStep,
  run: (report: MergeReport) => MergeReport | Promise<MergeReport>,
): Promise<MergeReport> {
  try {
    return await run(report)
  } catch (error) {
    return warn(report, step, error)
  }
}

/** The report with a warning that `step` failed with `error`. */
export function warn(report: MergeReport, step: CleanupStep, error: unknown): MergeReport {
  const { code, message } = asToolError(error, false)
  return { ...report, warnings: [...report.warnings, { step, code, message }] }
}

/** Closes the issues GitHub left open (closeIssues), as a cleanup step. */
export const closeLanded = (
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
): Promise<MergeReport> => cleanupStep(report, 'close-issues', (r) => closeIssues(ctx, input, r))
