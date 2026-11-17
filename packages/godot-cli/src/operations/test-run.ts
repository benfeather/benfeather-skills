import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { basename, join } from 'node:path'

import { config } from '../core/config.ts'
import { ToolError } from '../core/context.ts'
import { engine } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { fullOutput, type ProcessResult } from '../core/process.ts'
import { captureStacks } from '../core/stacks.ts'
import { capProblem, capWatch, overCap, type RunningTest } from './test-cap.ts'
import { fileVerdict, parseJunit, type GateTestResult } from './test-junit.ts'

// The tests run through GUT's CLI (addons/gut/gut_cmdln.gd), all of a run's in one Godot process.
// GUT's JUnit export gives each test file's verdict, its test functions' seconds and each failed
// assertion; the process's exit, hang or leak at exit fails the run as a whole. A test that doesn't
// compile is named and the rest still run, so no compile error stops the process. A test function
// past the profile's tests.testBudget stops the run as a hang does (test-cap.ts).

/**
 * The seconds a test run may take before its stacks are taken and it gets SIGSEGV: twice a test
 * function's 30 s cap, for a suite whose tests take milliseconds, and inside the Bash tool's 120 s
 * default with the class cache's import before it.
 */
export function testLimit(): number {
  return Number(process.env['CHECK_TEST_LIMIT'] ?? 60)
}

/** GUT's command-line runner, vendored in the project. */
const gutRunner = 'addons/gut/gut_cmdln.gd'

const keptTimeouts = 20
/**
 * Copies a hung test run's log, its stacks and backtrace and all, to .tmp/godot-dev/timeouts/,
 * which job retention leaves alone; the newest 20 copies stay. Returns the copy's path.
 */
function keepTimeoutLog(ctx: Context, name: string, log: string): string {
  const directory = join(ctx.ws.state, 'timeouts')
  mkdirSync(directory, { recursive: true })
  const stamp = new Date().toISOString().replaceAll(/[:.]/gu, '-')
  const kept = join(directory, `${name}-${stamp}.log`)
  copyFileSync(log, kept)
  const old = readdirSync(directory)
    .filter((file) => file.endsWith('.log'))
    .map((file) => ({ path: join(directory, file), time: statSync(join(directory, file)).mtimeMs }))
    .toSorted((a, b) => b.time - a.time)
    .slice(keptTimeouts)
  for (const { path } of old) rmSync(path, { force: true })
  return kept
}

export const stacksHeading =
  '==== Stacks of the hung process, taken at the limit before SIGSEGV ===='

/** A GUT process's run of some test files. */
export interface GutRun {
  readonly results: readonly GateTestResult[]
  /** What failed the run as a whole: a hang, a leak at exit, an exit no failure explains. */
  readonly problem: string | undefined
  readonly exitCode: number
  readonly timedOut: boolean
  /** The process's seconds, its wait for a Godot slot aside. */
  readonly seconds: number
  readonly log: string | null
  /** GUT's JUnit XML report, with each test function's seconds. */
  readonly junit: string
  readonly hasBacktrace: boolean
  readonly hasStacks: boolean
  /** A hung run's last lines and main thread's stack. */
  readonly backtrace?: string
  /** Where keepTimeoutLog copied a hung run's log. */
  readonly kept?: string
}

/** How a GUT process ended. */
interface GutEnd {
  readonly result: ProcessResult
  readonly text: string
  readonly stacks: string | undefined
  readonly junit: string
  readonly limit: number
  readonly started: number
  /** The test function that ran past the cap of one, which stopped the run. */
  readonly over: RunningTest | undefined
  readonly cap: number
}

/** What fails the run as a whole, from how its process ended. */
function runProblem(end: Readonly<GutEnd>, hasReport: boolean): string | undefined {
  if (end.over !== undefined) return capProblem(end.over, end.cap)
  if (end.result.timedOut) return `timed out after ${end.limit} s`
  const leak = end.text
    .split('\n')
    .find((line) => /leaked at exit|still in use at exit/u.test(line))
  if (leak !== undefined) return leak.trim()
  if (!hasReport) return `Godot exited ${end.result.exitCode} with no GUT report`
  return undefined
}

