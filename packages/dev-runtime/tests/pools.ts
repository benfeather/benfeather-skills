// Each test takes engine slots and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's.
import { afterAll, afterEach, beforeEach } from 'vitest'

import { isolateTests } from '../src/testing.ts'

delete process.env['GODOT_DEV_SLOTS_HELD']
delete process.env['GODOT_DEV_GPU_HELD']
delete process.env['GODOT_DEV_MEMORY_HELD']
delete process.env['GODOT_DEV_SLOTS']
// The GPU lease at its size before #230, so no test reads the card.
process.env['GODOT_DEV_GPU_SLOTS'] = '2'

const isolation = isolateTests('dev-runtime', ['GODOT_DEV_SLOTS_DIR'])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
afterAll(isolation.close)
