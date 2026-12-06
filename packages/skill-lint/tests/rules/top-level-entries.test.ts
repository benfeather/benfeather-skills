import { describe, expect, it } from 'vitest'

import { topLevelEntries } from '../../src/rules/top-level-entries.ts'
import { loadFixture, skillOf } from '../fixtures.ts'

describe('topLevelEntries', () => {
  it('flags stray files, stray folders and agent files other than the Codex policy', async () => {
    const findings = topLevelEntries(await loadFixture('top-level-entries', 'stray-entries'))
    expect(findings.map((finding) => finding.subject).toSorted()).toEqual([
      'agents/helper.yaml',
      'notes.md',
      'templates/release.md',
    ])
  })

  it('flags a file named after an allowed folder', () => {
    expect(topLevelEntries(skillOf({ 'SKILL.md': '', scripts: '' }))).toHaveLength(1)
  })
})
