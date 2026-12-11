import { join } from 'node:path'

import { git, ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const fixture = useFixtures()

it("a staged gate given a file by its checkout path judges the tree's copy of it", async () => {
  const f = fixture({
    'godot-cli.json': JSON.stringify({ version: 1, devShell: 'none' }),
    'notes.md': '# Notes\n',
  })
  f.write('README.md', '# Fixture\n\nSee [the notes](missing.md).\n')
  git(f.ws.root, ['add', 'README.md'])
  const files = [join(f.ws.root, 'README.md')]
  const result = await inProcess(
    f.ws.root,
    'verify',
    { staged: true, noGodot: true, files },
    ownEnv(),
  )
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result)).toContain('missing.md')
})
