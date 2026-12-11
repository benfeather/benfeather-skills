// A contact sheet's captions, drawn by a stand-in magick that logs what it was asked.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import type { Context } from '../../src/core/operations.ts'
import { contactSheet } from '../../src/engine/visuals.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it('a sheet asked for names captions an unlabelled image by its file, and a labelled one by its label', async () => {
  const f = setup({})
  const bin = join(f.ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  const asked = join(f.ws.root, '.tmp/magick.log')
  writeFileSync(
    join(bin, 'magick'),
    `#!/bin/sh\necho "$*" >> '${asked}'\nfor last; do :; done\n: > "\${last#PNG24:}"\n`,
  )
  chmodSync(join(bin, 'magick'), 0o755)
  for (const name of ['shot.png', 'other.png']) f.write(`.tmp/${name}`, 'png')
  const ctx: Context = {
    ws: f.ws,
    env: { PATH: bin, CONTACT_SHEET_FONT: 'mono.ttf' },
    signal: new AbortController().signal,
    job: new Job(f.ws, 'image sheet', {}),
  }
  await contactSheet(ctx, {
    out: join(f.ws.root, '.tmp/sheet.png'),
    overwrite: false,
    images: [join(f.ws.root, '.tmp/shot.png'), `${join(f.ws.root, '.tmp/other.png')}=dawn`],
    names: true,
    native: false,
    columns: 2,
  })
  const log = readFileSync(asked, 'utf8')
  expect(log).toContain(' shot.png ')
  expect(log).toContain(' dawn ')
})
