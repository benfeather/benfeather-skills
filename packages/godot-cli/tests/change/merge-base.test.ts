// Change sets since a ref: telling two histories that share nothing from git failing to compare them.
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { refusal, repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it } from 'vitest'

import { changeSet } from '../../src/change/change-set.ts'

it('since a ref to a branch sharing no history with it is refused, naming both and the fix', () => {
  const r = repo()
  r.git(['switch', '-q', '--orphan', 'stray'])
  r.write('stray.txt', 'stray\n')
  r.commit('Stray')
  r.git(['switch', '-q', 'main'])
  const error = refusal(() => changeSet(r.ws, { kind: 'since', ref: 'HEAD', to: 'stray' }))
  expect(error.code).toBe('INVALID_ARGUMENT')
  expect(error.message).toMatch(/stray.*HEAD.*no history.*; name/u)
})

it('since a ref sharing no history with HEAD is refused, as with a to, naming the ref', () => {
  const r = repo()
  r.git(['switch', '-q', '--orphan', 'stray'])
  r.write('stray.txt', 'stray\n')
  r.commit('Stray')
  r.git(['switch', '-q', 'main'])
  const error = refusal(() => changeSet(r.ws, { kind: 'since', ref: 'stray' }))
  expect(error.code).toBe('INVALID_ARGUMENT')
  expect(error.message).toMatch(/HEAD.*stray.*no history.*; name/u)
})

it('since a ref whose merge base git fails to find keeps git’s error rather than saying no history', () => {
  const r = repo({ 'base.txt': 'base\n' })
  const lost = r.git(['rev-parse', 'HEAD'])
  r.git(['switch', '-qc', 'feature'])
  r.write('feature.txt', 'feature\n')
  r.commit('Feature')
  r.git(['switch', '-q', 'main'])
  r.write('main.txt', 'main\n')
  r.commit('Main moves on')
  rmSync(
    join(
      r.ws.root,
      r.git(['rev-parse', '--git-path', `objects/${lost.slice(0, 2)}/${lost.slice(2)}`]),
    ),
  )
  const error = refusal(() => changeSet(r.ws, { kind: 'since', ref: 'main', to: 'feature' }))
  expect(error.code).toBe('GIT_FAILED')
  expect(error.message).toContain(`could not parse commit ${lost}`)
  expect(error.message).not.toMatch(/no history/u)
})
