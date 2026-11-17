// The selftest's tally: each check's verdict, and the command a check runs in the fixture.
import { join } from 'node:path'

import type { Result } from './core/operations.ts'

const cli = join(import.meta.dirname, 'cli.ts')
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

export class Tally implements Checker {
  readonly lines: string[] = []
  readonly counts: Record<Status, number> = { PASS: 0, FAIL: 0, SKIP: 0 }

  readonly root: string

  constructor(root: string) {
    this.root = root
  }

  record(status: Status, name: string, detail = ''): void {
    this.counts[status] += 1
    this.lines.push(`${status} ${name}${detail === '' ? '' : `: ${detail}`}`)
  }

  /** Runs godot-dev ARGS --json in the fixture and checks its result against `want`. */
  expect(name: string, args: readonly string[], want: Expectation): Result | null {
    const child = Bun.spawnSync([process.execPath, cli, '--json', ...args], {
      cwd: this.root,
      env: { ...process.env, GODOT_DEV_SELF: undefined },
      stdin: 'ignore',
      timeout: childTimeoutMs,
    })
    const output = child.stdout.toString()
    let result: Result | null = null
    try {
      result = JSON.parse(output.trim().split('\n').at(-1) ?? '') as Result
    } catch {
      result = null
    }
    const wrong = problems(result, want)
    this.record(wrong.length > 0 ? 'FAIL' : 'PASS', name, wrong.join('; '))
    if (wrong.length > 0) {
      this.lines.push(`  $ godot-dev ${args.join(' ')}`)
      const shown = result?.error ? `${result.error.code}: ${result.error.message}` : output
      for (const line of `${shown}\n${child.stderr.toString()}`.trim().split('\n').slice(0, 14))
        this.lines.push(`  | ${line}`)
    }
    return result
  }
}

function problems(result: Result | null, want: Expectation): string[] {
  if (result === null) return ['no JSON result']
  const wrong: string[] = []
  if (result.ok !== want.ok) wrong.push(`ok ${result.ok}, wanted ${want.ok}`)
  if (want.code !== undefined && result.error?.code !== want.code)
    wrong.push(`error ${result.error?.code ?? 'none'}, wanted ${want.code}`)
  const text = JSON.stringify(result)
  for (const part of want.has ?? [])
    if (!text.includes(part)) wrong.push(`no ${JSON.stringify(part)}`)
  const more = result.ok && want.data ? want.data(result.data) : null
  if (more !== null) wrong.push(more)
  return wrong
}
