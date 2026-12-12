// doctor's Godot: GODOT when set, else the profile's executable on PATH.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { probeGodot } from '../../src/setup/runtime-probes.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

// A .0 release prints no patch number (4.8.stable), which reads as patch 0.
it.each([
  ['4.8.stable', '4.8.0'],
  ['4.8.1.stable', '4.8.1'],
  ['4.7.2.stable.official.abc123', '4.7.2'],
])(
  "without GODOT, doctor asks the profile's executable on PATH, reading %s as %s",
  async (printed, version) => {
    const f = setup({ 'project.godot': '[application]\n' })
    const bin = join(f.ws.root, '.tmp/bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'godot'), `#!/bin/sh\necho ${printed}\n`)
    chmodSync(join(bin, 'godot'), 0o755)
    const ctx = { ws: f.ws, env: { PATH: bin }, signal: new AbortController().signal }
    expect(await probeGodot(ctx, 'linux')).toMatchObject({ available: true, version })
  },
)
