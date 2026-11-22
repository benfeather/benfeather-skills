// Each test takes engine slots and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's, and keeps loose runs' jobs in a cache of its own (XDG_CACHE_HOME).
import { isolateTests } from 'dev-runtime/testing'
import { afterAll, afterEach, beforeEach } from 'vitest'

delete process.env['GODOT_DEV_SLOTS_HELD']
delete process.env['GODOT_DEV_GPU_HELD']
delete process.env['GODOT_DEV_MEMORY_HELD']
delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
delete process.env['GODOT_DEV_SLOTS']
// The GPU lease at its size before #230, so no test reads the card.
process.env['GODOT_DEV_GPU_SLOTS'] = '2'

const isolation = isolateTests('blender-dev', ['GODOT_DEV_SLOTS_DIR', 'XDG_CACHE_HOME'])
beforeEach(isolation.fresh)
afterEach(isolation.clean)
afterAll(isolation.close)
