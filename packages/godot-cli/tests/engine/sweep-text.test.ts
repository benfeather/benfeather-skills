// What seed sweep prints of a sweep that stood: its tally, then each shard's log and summaries.
import { expect, it } from 'vitest'

import { operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined } from '../support/fixtures.ts'

await loadOperations()

it("a sweep's text names each shard's log, or none, and the summaries it logged", () => {
  const text = defined(operations.get('seed sweep')?.text)
  const data = {
    verdict: { line: '4 of 4 seeds passed' },
    shards: [
      { log: null, summaries: null },
      { log: '/jobs/a/shard.log', summaries: ['Sweep: 2 seeds, 0 failed'] },
    ],
  }
  expect(text(data)).toBe(
    '4 of 4 seeds passed\nlog: none\nlog: /jobs/a/shard.log\nSweep: 2 seeds, 0 failed',
  )
})
