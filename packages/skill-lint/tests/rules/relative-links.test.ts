import { describe, expect, it } from 'vitest'

import { relativeLinks } from '../../src/rules/relative-links.ts'
import { loadFixture, skillOf } from '../fixtures.ts'

describe('relativeLinks', () => {
  it('flags missing files, missing anchored files, reference definitions and links out of the skill', async () => {
    const findings = relativeLinks(await loadFixture('relative-links', 'broken-links'))
    expect(findings.map((finding) => finding.subject).toSorted()).toEqual(
      [
        'SKILL.md -> ../clean-skill/SKILL.md',
        'SKILL.md -> assets/gone.md#top',
        'SKILL.md -> references/missing.md',
        'SKILL.md -> scripts/missing.sh',
      ].toSorted(),
    )
  })

  it('reports the line a broken link sits on', () => {
    const skill = skillOf({ 'SKILL.md': 'intro\n\n[x](missing.md)' })
    expect(relativeLinks(skill)[0]?.where).toBe('SKILL.md:3')
  })

  it('resolves links from a nested file against that file', () => {
    const skill = skillOf({
      'SKILL.md': '[guide](references/guide.md)',
      'references/guide.md': '[back](../SKILL.md) [sibling](./guide.md)',
    })
    expect(relativeLinks(skill)).toEqual([])
  })

  it('ignores URLs, absolute paths and in-page anchors', () => {
    const skill = skillOf({
      'SKILL.md': '[a](https://x.dev) [b](mailto:a@b.c) [c](/etc/hosts) [d](#usage)',
    })
    expect(relativeLinks(skill)).toEqual([])
  })
})
