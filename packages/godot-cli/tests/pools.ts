// Each test takes Godot slots and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's: a fake engine never queues behind a real run or a sibling test
// file's, nor a real run behind a test.
import { isolateTests } from 'dev-runtime/testing'
import { afterEach, beforeEach } from 'vitest'

delete process.env['GODOT_DEV_SLOTS_HELD']
delete process.env['GODOT_DEV_GPU_HELD']

const isolation = isolateTests('godot-dev', ['GODOT_DEV_SLOTS_DIR'])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
