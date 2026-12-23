// Each test takes engine slots, memory and the GPU lease in pools of its own (ENGINE_RUNTIME_STATE_DIR),
// reads a machine config of its own (XDG_CONFIG_HOME), never the machine's nor another test's, and
// keeps loose runs' jobs in a cache of its own (XDG_CACHE_HOME): a fake engine never queues behind a
// real run or a sibling test file's, nor a real run behind a test.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { isolateTests } from '@benfeather-skills/engine-runtime/testing'
import { afterAll, afterEach, beforeEach, expect } from 'vitest'

import { testFileVariable } from './leftovers.ts'

// What a leftover process was started by (support/leftovers.ts).
ownEnv()[testFileVariable] = expect.getState().testPath

// A run of the suite inside an admission (a godot-cli job's gate) must not hand it to the tests.
delete ownEnv()['ENGINE_RUNTIME_ADMISSION']
delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
delete ownEnv()['ENGINE_RUNTIME_SLOTS']
// The GPU lease at its size before #230, so no test reads the card.
ownEnv()['ENGINE_RUNTIME_GPU_SLOTS'] = '2'
// Fake engines need no room: a busy machine under the floor would fail them LOW_MEMORY (#92). The
// tests of the floor itself unset it.
ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] = '0'

const isolation = isolateTests('godot-cli', [
  'ENGINE_RUNTIME_STATE_DIR',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
afterAll(isolation.close)
