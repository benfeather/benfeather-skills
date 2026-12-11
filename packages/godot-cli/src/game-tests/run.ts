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

import { ToolError, fullOutput, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { engine } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { runLines, type RunLines } from '../engine/run-output.ts'
import {
  capProblem,
  capWatch,
  overCap,
  printedVerdicts,
  runningTest,
  type RunningTest,
} from './cap.ts'
import { fileVerdict, parseJunit, type GateTestResult } from './junit.ts'
import { captureStacks } from './stacks.ts'

// The tests run through GUT's CLI (addons/gut/gut_cmdln.gd), all of a run's in one Godot process.
// GUT's JUnit export gives each test file's verdict, its test functions' seconds and each failed
// assertion; the process's exit, hang or leak at exit fails the run as a whole. A test that doesn't
// compile is named and the rest still run, so no compile error stops the process. A test function
// past the profile's tests.testBudget stops the run as a hang does (cap.ts).

/**
 * The seconds a run of `files` test files may take before its stacks are taken and it gets SIGSEGV:
 * CHECK_TEST_LIMIT, or 60 s for one file and 10 s for each other. A hung test function is caught
 * sooner by tests.testBudget, so this cap is for a hang outside one, and grows with the run rather
 * than stopping a wide one that is only slow.
 * @param files - The files.
 * @param env - The environment it runs under.
 * @returns The seconds a run of `files` test files may take before its stacks are taken and it gets
 *   SIGSEGV.
 */
export function testLimit(
  files: number,
  env: Readonly<Record<string, string | undefined>>,
): number {
  const set = env['CHECK_TEST_LIMIT']
  return set === undefined ? 60 + 10 * Math.max(0, files - 1) : Number(set)
}

/** GUT's folder, vendored in the project: its runner and what that loads run every test. */
export const gutAddon = 'addons/gut/'

/** GUT's command-line runner. */
const gutRunner = `${gutAddon}gut_cmdln.gd`

const keptTimeouts = 20
/**
 * Copies a hung test run's log, its stacks and backtrace and all, to .tmp/godot-cli/timeouts/,
 * which job retention leaves alone; the newest 20 copies stay. Returns the copy's path.
 * @param ctx - The operation's context.
 * @param name - The name.
 * @param log - The log file.
 * @returns The text.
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

/**
 * What a GUT run picks beyond its test files: the log lines `grep` matches, and only the test
 * functions whose names contain `testFunction`.
 */
export type GutPick = Readonly<{ grep?: RegExp | undefined; testFunction?: string | undefined }>

/** A GUT process's run of some test files. */
export interface GutRun {
  readonly results: readonly GateTestResult[]
  /** What failed the run as a whole: a hang, a leak at exit, an exit no failure explains. */
  readonly problem: string | undefined
  readonly exitCode: number
  readonly timedOut: boolean
  /** The process's seconds, its waits for memory and a Godot slot aside. */
  readonly seconds: number
  readonly log: string
  /** GUT's JUnit XML report, with each test function's seconds. */
  readonly junit: string
  readonly hasBacktrace: boolean
  readonly hasStacks: boolean
  /** A hung run's last lines and main thread's stack. */
  readonly backtrace?: string
  /** Where keepTimeoutLog copied a hung run's log. */
  readonly kept?: string
  /** The log's lines a grep matched, when the run was given one. */
  readonly lines?: RunLines
}

/** How a GUT process ended. */
interface GutEnd {
  readonly result: ProcessResult
  /** The run's log. */
  readonly log: string
  readonly text: string
  readonly stacks: string | undefined
  readonly junit: string
  readonly limit: number
  readonly started: number
  /** The test function that ran past the cap of one, which stopped the run. */
  readonly over: RunningTest | undefined
  readonly cap: number
}

/**
 * What fails the run as a whole, from how its process ended.
 * @param end - How it ended.
 * @param hasReport - Whether it has report.
 * @returns What fails the run as a whole, from how its process ended.
 */
function runProblem(end: Readonly<GutEnd>, hasReport: boolean): string | undefined {
  if (end.over !== undefined) return capProblem(end.over, end.cap)
  if (end.result.timedOut) return limitProblem(end)
  const leak = end.text
    .split('\n')
    .find((line) => /leaked at exit|still in use at exit/u.test(line))
  if (leak !== undefined) return leak.trim()
  if (!hasReport) return `Godot exited ${end.result.exitCode} with no GUT report`
  return undefined
}

/**
 * What fails a run its whole-run cap stopped: the cap, where GUT was, and that the SIGSEGV and its
 * backtrace are godot-cli's kill rather than an engine crash.
 * @param end - How it ended.
 * @returns What fails a run its whole-run cap stopped.
 */
function limitProblem(end: Readonly<GutEnd>): string {
  const running = runningTest(end.text)
  const where = running === undefined ? 'between test files' : `in ${running.name}`
  return `it reached the run's cap of ${end.limit} s (CHECK_TEST_LIMIT; by default 60 s and 10 s for each test file past the first) ${where}, so godot-cli took its stacks and killed it with SIGSEGV: the backtrace is that kill's, not an engine crash`
}

/**
 * A test file's verdict from the summary GUT printed for it: `passed` of its `ran` tests.
 * @param test - The test.
 * @param options - Its options.
 * @param options.ran - How many ran.
 * @param options.passed - The passed.
 * @param stop - The stop.
 * @returns A test file's verdict from the summary GUT printed for it.
 */
export function printedVerdict(
  test: string,
  { ran, passed }: Readonly<{ ran: number; passed: number }>,
  stop: string,
): GateTestResult {
  const failures =
    passed === ran
      ? []
      : [
          `${basename(test, '.gd')}: ${ran - passed} of its ${ran} tests failed ${stop}; see the log`,
        ]
  return { test, ok: passed === ran, ran, passed, seconds: 0, failures }
}

/**
 * The verdicts of a run godot-cli stopped, which wrote no report: at a test function past the cap
 * (`over`) or at the run's cap. Each file GUT printed a summary for keeps it; the one it was in and
 * those it never reached fail as such.
 * @param tests - The tests.
 * @param end - How it ended.
 * @returns The verdicts of a run godot-cli stopped, which wrote no report.
 */
function stoppedVerdicts(tests: readonly string[], end: Readonly<GutEnd>): GateTestResult[] {
  const printed = printedVerdicts(end.text)
  const running = end.over ?? runningTest(end.text)
  const stop =
    end.over === undefined
      ? "before the run's cap"
      : `before the run was stopped at ${end.over.name}`
  return tests.map((test) => {
    if (end.over?.file === test) return overCap(end.over, end.cap)
    const name = basename(test, '.gd')
    if (running?.file === test)
      return verdictFailure(test, `${name}: stopped by the run's cap in ${running.name}`)
    const counts = printed.get(test)
    if (counts !== undefined) return printedVerdict(test, counts, stop)
    return verdictFailure(test, `${name}: not reached ${stop}`)
  })
}

/**
 * A test file's failure with no test run.
 * @param test - The test.
 * @param failure - The failure.
 * @returns A test file's failure with no test run.
 */
function verdictFailure(test: string, failure: string): GateTestResult {
  return { test, ok: false, ran: 0, passed: 0, seconds: 0, failures: [failure] }
}

/**
 * Each test file's verdict: from the report, or from GUT's output when godot-cli stopped the run.
 * @param tests - The tests.
 * @param end - How it ended.
 * @param suites - The suites.
 * @param problem - The problem.
 * @returns Each test file's verdict.
 */
function verdicts(
  tests: readonly string[],
  end: Readonly<GutEnd>,
  suites: ReturnType<typeof parseJunit> | null,
  problem: string | undefined,
): GateTestResult[] {
  if (suites === null && (end.over !== undefined || end.result.timedOut))
    return stoppedVerdicts(tests, end)
  return tests.map((test) => fileVerdict(test, suites, end.text, problem))
}

/**
 * The run's verdicts from its report and how its process ended.
 * @param ctx - The operation's context.
 * @param tests - The tests.
 * @param end - How it ended.
 * @param grep - The grep.
 * @returns The run's verdicts from its report and how its process ended.
 */
function gutRun(
  ctx: Context,
  tests: readonly string[],
  end: Readonly<GutEnd>,
  grep: RegExp | undefined,
): GutRun {
  const { result, text, stacks, junit } = end
  const suites = existsSync(junit) ? parseJunit(readFileSync(junit, 'utf8'), text) : null
  const problem = runProblem(end, suites !== null)
  const results = verdicts(tests, end, suites, problem)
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
    log: end.log,
    junit,
    hasBacktrace: text.includes('Dumping the backtrace'),
    hasStacks: stacks !== undefined,
    ...(result.timedOut ? hung(ctx, end) : {}),
    ...(grep === undefined ? {} : { lines: runLines(text, grep) }),
  }
}

