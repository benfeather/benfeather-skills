// What the command line prints of an operation's result: as JSON, as the commit hook's short text, or
// as its full text.
import { inCommitHook, type Result } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { present } from './narrow.ts'
import { failedCases, isSteps, jobLine, passedJob, renderResult, stepNotes } from './render.ts'

// The pre-commit hook prints this: a pass is one word, its job and log, and the notes its steps
// give (which tests ran, and why the rest didn't). A failure shows why each failed step failed, without the steps
// that passed, and ends naming them: read through tail, the last lines are the failing step's
// output and its name, not a job id that sends the reader to the job's logs.
function quietText(result: Result, root: string): string {
  if (result.ok) {
    const steps = z.object({ steps: z.unknown() }).safeParse(result.data).data?.steps
    const notes = isSteps(steps) ? stepNotes(steps) : ''
    return ['PASS', passedJob(result, root), notes].filter((part) => part !== '').join('\n')
  }
  const error = present(result.error, 'an error')
  // A failed verdict's message holds its failures in full; the last line names them again.
  const failed = failedCases(error.details)
  const job = jobLine(result)
  const body = renderResult({ ...result, jobId: null }, root)
  const named = failed.length === 0 ? '' : `Failed: ${failed.join(', ')}.`
  // Piped through tail, a refused commit can look like a pass: say so in words.
  const commit = inCommitHook() ? 'The commit did not happen.' : ''
  const closing = [named, commit].filter((part) => part !== '').join(' ')
  return ['FAIL', job, body, closing].filter((part) => part !== '').join('\n')
}

/**
 * What the command line prints of an operation's result, and whether it goes to stderr: as JSON,
 * quiet as the commit hook shows it, or as its text, a failure's on stderr.
 * @param result - The result.
 * @param options - How to give it.
 * @param options.json - Whether to give it as JSON.
 * @param options.quiet - Whether to give the commit hook's short text.
 * @param options.root - The checkout's root, which the text's paths are relative to.
 * @returns What the command line prints of the result, and whether it goes to stderr.
 */
export function resultOutput(
  result: Result,
  { json, quiet, root }: Readonly<{ json: boolean; quiet: boolean; root: string }>,
): Readonly<{ text: string; stderr: boolean }> {
  if (json) return { text: JSON.stringify(result), stderr: false }
  if (quiet) return { text: quietText(result, root), stderr: false }
  return { text: renderResult(result, root), stderr: !result.ok }
}
