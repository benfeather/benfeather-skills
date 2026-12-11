// A check of GDScript run where there is none passes without starting the engine.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const setup = useFixtures()

it('check types and check scripts pass a checkout with no GDScript', async () => {
  const f = setup({ 'notes.md': '# Notes\n' })
  const env = { ...ownEnv(), GODOT: '/nonexistent/godot' }
  expect(await inProcess(f.ws.root, 'check types', {}, env)).toMatchObject({
    ok: true,
    data: { scripts: 0 },
  })
  expect(await inProcess(f.ws.root, 'check scripts', {}, env)).toMatchObject({
    ok: true,
    data: { scripts: 0, result: expect.stringContaining('no GDScript') },
  })
})
