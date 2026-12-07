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
