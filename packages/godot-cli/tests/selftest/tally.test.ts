import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { cliRunner, Tally } from '../../src/selftest/tally.ts'

const passed = { version: 1, ok: true, operation: 'doctor', jobId: null, data: { shots: 2 } }
const failed = {
  ...passed,
  ok: false,
  data: null,
  error: { code: 'ENGINE_ERROR', message: 'boom', details: null, retryable: false },
}

/**
 * A tally whose commands print `stdout` (as their last line, after any progress) and `stderr`.
 * @param stdout - The stdout.
 * @param stderr - The stderr.
 * @returns A tally whose commands print `stdout`.
 */
function tallyOf(stdout: unknown, stderr = ''): Tally {
  const line = typeof stdout === 'string' ? stdout : JSON.stringify(stdout)
  return new Tally('/fixture', (_, args) => ({
    stdout: args.includes('--json') ? `progress\n${line}\n` : 'not JSON\n',
    stderr,
  }))
}

describe('Tally.expect', () => {
  it('passes a result that is everything the check wants, and returns it', () => {
    const tally = tallyOf(passed)
    const result = tally.expect('doctor reports', ['doctor'], {
      ok: true,
      has: ['"shots":2'],
      data: () => null,
    })
    expect(result).toEqual(passed)
    expect(tally.cases).toEqual([{ name: 'doctor reports', ok: true }])
    expect(tally.lines).toEqual(['PASS doctor reports'])
  })

  it('passes a failure with the error code the check wants', () => {
    const tally = tallyOf(failed)
    tally.expect('engine run fails', ['engine', 'run'], { ok: false, code: 'ENGINE_ERROR' })
    expect(tally.verdict().outcome).toBe('passed')
  })

  it.each([
    ['the wrong verdict', { ok: false }, 'ok true'],
    ['a missing error code', { ok: true, code: 'ENGINE_ERROR' }, 'error none'],
    ['missing text', { ok: true, has: ['"shots":3'] }, '"\\"shots\\":3"'],
    ['data the check rejects', { ok: true, data: () => 'too few shots' }, 'too few shots'],
  ])('fails %s, naming it', (_, want, named) => {
    const tally = tallyOf(passed)
    tally.expect('doctor reports', ['doctor'], want)
    expect(tally.verdict().outcome).toBe('failed')
    expect(tally.lines[0]).toMatch(/^FAIL doctor reports: /u)
    expect(tally.lines[0]).toContain(named)
  })

  it('names every problem a result has', () => {
    const tally = tallyOf(passed)
    tally.expect('doctor reports', ['doctor'], {
      ok: false,
      code: 'X',
      has: ['<first>', '<second>'],
    })
    expect(tally.lines[0]?.split('; ')).toHaveLength(4)
  })

  it('does not judge the data of a failed command', () => {
    const tally = tallyOf(failed)
    tally.expect('engine run fails', ['engine', 'run'], { ok: false, data: () => 'judged' })
    expect(tally.verdict().outcome).toBe('passed')
  })
})

describe("Tally.expect's failure lines", () => {
  it('fails output that ends in no JSON, under the command and what it printed', () => {
    const tally = tallyOf('Segmentation fault', 'core dumped')
    expect(tally.expect('import', ['import', '--force'], { ok: true })).toBeNull()
    expect(tally.lines.slice(0, 2)).toEqual([
      'FAIL import: no JSON result',
      '  $ godot-cli import --force',
    ])
    expect(tally.lines).toEqual(
      expect.arrayContaining(['  | Segmentation fault', '  | core dumped']),
    )
  })

  it("shows a failed command's error rather than its output", () => {
    const tally = tallyOf(failed)
    tally.expect('engine run passes', ['engine', 'run'], { ok: true })
    expect(tally.lines.slice(1)).toEqual(['  $ godot-cli engine run', '  | ENGINE_ERROR: boom'])
  })

  it('cuts a long failure short', () => {
    const tally = tallyOf('x', Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n'))
    tally.expect('import', ['import'], { ok: true })
    expect(tally.lines.length).toBeLessThan(20)
  })
})

describe('Tally reports', () => {
  function mixed(): Tally {
    const tally = tallyOf(passed)
    tally.expect('doctor reports', ['doctor'], { ok: true })
    tally.expect('doctor fails', ['doctor'], { ok: false })
    tally.record('SKIP', 'test (GUT)', 'no GUT')
    return tally
  }

  it('leads the text with the verdict and the fixture, then lists each check', () => {
    const lines = mixed().text('/tmp/fixture (removed)').split('\n')
    expect(lines[0]).toMatch(
      /^FAIL selftest: 1 of 2 checks passed; FAIL doctor fails; ok doctor reports; 1 skipped$/u,
    )
    expect(lines[1]).toContain('/tmp/fixture (removed)')
    expect(lines).toContain('SKIP test (GUT): no GUT')
  })

  it('passes the text and exits 0 when nothing failed', () => {
    const tally = tallyOf(passed)
    tally.expect('doctor reports', ['doctor'], { ok: true })
    tally.record('PASS', 'no files left')
    expect(tally.report(false, '/tmp/fixture')).toMatch(/^PASS selftest/u)
    expect(tally.lines).toContain('PASS no files left')
    expect(tally.status()).toBe(0)
  })

  it('exits 1 when a check failed, and reports JSON when asked', () => {
    const tally = mixed()
    expect(tally.status()).toBe(1)
    expect(JSON.parse(tally.report(true, '/tmp/fixture'))).toMatchObject({ ok: false })
  })

  it('gives JSON the same verdict, cases and checks', () => {
    const tally = mixed()
    expect(JSON.parse(tally.json())).toMatchObject({
      ok: false,
      verdict: { outcome: 'failed' },
      skipped: 1,
      checks: tally.lines,
    })
  })

  it('fails a selftest whose every check was skipped: nothing ran', () => {
    const tally = tallyOf(passed)
    tally.record('SKIP', 'test (GUT)', 'no GUT')
    expect(tally.verdict().outcome).toBe('nothing ran')
    expect(tally.text('/tmp/fixture')).toMatch(/^FAIL selftest: nothing ran; 1 skipped/u)
  })
})

it('runs this godot-cli in the fixture, which answers as it does outside any project', () => {
  const outside = mkdtempSync(join(tmpdir(), 'godot-cli-tally-'))
  try {
    const tally = new Tally(outside, cliRunner({ PATH: ownEnv()['PATH'] }))
    tally.expect('doctor reports', ['doctor'], { ok: false, code: 'WORKSPACE_NOT_FOUND' })
    expect(tally.lines).toEqual(['PASS doctor reports'])
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})
