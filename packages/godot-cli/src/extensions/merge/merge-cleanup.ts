// The cleanup after GitHub merged the PR: a step that fails is a warning on the merged result, so
// the steps after it still run and the coordinator isn't told a landed branch failed.
import { asToolError } from 'dev-runtime'

import type { CleanupStep, MergeReport } from './merge-target.ts'

/**
 * Runs one cleanup step on the report; when it throws, returns the report it was given with a
 * warning naming the step and the error's code and message, led by `about` when given (the issue a
 * close left open, say).
 */
export async function cleanupStep(
  report: MergeReport,
  step: CleanupStep,
  run: (report: MergeReport) => MergeReport | Promise<MergeReport>,
  about?: string,
): Promise<MergeReport> {
  try {
    return await run(report)
  } catch (error) {
    const { code, message } = asToolError(error, false)
    const warning = { step, code, message: about === undefined ? message : `${about}: ${message}` }
    return { ...report, warnings: [...report.warnings, warning] }
  }
}
