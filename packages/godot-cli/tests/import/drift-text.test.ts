// How messages name a stale class cache's classes, and a long list of names.
import { expect, it } from 'vitest'

import { describeDrift } from '../../src/import/class-cache.ts'
import { firstNames } from '../../src/import/editor-owned.ts'

it('a cache that lists several classes at their old paths says so of them together', () => {
  const moved = (name: string) => ({ name, path: `game/${name}.gd`, cached: `old/${name}.gd` })
  expect(describeDrift({ removed: [], missing: [moved('Hive'), moved('Nest')] })).toBe(
    'lists Hive, Nest at their old path',
  )
})

it('a list past five names gives the first five and says there are more', () => {
  expect(firstNames(['a', 'b', 'c', 'd', 'e', 'f'])).toBe('a, b, c, d, e, ...')
})
