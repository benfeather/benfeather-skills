// A pass's environment key: the .env files Bun loads, their keys' values and the listed variables.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { environmentKey } from '../../src/core/run-environment.ts'
import { fixture } from '../support/fixtures.ts'

const base = { NODE_ENV: 'development', GODOT: '/engine', CHECK_TEST_LIMIT: '999' }

it('a session variable or a per-run one leaves the key; a listed one or a loaded .env changes it', () => {
  const { ws } = fixture({ 'project.godot': '[application]\n', '.env': 'DEBUG_SPAWNS=1\n' })
  const key = (env: Readonly<Record<string, string>>) =>
    environmentKey(ws.root, { ...base, ...env })
  const first = key({ DEBUG_SPAWNS: '1', TERM_SESSION_ID: 'a', ENGINE_RUNTIME_JOB_DIR: '/jobs/a' })
  expect(key({ DEBUG_SPAWNS: '1', TERM_SESSION_ID: 'b', ENGINE_RUNTIME_JOB_DIR: '/jobs/b' })).toBe(
    first,
  )
  expect(key({ DEBUG_SPAWNS: '1', TERM_SESSION_ID: 'a', GODOT: '/other' })).not.toBe(first)
  expect(key({ DEBUG_SPAWNS: '1', GODOT_DEV_VULKAN_SOFTWARE: '1' })).not.toBe(first)
  // A key a .env file sets is in the key at its effective value.
  expect(key({ DEBUG_SPAWNS: '2' })).not.toBe(key({ DEBUG_SPAWNS: '1' }))
  // An inactive .env.production keys nothing; once NODE_ENV loads it, it does.
  const before = key({ DEBUG_SPAWNS: '1' })
  writeFileSync(join(ws.root, '.env.production'), 'CHECK_TEST_LIMIT=1\n')
  expect(key({ DEBUG_SPAWNS: '1' })).toBe(before)
  expect(key({ DEBUG_SPAWNS: '1', NODE_ENV: 'production' })).not.toBe(before)
  writeFileSync(join(ws.root, '.env'), 'DEBUG_SPAWNS=2\n')
  expect(key({ DEBUG_SPAWNS: '1' })).not.toBe(before)
})
