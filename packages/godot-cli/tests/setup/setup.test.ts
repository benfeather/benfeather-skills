import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { fakes } from '../support/fakes.ts'
import { defined, fixture, inNamespace } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

await loadOperations()

const fixtures: { close: () => void }[] = []
// Bun's vitest shim stubs no environment, so the cloud session's variable is set here and put back.
const remote = ownEnv()['CLAUDE_CODE_REMOTE']
afterEach(() => {
  if (remote === undefined) delete ownEnv()['CLAUDE_CODE_REMOTE']
  else ownEnv()['CLAUDE_CODE_REMOTE'] = remote
  for (const f of fixtures.splice(0)) f.close()
})

// A checkout outside a cloud session, with the given pre-commit hook if any.
function repo(hook?: string): string {
  ownEnv()['CLAUDE_CODE_REMOTE'] = ''
  const f = fixture()
  fixtures.push(f)
  if (hook !== undefined) {
    mkdirSync(join(f.ws.commonDir, 'hooks'), { recursive: true })
    writeFileSync(join(f.ws.commonDir, 'hooks/pre-commit'), hook)
  }
  return f.ws.root
}

it("hooks install keeps another installer's hook, warning when only a comment names the gate", async () => {
  const root = repo('#!/bin/sh\n# godot-cli verify\nexec lefthook run pre-commit\n')
  const data = (await execute('hooks install', {}, root)).data
  expect(data).toHaveProperty('preCommit.installed', false)
  expect(data).toHaveProperty(
    'preCommit.warning',
    expect.stringContaining('commits through this hook skip the gate'),
  )
})

it("hooks install keeps another installer's hook that runs the gate, without a warning", async () => {
  const root = repo('#!/bin/sh\nexec godot-cli verify --quiet --staged\n')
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
  ownEnv()['CLAUDE_CODE_REMOTE'] = 'true'
  expect((await execute('hooks install', {}, root)).data).toEqual({
    installed: false,
    reason: 'Cloud session: the gate runs where its branch lands.',
  })
})

// A fresh checkout whose Bun lockfile is binary and whose LFS pull fails, with a fake bun and
// git-lfs that note each call; returns where bun's calls go and the environment that runs them.
function freshCheckout() {
  const f = fixture({
    '.gitattributes': '*.glb filter=lfs diff=lfs merge=lfs -text\n',
    'bun.lockb': 'binary lockfile',
    'package.json': '{}',
    'project.godot': 'config_version=5\n',
  })
  fixtures.push(f)
  const fake = fakes()
  fixtures.push(fake)
  const sh = defined(Bun.which('sh'), 'sh')
  const calls = join(fake.dir, 'bun.log')
  writeFileSync(join(fake.bin, 'bun'), `#!${sh}\necho "$*" >>${calls}\n`)
  writeFileSync(join(fake.bin, 'git-lfs'), `#!${sh}\necho 'lfs: network down' >&2\nexit 1\n`)
  for (const tool of ['bun', 'git-lfs']) chmodSync(join(fake.bin, tool), 0o755)
  const env = fake.env({
    CLAUDE_CODE_REMOTE: 'true',
    PATH: `${fake.bin}:${defined(fake.env()['PATH'], 'PATH')}`,
  })
  return { root: f.ws.root, calls, env }
}

inNamespace(
  'setup installs packages from a binary bun.lockb, before an LFS pull that can fail',
  async () => {
    const { root, calls, env } = freshCheckout()
    const result = await inProcess(root, 'setup', {}, env)
    expect(result.error?.message).toContain('git exited')
    expect(existsSync(calls)).toBe(true)
    expect(readFileSync(calls, 'utf8')).toContain('install --frozen-lockfile')
  },
)

inNamespace(
  "setup allows the checkout's direnv, pulls its LFS files, and names what its import changed beyond the cache",
  async () => {
    const f = fixture({
      '.envrc': 'use flake\n',
      '.gitattributes': '*.glb filter=lfs diff=lfs merge=lfs -text\n',
      'project.godot': 'config_version=5\n',
      'art/a.png': 'png',
      'art/a.png.import': '[remap]\ndest_files=["res://art/a.res"]\n',
    })
    fixtures.push(f)
    const fake = fakes()
    fixtures.push(fake)
    const sh = defined(Bun.which('sh'), 'sh')
    const calls = join(fake.dir, 'calls.log')
    for (const tool of ['direnv', 'git-lfs']) {
      writeFileSync(join(fake.bin, tool), `#!${sh}\necho "${tool} $*" >>${calls}\n`)
      chmodSync(join(fake.bin, tool), 0o755)
    }
    const env = fake.env({
      CLAUDE_CODE_REMOTE: 'true',
      GODOT: fakeEngine(f.ws.root),
      PATH: `${fake.bin}:${defined(fake.env()['PATH'], 'PATH')}`,
    })
    const result = await inProcess(f.ws.root, 'setup', {}, env)
    expect(result.error).toBeNull()
    expect(readFileSync(calls, 'utf8')).toMatch(
      /^direnv allow \.\ngit-lfs install --local\ngit-lfs pull\n$/u,
    )
    expect(result.data).toMatchObject({ alsoChanged: ['art/a.res'] })
  },
)
