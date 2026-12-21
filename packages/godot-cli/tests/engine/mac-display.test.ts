// A drawn run on macOS, which has no private display: it draws on the Mac's own.
import { expect, it } from 'vitest'

import { withDisplay, type DisplayOptions } from '../../src/engine/private-display.ts'
import { markProvidedDisplay, onProvidedDisplay } from '../../src/engine/provided-display.ts'
import { onPlatform } from '../support/platform.ts'

const env = { PATH: '/nonexistent' }
const { signal } = new AbortController()

/**
 * The environment a run drawn on macOS with `options` gets.
 * @param options - Its options, over a GPU render's.
 * @returns The environment.
 */
const drawn = (options: Partial<DisplayOptions> = {}) =>
  onPlatform('darwin', () =>
    withDisplay({ render: 'gpu', env, signal, ...options }, (given) => Promise.resolve(given)),
  )

it("a GPU run draws on the Mac's own display, which render run can provide", async () => {
  const given = await drawn()
  expect(given['PATH']).toBe(env.PATH)
  expect(onProvidedDisplay(markProvidedDisplay(given))).toBe(true)
})

it('a software or Wayland run is refused, as macOS has neither', async () => {
  await expect(drawn({ render: 'software' })).rejects.toMatchObject({
    code: 'RENDERER_UNAVAILABLE',
  })
  await expect(drawn({ display: 'wayland' })).rejects.toMatchObject({ code: 'DISPLAY_UNAVAILABLE' })
})
