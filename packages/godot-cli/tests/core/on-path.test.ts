import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { onPath } from '../../src/core/on-path.ts'

it("finds a program on the environment's PATH, and none in an environment without one", () => {
  const sh = onPath('sh', ownEnv())
  expect(sh).toMatch(/\/sh$/u)
  expect(onPath('sh', {})).toBeNull()
})
