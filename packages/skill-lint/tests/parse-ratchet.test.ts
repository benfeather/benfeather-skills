import { describe, expect, it } from 'vitest'

import { parseRatchet } from '../src/parse-ratchet.ts'

describe('parseRatchet', () => {
  it('reads empty text as an empty allowlist', () => {
    expect(parseRatchet('  \n')).toEqual({})
  })

  it('reads entries by skill and rule', () => {
    expect(parseRatchet('{"audit-md": {"spec": ["bad field"]}}')).toEqual({
      'audit-md': { spec: ['bad field'] },
    })
  })

  it.each(['{', '{"audit-md": {"no-such-rule": []}}', '{"audit-md": {"spec": "bad field"}}'])(
    'rejects %s as a bad ratchet',
    (text) => {
      expect(() => parseRatchet(text)).toThrow(expect.objectContaining({ reason: 'bad-ratchet' }))
    },
  )
})
