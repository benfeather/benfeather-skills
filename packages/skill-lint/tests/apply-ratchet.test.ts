import { describe, expect, it } from 'vitest'

import { applyRatchet } from '../src/apply-ratchet.ts'
import type { Finding } from '../src/finding.ts'
import { toRatchet } from '../src/to-ratchet.ts'

const finding = (subject: string, skill = 'audit-md'): Finding => ({
  skill,
  rule: 'model-names',
  subject,
  where: 'SKILL.md:3',
})

describe('applyRatchet', () => {
  it('lets through exactly the findings a recorded baseline lists', () => {
    const findings = [finding('Opus'), finding('Opus'), finding('Sonnet', 'grilling')]
    expect(applyRatchet(findings, toRatchet(findings))).toEqual({ unexpected: [], stale: [] })
  })

  it('fails a new violation', () => {
    const verdict = applyRatchet([finding('Opus'), finding('Haiku')], toRatchet([finding('Opus')]))
    expect(verdict.unexpected).toEqual([finding('Haiku')])
  })

  it('counts a subject listed once as covering one finding', () => {
    const verdict = applyRatchet([finding('Opus'), finding('Opus')], toRatchet([finding('Opus')]))
    expect(verdict.unexpected).toHaveLength(1)
  })

  it('fails an entry that no longer violates', () => {
    const verdict = applyRatchet([], { 'audit-md': { 'model-names': ['Opus'] } })
    expect(verdict.stale).toEqual([{ skill: 'audit-md', rule: 'model-names', subject: 'Opus' }])
  })
})
