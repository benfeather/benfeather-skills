// The scratch a test run's result names: only one a test wrote to.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { scratchWritten } from '../../src/game-tests/scratch.ts'
import { useFolders } from '../support/temp-folders.ts'

const folder = useFolders('scratch-')

it('names a scratch folder a test wrote to, in a shard of its own too, and no other', () => {
  const missing = join(folder(), 'scratch')
  expect(scratchWritten(missing)).toEqual({})
  const scratch = folder()
  mkdirSync(join(scratch, 'shard-1'))
  writeFileSync(join(scratch, 'shard-1', '.gdignore'), '')
  expect(scratchWritten(scratch)).toEqual({})
  writeFileSync(join(scratch, 'shard-1', 'probe.txt'), 'probe\n')
  expect(scratchWritten(scratch)).toEqual({ scratch })
})
