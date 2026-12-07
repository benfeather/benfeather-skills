// The selftest's tally: each check a case of its verdict, and the command a check runs in the
// fixture.
import { join } from 'node:path'

import type { Result } from '@benfeather-skills/engine-runtime'

import { verdictData, verdictOf, type Case, type Verdict } from '../verdict/verdict.ts'

const cli = join(import.meta.dirname, '../cli.ts')
const childTimeoutMs = 900_000

/** What the checks use of the tally: where the fixture is, and how to run and record a check. */
export interface Checker {
  readonly root: string
  readonly record: (status: Status, name: string, detail?: string) => void
  readonly expect: (name: string, args: readonly string[], want: Expectation) => Result | null
}

export type Status = 'PASS' | 'FAIL' | 'SKIP'

/** What a check wants of a command's result. */
export interface Expectation {
  readonly ok: boolean
  readonly code?: string
  /** Text the result's JSON must hold. */
  readonly has?: readonly string[]
  /** Further checks on the result's data, each returning what is wrong or null. */
  readonly data?: (data: unknown) => string | null
}

/** A godot-dev command's output, as run in the fixture. */
export interface Output {
  readonly stdout: string
  readonly stderr: string
}

/** Runs godot-dev ARGS in the fixture at `root`. */
export type Run = (root: string, args: readonly string[]) => Output

function runCli(root: string, args: readonly string[]): Output {
  const child = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd: root,
    env: { ...process.env, GODOT_DEV_SELF: undefined },
    stdin: 'ignore',
    timeout: childTimeoutMs,
  })
  return { stdout: child.stdout.toString(), stderr: child.stderr.toString() }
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

  constructor(root: string, run: Run = runCli) {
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

  /** Runs godot-dev ARGS --json in the fixture and checks its result against `want`. */
  expect(name: string, args: readonly string[], want: Expectation): Result | null {
    const output = this.#run(this.root, ['--json', ...args])
    const result = lastJson(output.stdout)
    const wrong = problems(result, want)
    this.record(wrong.length > 0 ? 'FAIL' : 'PASS', name, wrong.join('; '))
    if (wrong.length > 0) this.lines.push(...failure(args, result, output))
    return result
  }

  /** The checks' verdict: nothing ran when every check was skipped. */
  verdict(): Verdict {
    return verdictOf({ noun: 'check', cases: this.cases })
  }

  /** The verdict and each check, as one JSON line. */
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

  /** The verdict first, then the fixture's note, then each check, as text. */
  text(fixture: string): string {
    const verdict = this.verdict()
    return [
      `${verdict.outcome === 'passed' ? 'PASS' : 'FAIL'} selftest: ${verdict.line}; ${this.skipped} skipped`,
      `fixture: ${fixture}`,
      ...this.lines,
    ].join('\n')
  }
}

/** The output's last line as a result, or null when it is no JSON. */
function lastJson(stdout: string): Result | null {
  try {
    return JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Result
  } catch {
    return null
  }
}

/** A failed check's command, and its error or output, indented under its verdict. */
function failure(args: readonly string[], result: Result | null, output: Output): string[] {
  const shown = result?.error ? `${result.error.code}: ${result.error.message}` : output.stdout
  const lines = `${shown}\n${output.stderr}`.trim().split('\n').slice(0, 14)
  return [`  $ godot-dev ${args.join(' ')}`, ...lines.map((line) => `  | ${line}`)]
}

function problems(result: Result | null, want: Expectation): string[] {
  if (result === null) return ['no JSON result']
  const text = JSON.stringify(result)
  const missing = (want.has ?? []).filter((part) => !text.includes(part))
  return [
    okProblem(result, want),
    codeProblem(result, want),
    ...missing.map((part) => `no ${JSON.stringify(part)}`),
    result.ok && want.data ? want.data(result.data) : null,
  ].filter((problem) => problem !== null)
}

function okProblem(result: Result, want: Expectation): string | null {
  return result.ok === want.ok ? null : `ok ${result.ok}, wanted ${want.ok}`
}

function codeProblem(result: Result, want: Expectation): string | null {
  if (want.code === undefined || result.error?.code === want.code) return null
  return `error ${result.error?.code ?? 'none'}, wanted ${want.code}`
}
