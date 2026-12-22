// `gui stop` on the user's own systemd; gui-scopes.test.ts has a stand-in for the rest.
import { ownEnv, scopeSupport } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { own } from '../src/gui-owned.ts'
import { stopGui } from '../src/gui-process.ts'
import { freePort, guiSession, ownedRecord } from './fake.ts'

it.skipIf(scopeSupport(ownEnv()) !== 'systemd')(
  "stops its supervisor's real scope, and what it holds, when Blender's pid is unknown",
  async () => {
    const s = guiSession('listen')
    const port = await freePort()
    const unit = `blender-cli-test-${process.pid}-${port}.scope`
    const scope = ['systemd-run', '--user', '--scope', '--quiet', `--unit=${unit}`]
    const held = Bun.spawn([...scope, 'sh', '-c', 'echo ready; exec sleep 300'], { stdout: 'pipe' })
    await held.stdout.getReader().read()
    const supervisor = Bun.spawn(['sleep', '300'])
    own(s.env, ownedRecord(port, supervisor.pid, { unit }))
    expect(await stopGui(s, port)).toMatchObject({ stopped: true })
    await held.exited
    expect(held.signalCode).toBe('SIGTERM')
  },
)
