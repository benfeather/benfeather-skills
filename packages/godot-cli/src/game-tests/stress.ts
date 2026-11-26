import { basename } from 'node:path'

import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { inEngineProject, importCacheNote, ensureImportCache } from '../engine/godot.ts'
import { verdictLine } from '../verdict/verdict-line.ts'
import { requireVerdict, verdictData, verdictOf, type Case } from '../verdict/verdict.ts'
import type { GateTestResult } from './junit.ts'
import { runGut, testLimit } from './run.ts'
import { selectTests } from './select.ts'
import { testRun } from './test-cases.ts'

const stressInput = z
  .object({
    name: z
      .string()
      .describe(
        'The test to repeat: its file name with or without _test.gd (snapshot_buffer), or its path under tests/.',
      ),
    copies: z.coerce
      .number()
      .int()
      .min(1)
      .max(256)
      .default(8)
      .describe('How many copies of the test to run at once. Default 8.'),
    load: z
      .boolean()
      .default(false)
      .describe(
        'Also run every other test once beside the copies, in one GUT process. Default false: the copies alone.',
      ),
    limit: z.coerce
      .number()
      .positive()
      .optional()
      .describe(
        "Seconds before a copy's stacks are logged and it gets SIGSEGV. Default: CHECK_TEST_LIMIT, or 60 (test's limit for one file; the other tests beside the copies get 10 s more for each); a test function past its 30 s cap (tests.testBudget) stops the copy sooner.",
      ),
  })
  .strict()

interface StressCopy {
  readonly copy: number
  readonly ok: boolean
  readonly exitCode: number
  readonly seconds: number
  readonly timedOut: boolean
  readonly backtrace: boolean
  readonly stacks: boolean
  readonly log: string | null
}

/** Whether a copy was killed at the limit or left stacks or a backtrace, after its exit. */
function stressMarks(c: StressCopy): string {
  return `${c.timedOut ? ', killed at the limit' : ''}${c.stacks ? ', its stacks in its log' : ''}${c.backtrace ? ', backtrace in its log' : ''}`
}

function stressLine(name: string, c: StressCopy): string {
  return `${name}_${c.copy}: exit ${c.exitCode} after ${c.seconds} s${stressMarks(c)}`
}

/** A copy as a case of the stress run's verdict, a failed one with how it ended and its log. */
function copyCase(name: string, c: StressCopy): Case {
  const copy = `${name}_${c.copy}`
  if (c.ok) return { name: copy, ok: true, seconds: c.seconds }
  return {
    name: copy,
    ok: false,
    seconds: c.seconds,
    failure: { point: `exit ${c.exitCode}${stressMarks(c)}`, text: `log: ${c.log ?? 'none'}` },
  }
}

/** Runs the copy numbered `index + 1` of the test. */
async function stressCopy(
  ctx: Context,
  project: string,
  { test, index, limit }: Readonly<{ test: string; index: number; limit: number }>,
): Promise<StressCopy> {
  const log = jobOf(ctx).log(`stress_${basename(test, '.gd')}_${index + 1}`)
  const r = await runGut(ctx, project, [test], { log, limit })
  return {
    copy: index + 1,
    ok: verdictOf(testRun([test], r)).outcome === 'passed',
    exitCode: r.exitCode,
    seconds: r.seconds,
    timedOut: r.timedOut,
    backtrace: r.hasBacktrace,
    stacks: r.hasStacks,
    log: r.log,
  }
}

/** Runs every other test once beside the copies, in one GUT process, for the load. */
async function background(
  ctx: Context,
  project: string,
  others: readonly string[],
  limit: number,
): Promise<readonly GateTestResult[]> {
  if (others.length === 0) return []
  return (await runGut(ctx, project, others, { log: jobOf(ctx).log('stress_others'), limit }))
    .results
}

async function stressTest(
  ctx: Context,
  input: Readonly<z.output<typeof stressInput>>,
): Promise<unknown> {
  const test = present(selectTests(ctx, [input.name])[0], 'the selected test')
  localPath(ctx.ws, test, true)
  const limit = input.limit ?? testLimit(1)
  const others = input.load ? selectTests(ctx, []).filter((t) => t !== test) : []
  const importCache = await ensureImportCache(ctx)
  const name = basename(test, '.gd')
  return inEngineProject(ctx, 'stress_project', async (project) => {
    // Every copy and every other test start together: the load is the point.
    const [copies, loaded] = await Promise.all([
      Promise.all(
        Array.from({ length: input.copies }, (_, i) =>
          stressCopy(ctx, project, { test, index: i, limit }),
        ),
      ),
      background(ctx, project, others, input.limit ?? testLimit(others.length)),
    ])
    const cases = copies.map((c) => copyCase(name, c))
    const backtraces = copies.filter((c) => c.backtrace || c.stacks).map((c) => c.log)
    const verdict = requireVerdict({ noun: 'run', cases }, 'STRESS_FAILED', {
      note: importCacheNote(importCache).trim(),
      details: { test, limit, copies, backtraces },
    })
    return {
      ...verdictData(verdict, cases),
      test,
      limit,
      copies,
      backtraces,
      ...(input.load
        ? { others: loaded.map(({ test, ok, seconds }) => ({ test, ok, seconds })) }
        : {}),
      ...(importCache ? { importCache } : {}),
    }
  })
}

define({
  name: 'test stress',
  description:
    "Run many copies of one GUT test file at once, each a GUT process of its own, optionally beside every other test, each killed at the limit with the stacks of all its threads in its log. Use it for a test that hangs or flakes only under load. Each copy takes a slot of the machine's Godot pool, so copies past the free slots wait their turn rather than all start at once.",
  schema: stressInput,
  positional: ['name'],
  job: true,
  readsMarkdown: false,
  needs: { memory: true },
  exclusive: true,
  dev: true,
  handler: stressTest,
  text: (data) => {
    const { test, copies, backtraces } = data as {
      test: string
      copies: StressCopy[]
      backtraces: string[]
    }
    const name = basename(test, '.gd')
    return [
      ...copies.map((c) => stressLine(name, c)),
      ...backtraces.map((log) => `Stacks or backtrace (it hung or crashed): ${log}`),
      verdictLine({ ok: true, data, error: null }) ?? '',
    ].join('\n')
  },
})
