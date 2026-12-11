import { ownEnv } from '@benfeather-skills/engine-runtime'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from './fake-engine.ts'
import { restoreEnv } from './fixtures.ts'

await loadOperations()

/**
 * doctor's result on the checkout at `root`, with GODOT naming a fake engine there, as doctor fails
 * without a Godot. Importing it registers every operation, as `execute` needs.
 * @param root - The checkout.
 * @returns What doctor returned.
 */
export async function runDoctor(root: string): ReturnType<typeof execute> {
  const saved = ownEnv()['GODOT']
  ownEnv()['GODOT'] = fakeEngine(root)
  try {
    return await execute('doctor', {}, root)
  } finally {
    restoreEnv('GODOT', saved)
  }
}
