import { expect, it } from 'vitest'

import { refuseOwnFlagsAfterDash } from '../../src/scenario/forwarded-flags.ts'

it('a seed flag given last after -- is refused, naming the value it still needs', () => {
  expect(() => {
    refuseOwnFlagsAfterDash({
      seedFlag: '--rng',
      outFlag: '--out',
      names: ['look'],
      forward: ['--rng'],
    })
  }).toThrow(/scenario run look --seed N\./u)
})
