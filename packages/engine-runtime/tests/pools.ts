// Each test takes engine slots and the GPU lease in pools of its own (ENGINE_RUNTIME_STATE_DIR), and
// reads a machine config of its own (XDG_CONFIG_HOME), never the machine's nor another test's.
import { afterAll, afterEach, beforeEach, vi } from 'vitest'

import { ownEnv } from '../src/own-env.ts'
import type * as Namespace from '../src/pid-namespace.ts'
import { isolateTests } from '../src/testing.ts'

// Where no pid namespace can be read (macOS), this process stands in one of its own, so the
// suite's records carry one, as on Linux, and a record from another reads as foreign there too.
// Its child processes read none, and their records stay observable from either side.
vi.mock('../src/pid-namespace.ts', async (original) => {
  const actual = await original<typeof Namespace>()
  return { ...actual, pidNamespace: () => actual.pidNamespace() || '0:0' }
})

delete ownEnv()['ENGINE_RUNTIME_ADMISSION']
delete ownEnv()['ENGINE_RUNTIME_SLOTS']
// The GPU lease at its size before #230, so no test reads the card.
ownEnv()['ENGINE_RUNTIME_GPU_SLOTS'] = '2'

const isolation = isolateTests('engine-runtime', ['ENGINE_RUNTIME_STATE_DIR', 'XDG_CONFIG_HOME'])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
afterAll(isolation.close)
