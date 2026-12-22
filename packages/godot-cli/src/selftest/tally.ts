// The selftest's tally: each check a case of its verdict, and the command a check runs in the
// fixture.
import type { Result } from '@benfeather-skills/engine-runtime'

import { entryPointPath } from '../entry-point.ts'
import { verdictData, verdictOf, type Case, type Verdict } from '../verdict/verdict.ts'

const cli = entryPointPath('cli')
const childTimeoutMs = 900_000

/** What the checks use of the tally: where the fixture is, and how to run and record a check. */
export interface Checker {
  readonly root: string
  readonly record: (status: Status, name: string, detail?: string) => void
  readonly expect: <D>(
    name: string,
    args: readonly string[],
    want: Expectation<D>,
  ) => Promise<Result | null>
}

export type Status = 'PASS' | 'FAIL' | 'SKIP'

/** What a check wants of a command's result, whose data the command returns as a D. */
export interface Expectation<D = unknown> {
  readonly ok: boolean
  readonly code?: string
  /** Text the result's JSON must hold. */
  readonly has?: readonly string[]
  /** Further checks on the result's data, each returning what is wrong or null. */
  readonly data?: (data: D) => string | null
}

/** A godot-cli command's output, as run in the fixture. */
export interface Output {
  readonly stdout: string
  readonly stderr: string
}

/** Runs godot-cli ARGS in the fixture at `root`. */
export type Run = (root: string, args: readonly string[]) => Promise<Output>

/**
 * Runs this godot-cli in the fixture, in an environment of its own.
 *
 * @param env - The environment, less GODOT_CLI_SELF, which would run another godot-cli.
 * @returns How to run godot-cli ARGS in the fixture at a root.
 */
export const cliRunner =
  (env: Readonly<NodeJS.ProcessEnv>): Run =>
  async (root, args) => {
    const child = Bun.spawn([process.execPath, cli, ...args], {
      cwd: root,
      env: { ...env, GODOT_CLI_SELF: undefined },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: childTimeoutMs,
    })
    const [stdout, stderr] = await Promise.all([child.stdout.text(), child.stderr.text()])
    return { stdout, stderr }
  }

/**
 * The checks so far, a case each that ran and a count of those skipped, and one line each, with a
 * failure's command and output.
 */
export class Tally implements Checker {
  readonly lines: string[] = []
  readonly cases: Case[] = []
  skipped = 0

  readonly root: string
  readonly #run: Run

  constructor(root: string, run: Run) {
    this.root = root
    this.#run = run
  }

  record(status: Status, name: string, detail = ''): void {
    if (status === 'SKIP') this.skipped += 1
    else
      this.cases.push(
        status === 'PASS' ? { name, ok: true } : { name, ok: false, failure: { point: detail } },
      )
    this.lines.push(`${status} ${name}${detail === '' ? '' : `: ${detail}`}`)
  }

  /**
   * Runs godot-cli ARGS --json in the fixture and checks its result against `want`.
   * @param name - The name.
   * @param args - The arguments.
   * @param want - The want.
   * @returns The result, or none.
   */
  async expect<D>(
    name: string,
    args: readonly string[],
    want: Expectation<D>,
  ): Promise<Result | null> {
    const output = await this.#run(this.root, ['--json', ...args])
    const result = lastJson(output.stdout)
    const wrong = problems(result, want)
    this.record(wrong.length > 0 ? 'FAIL' : 'PASS', name, wrong.join('; '))
    if (wrong.length > 0) this.lines.push(...failure(args, result, output))
    return result
  }

  /**
   * Adds another tally's checks after this one's.
   * @param other - The tally.
   */
  add(other: Readonly<Tally>): void {
    this.lines.push(...other.lines)
    this.cases.push(...other.cases)
    this.skipped += other.skipped
  }

  /**
   * The checks' verdict: nothing ran when every check was skipped.
   * @returns The checks' verdict.
   */
  verdict(): Verdict {
    return verdictOf({ noun: 'check', cases: this.cases })
  }

  /**
   * The exit status: 0 when the checks passed, else 1.
   * @returns The exit status.
   */
  status(): number {
    return this.verdict().outcome === 'passed' ? 0 : 1
  }

  /**
   * The report, as one JSON line or as text under the fixture's note.
   * @param json - Whether json.
   * @param fixture - The fixture.
   * @returns The report, as one JSON line or as text under the fixture's note.
   */
  report(json: boolean, fixture: string): string {
    return json ? this.json() : this.text(fixture)
  }

  /**
   * The verdict and each check, as one JSON line.
   * @returns The verdict and each check, as one JSON line.
   */
  json(): string {
    const verdict = this.verdict()
    return JSON.stringify({
      version: 1,
      ok: verdict.outcome === 'passed',
      ...verdictData(verdict, this.cases),
      skipped: this.skipped,
      checks: this.lines,
    })
  }

  /**
   * The verdict first, then the fixture's note, then each check, as text.
   * @param fixture - The fixture.
   * @returns The verdict first, then the fixture's note, then each check, as text.
   */
  text(fixture: string): string {
    const verdict = this.verdict()
    return [
      `${verdict.outcome === 'passed' ? 'PASS' : 'FAIL'} selftest: ${verdict.line}; ${this.skipped} skipped`,
      `fixture: ${fixture}`,
      ...this.lines,
    ].join('\n')
  }
}

/**
 * The output's last line as a result, or null when it is no JSON.
 * @param stdout - The stdout.
 * @returns The output's last line as a result, or null when it is no JSON.
 */
function lastJson(stdout: string): Result | null {
  try {
    const trimmed = stdout.trim()
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- godot-cli's own --json result line
    return JSON.parse(trimmed.slice(trimmed.lastIndexOf('\n') + 1)) as Result
  } catch {
    return null
  }
}

/**
 * A failed check's command, and its error or output, indented under its verdict.
 * @param args - The arguments.
 * @param result - The result.
 * @param output - The output.
 * @returns A failed check's command, and its error or output, indented under its verdict.
 */
function failure(args: readonly string[], result: Result | null, output: Output): string[] {
  const shown = result?.error ? `${result.error.code}: ${result.error.message}` : output.stdout
  const lines = `${shown}\n${output.stderr}`.trim().split('\n').slice(0, 14)
  return [`  $ godot-cli ${args.join(' ')}`, ...lines.map((line) => `  | ${line}`)]
}

function problems<D>(result: Result | null, want: Expectation<D>): string[] {
  if (result === null) return ['no JSON result']
  const text = JSON.stringify(result)
  const missing = (want.has ?? []).filter((part) => !text.includes(part))
  return [
    okProblem(result, want),
    codeProblem(result, want),
    ...missing.map((part) => `no ${JSON.stringify(part)}`),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the data of the command the check ran, which names its shape
    result.ok && want.data ? want.data(result.data as D) : null,
  ].filter((problem) => problem !== null)
}

function okProblem(result: Result, want: Pick<Expectation, 'ok'>): string | null {
  return result.ok === want.ok ? null : `ok ${result.ok}, wanted ${want.ok}`
}

function codeProblem(result: Result, want: Pick<Expectation, 'code'>): string | null {
  if (want.code === undefined || result.error?.code === want.code) return null
  return `error ${result.error?.code ?? 'none'}, wanted ${want.code}`
}
