// Each test takes engine slots and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach } from 'vitest'

const scratch = join(tmpdir(), 'dev-runtime-tests')
delete process.env['GODOT_DEV_SLOTS_HELD']
delete process.env['GODOT_DEV_GPU_HELD']
delete process.env['GODOT_DEV_SLOTS']

beforeEach(() => {
  mkdirSync(scratch, { recursive: true })
  process.env['GODOT_DEV_SLOTS_DIR'] = mkdtempSync(join(scratch, 'slots-'))
})
afterEach(() => {
  const pools = process.env['GODOT_DEV_SLOTS_DIR']
  if (pools !== undefined) rmSync(pools, { recursive: true, force: true })
})
