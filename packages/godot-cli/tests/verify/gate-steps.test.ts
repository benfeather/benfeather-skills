// The gate's steps: a staged gate proves the checkout's times onto its tree only when Godot runs.
import { utimesSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import type { StepResult } from '../../src/verify/step-cases.ts'
import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()
const past = new Date('2001-02-03T04:05:06Z')

// Fails once the tree's same.md has taken the checkout's time, which only the carry gives it.
const extension = `import { defineVerifyStep, run } from "godot-dev";
defineVerifyStep({
  name: "own times",
  when: ["*.md"],
  run: (ctx) =>
    run(["sh", "-c", 'test "$(stat -c %Y same.md)" != ${past.getTime() / 1000}'], {
      cwd: ctx.ws.root,
      env: ctx.env,
    }),
});
`

it('a staged gate that runs no Godot step leaves the tree its own times, comparing nothing', async () => {
  const { f, env } = passCheckout(fixture)
  f.write('.gitignore', '.tmp/\nnode_modules/\n')
  f.write('extension.ts', extension)
  f.write(
    'godot-dev.json',
    '{ "version": 1, "devShell": "none", "extensions": ["extension.ts"] }\n',
  )
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Extension'])
  f.write('same.md', '# Same\n')
  utimesSync(join(f.ws.root, 'same.md'), past, past)
  git(f.ws.root, ['add', 'same.md'])
  const result = await inProcess(f.ws.root, 'verify', { staged: true, fresh: true }, env)
  const data = result.data as { steps?: StepResult[] } | null
  expect(result.error).toBeNull()
  expect(data?.steps?.find(({ step }) => step === 'own times')).toMatchObject({ ok: true })
})
