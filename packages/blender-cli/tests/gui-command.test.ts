import { join } from 'node:path'

import { expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { dispatchGui } from '../src/gui-command.ts'
import { freePort, guiSession } from './fake.ts'

it('gui stop on a port with no session it started closes nothing', async () => {
  const s = guiSession('listen')
  const port = await freePort()
  await expect(
    dispatchGui({ kind: 'gui stop', port }, 5, s, checkout(s.cwd)),
  ).resolves.toMatchObject({ stopped: false, port })
})

it('gui starts a session on its port, opening the file it names, and reuses it', async () => {
  const s = { ...guiSession('listen'), platform: 'linux' as const }
  const port = await freePort()
  try {
    await expect(
      dispatchGui({ kind: 'gui', port, file: 'scene.blend' }, 20, s, checkout(s.cwd)),
    ).resolves.toMatchObject({ state: 'ready', port, file: join(s.cwd, 'scene.blend') })
    await expect(dispatchGui({ kind: 'gui', port }, 20, s, checkout(s.cwd))).resolves.toMatchObject(
      { state: 'ready', port, reused: true },
    )
  } finally {
    await dispatchGui({ kind: 'gui stop', port }, 5, s, checkout(s.cwd))
  }
})
