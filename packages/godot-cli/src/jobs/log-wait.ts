// `wait`: a line matching a pattern in a log, ended early by the log's owner ending.
import { isAbsolute } from 'node:path'

import { ToolError, waitForLog } from 'dev-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { logOwner, type OwnerEnd } from './log-owner.ts'

/** The log `wait` reads: an absolute path as given, anywhere; a relative one inside the checkout. */
function watchedPath(ctx: Context, file: string): string {
  return isAbsolute(file) ? file : localPath(ctx.ws, file)
}

type WaitInput = {
  readonly file: string
  readonly pattern: string
  readonly timeout: number
  readonly after: number
  readonly pid?: number | undefined
}

/** The matching line; once the log's owner ends unmatched, its JOB_ENDED or PROCESS_ENDED. */
async function waitWithOwner(ctx: Context, input: WaitInput): Promise<{ line: string }> {
  // Read-only, so an absolute path outside the checkout is allowed; a relative one stays inside.
  const path = watchedPath(ctx, input.file)
  const pattern = new RegExp(input.pattern, 'u')
  const owner = logOwner(ctx.ws, path, input.pid)
  const seen: { end: OwnerEnd | null } = { end: null }
  try {
    const line = await waitForLog(path, pattern, {
      signal: ctx.signal,
      timeoutMs: input.timeout * 1000,
      after: input.after,
      ended: () => (seen.end = owner()) !== null,
    })
    return { line }
  } catch (error) {
    const { end } = seen
    if (end === null || !(error instanceof ToolError) || error.code !== 'PROCESS_ENDED') throw error
    throw new ToolError(end.code, `${end.summary} before ${pattern} appeared in ${path}`, {
      ...end.details,
      tail: error.details,
    })
  }
}

define({
  name: 'wait',
  description:
    "Wait for a line matching a pattern in a log, surviving truncation and replacement, and return it. Use it instead of sleeping. It ends with the log's owner: a log in a job's folder fails with JOB_ENDED (the job ID and its state) once that job settles, a process start log with PROCESS_ENDED once that process exits, as does any log once the --pid process ends; a line written just before the end still matches. Otherwise it fails at the timeout. It only reads, so an absolute path may lie outside the checkout, such as a host's background-task output file.",
  schema: z
    .object({
      file: z
        .string()
        .describe(
          'The log to watch: relative to the checkout, or an absolute path anywhere (it is only read).',
        ),
      pattern: z.string().describe('A JavaScript regular expression a line must match.'),
      timeout: z.coerce
        .number()
        .positive()
        .default(300)
        .describe('Seconds to wait before failing; default 300.'),
      after: z.coerce
        .number()
        .int()
        .nonnegative()
        .default(0)
        .describe('Ignore the first N lines; default 0 reads the log from its start.'),
      pid: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          "Also fail as soon as this process ends; a job's or process start log needs none.",
        ),
    })
    .strict(),
  positional: ['file', 'pattern'],
  handler: waitWithOwner,
})
