import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { writeAgentShell } from '../src/agent-shell.ts'
import { STUB_GH } from './harness-fixtures.ts'

let root = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'evals-shell-path-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('writeAgentShell for a parent with no PATH', () => {
  it('puts only the stubs on PATH, with no empty entry to search the current folder', async () => {
    const home = join(root, 'no-path')
    const { env } = await writeAgentShell(home, { bin: join(STUB_GH, 'bin'), vars: {} }, undefined)
    const entries = env['PATH']?.split(':') ?? []
    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) expect(entry.startsWith(home)).toBe(true)
  })

  it('sets no PATH when there are no stubs either', async () => {
    const { env } = await writeAgentShell(
      join(root, 'no-stubs'),
      { bin: undefined, vars: {} },
      undefined,
    )
    expect(env['PATH']).toBeUndefined()
  })
})
