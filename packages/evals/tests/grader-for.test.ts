import { describe, expect, it } from 'vitest'

import {
  askedGraderFor,
  graderFor,
  HARNESSES,
  leanGrader,
  namedGrader,
} from '../src/harnesses/all.ts'

describe('graderFor', () => {
  it('grades each harness’s runs with a model none of its tiers runs', () => {
    for (const [name, harness] of HARNESSES) {
      const grader = graderFor(name)
      expect(Object.values(harness.models)).not.toContain(grader.models.standard)
    }
  })

  it('refuses runs from a harness it doesn’t know', () => {
    expect(() => graderFor('unknown')).toThrow(expect.objectContaining({ reason: 'bad-run' }))
  })
})

describe('askedGraderFor', () => {
  it('is the runs’ default grader in its lean call, with the prompt cache a second ask reads', () => {
    const request = { prompt: '', model: 'some-model', effort: 'medium' } as const
    for (const name of HARNESSES.keys()) {
      const [asked, judging] = [askedGraderFor(name), leanGrader(graderFor(name))]
      expect(asked.models.standard).toBe(graderFor(name).models.standard)
      expect(asked.command(request)).toEqual(judging?.command(request))
      expect(judging?.env).toHaveProperty('DISABLE_PROMPT_CACHING')
      expect(asked.env).not.toHaveProperty('DISABLE_PROMPT_CACHING')
    }
  })
})

describe('namedGrader', () => {
  it('judges on the named harness and model', () => {
    const grader = namedGrader('codex:some-model')
    expect(grader?.name).toBe('codex')
    expect(grader?.models.standard).toBe('some-model')
  })

  it('gives a named Claude grader a grader’s settings, as the default one has', () => {
    const named = namedGrader('claude:some-model')
    expect(named?.models.standard).toBe('some-model')
    expect(named?.home.files).toEqual(graderFor('claude').home.files)
    expect(named?.home.files).toEqual(graderFor('codex').home.files)
    expect(named?.home.files).not.toEqual(HARNESSES.get('claude')?.home.files)
  })

  it.each(['codex', 'codex:', 'unknown:some-model', ''])('refuses %j', (name) => {
    expect(namedGrader(name)).toBeUndefined()
  })
})