/**
 * A hung run's last lines and stacks, and where its log is kept beyond the job, named for the test
 * file it hung in.
 *
 * @param ctx - The operation's context.
 * @param end - How the run ended.
 * @returns The backtrace, and the kept log's path.
 */
function hung(ctx: Context, end: Readonly<GutEnd>): { backtrace: string; kept: string } {
  const backtrace = lastLines(end.text, end.stacks)
  const name = basename(runningTest(end.text)?.file ?? 'tests', '.gd')
  return { backtrace, kept: keepTimeoutLog(ctx, name, end.log) }
}

/**
 * GUT's CLI on the tests, writing its JUnit report to junit; given `testFunction`, only the test
 * functions whose names contain it run (GUT's -gunit_test_name).
 * @param project - The project.
 * @param tests - The tests.
 * @param junit - The junit.
 * @param testFunction - The test function.
 * @returns GUT's CLI on the tests, writing its JUnit report to junit.
 */
function gutArgs(
  project: string,
  tests: readonly string[],
  junit: string,
  testFunction: string | undefined,
): string[] {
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
    ...(testFunction === undefined ? [] : [`-gunit_test_name=${testFunction}`]),
  ]
}

/**
 * A hung run's last 25 lines of output and, when they were taken, its main thread's stack.
 * @param text - The text.
 * @param stacks - The stacks.
 * @returns A hung run's last 25 lines of output and, when they were taken, its main thread's stack.
 */
