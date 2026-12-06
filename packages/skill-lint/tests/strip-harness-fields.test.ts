import { describe, expect, it } from 'vitest'

import { stripHarnessFields } from '../src/strip-harness-fields.ts'

describe('stripHarnessFields', () => {
  it('drops each harness field and keeps the spec fields byte for byte', () => {
    const text =
      '---\nname: wrap-up\ndisable-model-invocation: true\ndescription: "Stops. Costs $1."\nargument-hint: >\n  [deadline]\n---\n\nBody'
    expect(stripHarnessFields(text)).toBe(
      '---\nname: wrap-up\ndescription: "Stops. Costs $1."\n---\n\nBody',
    )
  })

  it('keeps a field no harness defines, so skills-ref still rejects it', () => {
    const text = '---\nname: a\npriority: high\n---\n'
    expect(stripHarnessFields(text)).toBe(text)
  })

  it('leaves the body alone, even where it names a harness field', () => {
    const text = '---\nname: a\n---\n\nicon: crown\n'
    expect(stripHarnessFields(text)).toBe(text)
  })

  it('leaves text without frontmatter unchanged', () => {
    expect(stripHarnessFields('# Title\n')).toBe('# Title\n')
  })
})
