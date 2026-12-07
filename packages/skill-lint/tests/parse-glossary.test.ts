import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { parseGlossary } from '../src/parse-glossary.ts'
import { FIXTURES } from './fixtures.ts'

describe('parseGlossary', () => {
  it('reads each defined term, not the bold words or avoided words around it', async () => {
    const text = await readFile(join(FIXTURES, 'GLOSSARY.md'), 'utf8')
    expect(parseGlossary(text)).toEqual(['Harness', 'North star'])
  })

  it('reads no terms from a missing glossary', () => {
    expect(parseGlossary('')).toEqual([])
  })

  it('ignores a bold word in a definition', () => {
    expect(parseGlossary('**Run**:\nA **Harness** session, start to end.')).toEqual(['Run'])
  })
})
