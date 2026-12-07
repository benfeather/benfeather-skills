// Each test takes engine slots and the GPU lease in pools of its own (ENGINE_RUNTIME_STATE_DIR), never
// the machine's nor another test's, and keeps loose runs' jobs in a cache of its own (XDG_CACHE_HOME).
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { isolateTests } from '@benfeather-skills/engine-runtime/testing'
import { afterAll, afterEach, beforeEach } from 'vitest'

delete ownEnv()['ENGINE_RUNTIME_ADMISSION']
delete ownEnv()['GODOT_DEV_MEMORY_BUDGET_GB']
delete ownEnv()['GODOT_DEV_SLOTS']
// The GPU lease at its size before #230, so no test reads the card.
ownEnv()['GODOT_DEV_GPU_SLOTS'] = '2'

const isolation = isolateTests('blender-dev', ['ENGINE_RUNTIME_STATE_DIR', 'XDG_CACHE_HOME'])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
afterAll(isolation.close)
