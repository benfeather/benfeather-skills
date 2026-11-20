import '../../src/registry.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
// Bun's vitest shim stubs no environment, so the cloud session's variable is set here and put back.
const remote = process.env['CLAUDE_CODE_REMOTE']
afterEach(() => {
  if (remote === undefined) delete process.env['CLAUDE_CODE_REMOTE']
  else process.env['CLAUDE_CODE_REMOTE'] = remote
  for (const f of fixtures.splice(0)) f.close()
})

// A checkout outside a cloud session, with the given pre-commit hook if any.
function repo(hook?: string): string {
  process.env['CLAUDE_CODE_REMOTE'] = ''
  const f = fixture()
  fixtures.push(f)
  if (hook !== undefined) {
    mkdirSync(join(f.ws.commonDir, 'hooks'), { recursive: true })
    writeFileSync(join(f.ws.commonDir, 'hooks/pre-commit'), hook)
  }
  return f.ws.root
}

it("hooks install keeps another installer's hook, warning when only a comment names the gate", async () => {
  const root = repo('#!/bin/sh\n# godot-dev verify\nexec lefthook run pre-commit\n')
  const data = (await execute('hooks install', {}, root)).data
  expect(data).toHaveProperty('preCommit.installed', false)
  expect(data).toHaveProperty(
    'preCommit.warning',
    expect.stringContaining('commits through this hook skip the gate'),
  )
})

it("hooks install keeps another installer's hook that runs the gate, without a warning", async () => {
  const root = repo('#!/bin/sh\nexec godot-dev verify --quiet --staged\n')
  expect((await execute('hooks install', {}, root)).data).toMatchObject({
    preCommit: {
      installed: false,
      kept: join(root, '.git/hooks/pre-commit'),
      reason: 'Another installer wrote it, and it runs the gate too.',
    },
  })
})

it('hooks install leaves a cloud session alone: the gate runs where its branch lands', async () => {
  const root = repo()
  process.env['CLAUDE_CODE_REMOTE'] = 'true'
  expect((await execute('hooks install', {}, root)).data).toEqual({
    installed: false,
    reason: 'Cloud session: the gate runs where its branch lands.',
  })
})
