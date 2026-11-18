// Each test takes engine slots and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's, and keeps loose runs' jobs in a cache of its own (XDG_CACHE_HOME).
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach } from 'vitest'

const scratch = join(tmpdir(), 'blender-dev-tests')
delete process.env['GODOT_DEV_SLOTS_HELD']
delete process.env['GODOT_DEV_GPU_HELD']
delete process.env['GODOT_DEV_SLOTS']

beforeEach(() => {
  mkdirSync(scratch, { recursive: true })
  process.env['GODOT_DEV_SLOTS_DIR'] = mkdtempSync(join(scratch, 'slots-'))
  process.env['XDG_CACHE_HOME'] = mkdtempSync(join(scratch, 'cache-'))
})
afterEach(() => {
  for (const key of ['GODOT_DEV_SLOTS_DIR', 'XDG_CACHE_HOME']) {
    const dir = process.env[key]
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }
})
