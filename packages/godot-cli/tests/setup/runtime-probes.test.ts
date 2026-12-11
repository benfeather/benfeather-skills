// doctor's Godot: GODOT when set, else the profile's executable on PATH.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { probeGodot } from '../../src/setup/runtime-probes.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it("without GODOT, doctor asks the profile's executable on PATH for its version", async () => {
  const f = setup({ 'project.godot': '[application]\n' })
  const bin = join(f.ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'godot'), '#!/bin/sh\necho 4.9.1.stable.official\n')
  chmodSync(join(bin, 'godot'), 0o755)
  const ctx = { ws: f.ws, env: { PATH: bin }, signal: new AbortController().signal }
  expect(await probeGodot(ctx, 'linux')).toMatchObject({ available: true, version: '4.9.1' })
})