function lastLines(text: string, stacks: string | undefined): string {
  const output = text.trimEnd().split('\n').slice(-25).join('\n')
  const main = stacks?.match(/^Thread 1 [^\n]*\n(?:#[^\n]*\n?)+/mu)?.[0]
  return main === undefined ? output : `${output}\n\nMain thread when it hung:\n${main.trimEnd()}`
}

/**
 * Stops with GUT_MISSING unless the project vendors GUT's CLI.
 * @param ctx - The operation's context.
 */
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
 * crash handler can log a backtrace too, and the log is kept beyond the job. The tests' own output,
 * print() and all, goes to the log with GUT's; given `grep`, the run returns the log's lines it
 * matches, and given `testFunction`, GUT runs only the test functions whose names contain it.
 * @param ctx - The operation's context.
 * @param project - The project.
 * @param tests - The tests.
 * @param options - Its options.
 * @param options.log - The log file.
 * @param options.limit - The limit.
 * @param options.grep - The grep.
 * @param options.testFunction - The test function.
 * @returns The gut run.
 */
export async function runGut(
  ctx: Context,
  project: string,
  tests: readonly string[],
  { log, limit, grep, testFunction }: Readonly<{ log: string; limit: number } & GutPick>,
): Promise<GutRun> {
  const started = Date.now()
  const junit = log.replace(/(?:\.log)?$/u, '.junit.xml')
  let stacks: string | undefined
  const cap = config(ctx.ws).tests.testBudget
  const watch = capWatch(log, cap, limit)
  const result = await engine(ctx, gutArgs(project, tests, junit, testFunction), {
    log,
    timeoutMs: limit * 1000,
    timeoutSignal: 'SIGSEGV',
    beforeTimeout: async (pid) => {
      stacks = await captureStacks(pid, { env: ctx.env, root: ctx.ws.root })
    },
    maxOutput: 1000000,
    deadline: watch.deadline,
  })
  // Godot holds the log open until it exits, so the stacks go in after it.
  if (stacks !== undefined) appendFileSync(log, `\n${stacksHeading}\n${stacks}\n`)
  const text = fullOutput(result)
  const end = {
    result,
    log,
    text,
    stacks,
    junit,
    limit,
    started,
    over: watch.over(),
    cap,
  }
  return gutRun(ctx, tests, end, grep)
}
