import { describe, expect, it } from 'vitest'

import { parseFrontmatter } from '../src/parse-frontmatter.ts'

describe('parseFrontmatter', () => {
  it('reads name and description', () => {
    const text = '---\nname: audit-md\ndescription: "Audits. Use when asked."\n---\n\nBody'
    expect(parseFrontmatter(text)).toEqual({
      name: 'audit-md',
      description: 'Audits. Use when asked.',
    })
  })

  it.each([
    ['no file', undefined],
    ['no frontmatter', '# Title\n'],
    ['malformed YAML', '---\nname: [unclosed\n---\n'],
    ['a list instead of a map', '---\n- a\n---\n'],
  ])('reads %s as no fields', (_, text) => {
    expect(parseFrontmatter(text)).toEqual({})
  })

  it('reads disable-model-invocation only when it is a boolean', () => {
    expect(parseFrontmatter('---\nname: a\ndisable-model-invocation: true\n---\n')).toEqual({
      name: 'a',
      disableModelInvocation: true,
    })
    expect(parseFrontmatter('---\ndisable-model-invocation: "yes"\n---\n')).toEqual({})
  })

  it('drops a mistyped field and keeps the rest', () => {
    expect(parseFrontmatter('---\nname: 42\ndescription: Hi.\n---\n')).toEqual({
      description: 'Hi.',
    })
  })
})
