// Each test takes engine slots and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's.
import { afterEach, beforeEach } from 'vitest'

import { isolateTests } from '../src/testing.ts'

delete process.env['GODOT_DEV_SLOTS_HELD']
delete process.env['GODOT_DEV_GPU_HELD']
delete process.env['GODOT_DEV_MEMORY_HELD']
delete process.env['GODOT_DEV_SLOTS']

const isolation = isolateTests('dev-runtime', ['GODOT_DEV_SLOTS_DIR'])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
