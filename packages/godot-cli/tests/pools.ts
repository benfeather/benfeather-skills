// Each test takes Godot slots and the GPU lease in pools of its own (GODOT_DEV_SLOTS_DIR), never
// the machine's nor another test's: a fake engine never queues behind a real run or a sibling test
// file's, nor a real run behind a test.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach } from 'vitest'

const scratch = join(tmpdir(), 'godot-dev-tests')
delete process.env['GODOT_DEV_SLOTS_HELD']
delete process.env['GODOT_DEV_GPU_HELD']

beforeEach(() => {
  mkdirSync(scratch, { recursive: true })
  process.env['GODOT_DEV_SLOTS_DIR'] = mkdtempSync(join(scratch, 'slots-'))
})
afterEach(() => {
  const pools = process.env['GODOT_DEV_SLOTS_DIR']
  if (pools !== undefined) rmSync(pools, { recursive: true, force: true })
})
