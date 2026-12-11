// job start: a job-backed operation run in a detached worker, its job ID returned at once.

import type { ChildProcess } from 'node:child_process'
import { join } from 'node:path'

import {
  launchWorker,
  listJobs,
  ToolError,
  unsettled,
  type Workspace,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { parseArguments } from '../core/command.ts'
import { entryPointPath } from '../entry-point.ts'
import { leaseHolder } from '../core/locks.ts'
import { define, operations } from '../core/operations.ts'

const startShape =
  'Give the operation\'s name, quoted, and its own command line after --: job start "scenario run" -- look_shots -- --skip-to night.'

/**
 * Refuses a request that names no operation, writing the command out in job start's one form: when
 * the words after -- begin with an operation's name (a pasted godot-cli command), with it moved
 * before --.
 * @param forward - The forward.
 * @returns The tool error.
 */
function unnamed(forward: readonly string[]): ToolError {
  const words = forward[0] === 'godot-cli' ? forward.slice(1) : forward
  const length = [...Array.from({ length: words.length }).keys()]
    .map((i) => words.length - i)
    .find((n) => operations.has(words.slice(0, n).join(' ')))
  const fixed =
    length === undefined
      ? startShape
      : `Run ${['job start', `"${words.slice(0, length).join(' ')}"`, '--', ...words.slice(length)].join(' ')}.`
  return new ToolError(
    'INVALID_OPERATION',
    `job start names no operation: its one form takes the operation's name, quoted, before --, and the words after -- are that operation's own command line. ${fixed}`,
  )
}

/**
 * The operation and input a detached request runs. The arguments after `--` are the operation's own
 * command line, parsed as `godot-cli <operation>` parses it and merged over `input`.
 *
 * @param given - What was given.
 * @param input - The input.
 * @param forward - The forward.
 * @returns The operation and input a detached request runs.
 * @throws ToolError INVALID_OPERATION when no operation is named, or it runs no durable job.
 */
export function jobRequest(
  given: string | undefined,
  input: Readonly<Record<string, unknown>>,
  forward: readonly string[],
): { operation: string; input: Record<string, unknown> } {
  if (given === undefined) throw unnamed(forward)
  const name = given
  const operation = operations.get(name)
  if (operation?.job !== true)
    throw new ToolError(
      'INVALID_OPERATION',
      `${operation ? `${name} runs no durable job` : `No operation ${name}`}; only operations with durable jobs can be detached. ${startShape}`,
    )
  const merged =
    forward.length > 0 ? { ...input, ...parseArguments(operation, forward) } : { ...input }
  const parsed = operation.schema.safeParse(merged)
  if (!parsed.success)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `The input does not match ${name}'s schema (godot-cli ${name} --schema): ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
        .join('; ')}. ${startShape}`,
      parsed.error.issues,
    )
  return { operation: name, input: merged }
}

/**
 * A queued or running job of this checkout that runs the same operation on the same input, which a
 * second start would only duplicate.
 * @param ws - The checkout.
 * @param request - The request.
 * @returns A queued or running job of this checkout that runs the same operation on the same input.
 */
export function sameJob(
  ws: Workspace,
  request: Readonly<{ operation: string; input: Readonly<Record<string, unknown>> }>,
): { jobId: string; state: string } | null {
  const data = JSON.stringify(operations.get(request.operation)?.schema.parse(request.input))
  const job = listJobs(ws).find(
    (j) => unsettled(j) && j.operation === request.operation && JSON.stringify(j.input) === data,
  )
  return job ? { jobId: job.id, state: job.state } : null
}

/**
 * Why a job has not started. An exclusive operation waits for the checkout lease before its job
 * exists (verify up to 10 minutes), so job list shows nothing yet: name what it waits behind.
 * @param ws - The checkout.
 * @param request - The request.
 * @param child - The child.
 * @returns Why a job has not started.
 */
export function pendingError(ws: Workspace, request: string, child: ChildProcess): ToolError {
  const holder = child.exitCode === null ? leaseHolder(join(ws.state, 'locks/workspace')) : null
  return holder === null
    ? new ToolError(
        'JOB_START_PENDING',
        'Job startup did not return within 10 seconds; inspect jobs (job list) before retrying.',
        { request, pid: child.pid },
        { retryable: true },
      )
    : new ToolError(
        'JOB_START_PENDING',
        `The job has not started within 10 seconds: it is waiting for the checkout lease, which ${holder}. It starts once that finishes, and job list shows it then; don't start a duplicate.`,
        { request, pid: child.pid, waitingBehind: holder },
        { retryable: true },
      )
}

define({
  name: 'job start',
  description:
    'Start a job-backed operation in a detached worker and return its job ID at once, its state queued while it waits for the checkout lease (job wait and job cancel take it then too). When this checkout already has a queued or running job of the same operation and input, it returns that job (alreadyStarted: true) instead of starting another, unless again is set. Use it for long runs (scenarios, verify), then job wait for the result (or job inspect to look in on it) instead of blocking on the run. Name the operation, quoted, and give its own command line after --, as you would to tools/dev: job start "scenario run" -- look_shots --out .tmp/shots -- --skip-to night (its first -- ends job start\'s arguments, a second is the operation\'s own). That is its one form: an operation named after -- instead is refused with the command written out. Or pass the operation\'s input as a JSON object: over MCP as input; on the CLI in an --input file, either job start\'s whole input, {"operation": "scenario run", "input": {"names": ["look_shots"]}}, or, with the operation named, its own input alone: job start "scenario run" --input FILE, FILE holding {"names": ["look_shots"]}. The input is checked against the operation\'s schema before the job starts. Each job\'s start also removes the slot pools of repositories nothing uses from ~/.cache/godot-cli/slots: those with no live holder or waiter whose recorded main checkout is gone. A pool that records no checkout and the shared gpu, memory and editor-ports pools stay, and a pruning failure never fails the job.',
  schema: z
    .object({
      operation: z
        .string()
        .optional()
        .describe(
          'Required: the operation to run, by its CLI name (for example "scenario run"), quoted on the CLI before --. A request without it is refused with the command written out in that form.',
        ),
      input: z
        .record(z.string(), z.unknown())
        .default({})
        .describe(
          'The operation\'s own input as a JSON object, validated by its schema before the job starts, such as {"names": ["look_shots"]} for scenario run. On the CLI it goes in the --input file: {"operation": "scenario run", "input": {"names": ["look_shots"]}}, or the inner object alone with the operation named. Default {}.',
        ),
      forward: z
        .array(z.string())
        .default([])
        .describe(
          "The operation's own command-line arguments, given after --: positionals, flags and its own -- with game arguments, parsed as godot-cli <operation> parses them and merged over input. Default none.",
        ),
      again: z
        .boolean()
        .default(false)
        .describe(
          'Start the job even when the same operation and input is already queued or running here. Default false: return that job instead.',
        ),
    })
    .strict(),
  positional: ['operation'],
  handler: async (ctx, given) => {
    const job = jobRequest(given.operation, given.input, given.forward)
    const same = given.again ? null : sameJob(ctx.ws, job)
    if (same !== null) return { version: 1, ...same, alreadyStarted: true }
    const { child, request, started } = await launchWorker({
      ws: ctx.ws,
      script: entryPointPath('workers/job'),
      request: job,
      env: ctx.env,
    })
    if (started === null) throw pendingError(ctx.ws, request, child)
    return started
  },
})
