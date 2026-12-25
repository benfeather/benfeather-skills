import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { writePilot } from '../src/pilot-files.ts'
import { sampleSize } from '../src/pilot-sizes.ts'

/** What every pilot in a test's folder shares, unless the test says otherwise. */
const SAME = {
  registration: 'one',
  harness: 'claude',
  model: 'some-model',
  effort: 'medium',
  margin: 0.3,
  allTied: false,
}

let work = ''

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-pilot-sizes-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('the pilots beside one', () => {
  it('are those of the same fixture, model, effort and margin, itself included', async () => {
    const dir = join(work, 'beside')
    await mkdir(dir)
    const none = { ...SAME, condition: 'none', recommended: 8 }
    await writePilot(dir, none)
    await writePilot(dir, { ...none, condition: 'stale', registration: 'another' })
    await writePilot(dir, { ...none, condition: 'elsewhere', model: 'other-model' })
    await writePilot(dir, { ...none, condition: 'harder', effort: 'high' })
    await writePilot(dir, { ...none, condition: 'finer', margin: 0.1 })
    const { pilots } = await writePilot(dir, { ...none, condition: 'current', recommended: 36 })
    expect(pilots.map(({ condition }) => condition)).toEqual(['current', 'none'])
  })
})

describe('sampleSize', () => {
  const none = { condition: 'none', recommended: 8, allTied: false }
  const current = { condition: 'current', recommended: 36, allTied: false }

  it('is the larger size, with the condition that set it, in whichever order', () => {
    expect(sampleSize([none, current])).toEqual({ runs: 36, condition: 'current' })
    expect(sampleSize([current, none])).toEqual({ runs: 36, condition: 'current' })
  })

  it('passes over a pilot that measured nothing, and is none when all did', () => {
    const tied = { ...none, recommended: null, allTied: true }
    expect(sampleSize([tied, current])).toEqual({ runs: 36, condition: 'current' })
    expect(sampleSize([tied])).toBeNull()
  })
})
