// Each test takes engine slots and the GPU lease in pools of its own (ENGINE_RUNTIME_STATE_DIR), reads
// a machine config of its own (XDG_CONFIG_HOME), never the machine's nor another test's, and keeps
// loose runs' jobs in a cache of its own (XDG_CACHE_HOME).
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { isolateTests } from '@benfeather-skills/engine-runtime/testing'
import { afterAll, afterEach, beforeEach } from 'vitest'

delete ownEnv()['ENGINE_RUNTIME_ADMISSION']
delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
delete ownEnv()['ENGINE_RUNTIME_SLOTS']
// The GPU lease at its size before #230, so no test reads the card.
ownEnv()['ENGINE_RUNTIME_GPU_SLOTS'] = '2'

const isolation = isolateTests('blender-cli', [
  'ENGINE_RUNTIME_STATE_DIR',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
afterAll(isolation.close)
