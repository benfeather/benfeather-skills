// Each test takes engine slots, memory and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's: a fake engine never queues behind a real run or a sibling test
// file's, nor a real run behind a test.
import { isolateTests } from 'dev-runtime/testing'
import { afterAll, afterEach, beforeEach } from 'vitest'

// A run of the suite inside an admission (a godot-dev job's gate) must not hand it to the tests.
delete process.env['DEV_RUNTIME_ADMISSION']
delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
// The GPU lease at its size before #230, so no test reads the card.
process.env['GODOT_DEV_GPU_SLOTS'] = '2'
// Fake engines need no room: a busy machine under the floor would fail them LOW_MEMORY (#92). The
// tests of the floor itself unset it.
process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = '0'

const isolation = isolateTests('godot-dev', ['GODOT_DEV_SLOTS_DIR'])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
afterAll(isolation.close)
