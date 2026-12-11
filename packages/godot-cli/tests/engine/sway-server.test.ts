// The headless sway a drawn run asks for: its renderer follows the render.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { swayServer } from '../../src/engine/wayland-display.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it('a GPU run draws sway with its GLES renderer, a software one with pixman', () => {
  const bin = join(setup({}).ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'sway'), '#!/bin/sh\n')
  chmodSync(join(bin, 'sway'), 0o755)
  const renderers = (['gpu', 'software'] as const).map((render) => {
    const server = swayServer(render, { PATH: bin })
    server.close?.()
    return server.env['WLR_RENDERER']
  })
  expect(renderers).toEqual(['gles2', 'pixman'])
})
