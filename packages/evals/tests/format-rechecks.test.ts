import { describe, expect, it } from 'vitest'

import { recheckLines } from '../src/format-rechecks.ts'
import type { Recheck } from '../src/rechecks.ts'

const WAS = 'a'.repeat(64)
const NOW = 'b'.repeat(64)

/** Two runs amended for a check and a script it runs, which changed one's result each way. */
const AMENDED: Recheck = {
  amendment: { from: WAS, checks: ['the spec is whole'], files: ['whole.py'] },
  runs: ['run-1', 'run-2'],
  unrecorded: 0,
  changed: [
    { run: 'run-1', check: 'the spec is whole', passed: true },
    { run: 'run-2', check: 'one issue', passed: false },
  ],
}

describe('recheckLines', () => {
  it('names both registrations, what changed in the checks and each changed result', () => {
    const [line] = recheckLines([AMENDED], NOW)
    for (const part of [WAS.slice(0, 8), NOW.slice(0, 8), '"the spec is whole"', 'whole.py']) {
      expect(line).toContain(part)
    }
    expect(line).toMatch(/run-1 now passes.*run-2 now fails/u)
  })

  it('tells runs replayed on the same checks from amended ones', () => {
    const [replayed, amended] = recheckLines([{ ...AMENDED, amendment: null }, AMENDED], NOW)
    expect(replayed).toMatch(/replayed/u)
    expect(amended).toMatch(/amended/u)
  })

  it('names the counts that changed, and what each finds now', () => {
    const amendment = { from: WAS, checks: [], files: [], counts: ['strayed'] }
    const changedCounts = [
      { run: 'run-1', count: 'strayed', happened: true },
      { run: 'run-2', count: 'opened verify', happened: null },
    ]
    const [line] = recheckLines([{ ...AMENDED, amendment, changedCounts }], NOW)
    expect(line).toContain('which changed count "strayed"')
    expect(line).toMatch(/run-1 now true for "strayed".*run-2 now unknown for "opened verify"/u)
  })

  it('says so when what the checks found before is unknown', () => {
    const unknown = { ...AMENDED, unrecorded: 2, changed: [] }
    expect(recheckLines([unknown], NOW)[0]).toMatch(/weren't recorded/u)
    expect(recheckLines([AMENDED], NOW)[0]).not.toMatch(/weren't recorded/u)
  })
})