/** The run's verdicts from its report and how its process ended. */
function gutRun(ctx: Context, tests: readonly string[], end: Readonly<GutEnd>): GutRun {
  const { result, text, stacks, junit } = end
  const suites = existsSync(junit) ? parseJunit(readFileSync(junit, 'utf8')) : null
  const problem = runProblem(end, suites !== null)
  // A run stopped at a test function past the cap wrote no report: the other files have no verdict.
  const reason =
    end.over === undefined ? problem : `no verdict, as the run was stopped at ${end.over.name}`
  const results = tests.map((test) =>
    test === end.over?.file ? overCap(end.over, end.cap) : fileVerdict(test, suites, text, reason),
  )
  const unexplained =
    problem === undefined && result.exitCode !== 0 && results.every((r) => r.ok)
      ? `Godot exited ${result.exitCode} though every test passed`
      : undefined
  return {
    results,
    problem: problem ?? unexplained,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    // Time spent queued for a Godot slot is not the run's.
    seconds: Math.round((Date.now() - end.started - (result.slotWaitMs ?? 0)) / 100) / 10,
    log: result.log,
    junit,
    hasBacktrace: text.includes('Dumping the backtrace'),
    hasStacks: stacks !== undefined,
    ...(result.timedOut ? hung(ctx, tests, end) : {}),
  }
}

/** A hung run's last lines and stacks, and where its log is kept beyond the job. */
function hung(
  ctx: Context,
  tests: readonly string[],
  end: Readonly<GutEnd>,
): { backtrace: string; kept?: string } {
  const backtrace = lastLines(end.text, end.stacks)
  const log = end.result.log
  if (log === null || log === '') return { backtrace }
  return { backtrace, kept: keepTimeoutLog(ctx, basename(tests[0] ?? 'tests', '.gd'), log) }
}

/** GUT's CLI on the tests, writing its JUnit report to junit. */
function gutArgs(project: string, tests: readonly string[], junit: string): string[] {
  return [
    '--headless',
    '--path',
    project,
    '-s',
    `res://${gutRunner}`,
    '-gconfig=',
    '-gdisable_colors',
    '-gexit',
    `-gtest=${tests.map((test) => `res://${test}`).join(',')}`,
    `-gjunit_xml_file=${junit}`,
  ]
}

/** A hung run's last 25 lines of output and, when they were taken, its main thread's stack. */
function lastLines(text: string, stacks: string | undefined): string {
  const output = text.trimEnd().split('\n').slice(-25).join('\n')
  const main = stacks?.match(/^Thread 1 [^\n]*\n(?:#[^\n]*\n?)+/mu)?.[0]
  return main === undefined ? output : `${output}\n\nMain thread when it hung:\n${main.trimEnd()}`
}

/** Stops with GUT_MISSING unless the project vendors GUT's CLI. */
export function requireGut(ctx: Context): void {
  if (!existsSync(join(ctx.ws.root, gutRunner)))
    throw new ToolError(
      'GUT_MISSING',
      `The tests run through GUT, and ${gutRunner} is missing: vendor GUT in addons/gut/.`,
    )
}

/**
 * Runs the test files through GUT's CLI in one headless Godot process, in their order. Past `limit`
 * seconds, or when one test function runs past the profile's tests.testBudget, its stacks are taken
 * (gdb's every thread, see captureStacks) and appended to its log, then it gets SIGSEGV, so Godot's
 * crash handler can log a backtrace too, and the log is kept beyond the job.
 */
export async function runGut(
  ctx: Context,
  project: string,
  tests: readonly string[],
  { log, limit }: Readonly<{ log: string; limit: number }>,
): Promise<GutRun> {
  const started = Date.now()
  const junit = log.replace(/(?:\.log)?$/u, '.junit.xml')
  let stacks: string | undefined
  const cap = config(ctx.ws).tests.testBudget
  const watch = capWatch(log, cap, limit)
  const result = await engine(ctx.ws, gutArgs(project, tests, junit), {
    env: ctx.env,
    signal: ctx.signal,
    log,
    timeoutMs: limit * 1000,
    timeoutSignal: 'SIGSEGV',
    beforeTimeout: async (pid) => {
      stacks = await captureStacks(pid, ctx.env, ctx.ws.root)
    },
    maxOutput: 1000000,
    deadline: watch.deadline,
  })
  // Godot holds the log open until it exits, so the stacks go in after it.
  if (stacks !== undefined) appendFileSync(log, `\n${stacksHeading}\n${stacks}\n`)
  const text = fullOutput(result)
  return gutRun(ctx, tests, {
    result,
    text,
    stacks,
    junit,
    limit,
    started,
    over: watch.over(),
    cap,
  })
}
