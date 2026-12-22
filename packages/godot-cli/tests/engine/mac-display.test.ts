// A drawn run on macOS, which has no private display: Godot draws in no window, so that it never
// takes the focus.
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { displayArgs, withDisplay, type DisplayOptions } from '../../src/engine/private-display.ts'
import { markProvidedDisplay, onProvidedDisplay } from '../../src/engine/provided-display.ts'
import { loadOperations } from '../../src/registry.ts'
import { drawnProject, setEnv } from '../support/drawn-project.ts'
import { onMac, testLimitMs } from '../support/fixtures.ts'
import { onPlatform } from '../support/platform.ts'

await loadOperations()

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

it('a GPU run gets a display that render run can provide', async () => {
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

// --embedded opens no window, and crashes without --debug
const windowless = expect.arrayContaining(['--embedded', '--debug']) as unknown

it('a drawn run opens no window on macOS, and a headless one is left as it is', async () => {
  const given = (platform: NodeJS.Platform, args: readonly string[]) =>
    onPlatform(platform, () => displayArgs(args, '4.7.2'))
  expect(await given('darwin', ['--path', '.'])).toEqual(windowless)
  // A --headless after Godot's -- is the script's own
  expect(await given('darwin', ['-s', 'a.gd', '--', '--headless'])).toEqual(windowless)
  expect(await given('darwin', ['--headless', '--path', '.'])).toEqual([])
  expect(await given('linux', ['--path', '.'])).toEqual([])
})

onMac(
  'engine run opens no window when it draws, on its own or inside render run',
  async () => {
    const f = drawnProject()
    const args = async (input: Readonly<Record<string, unknown>>) => {
      const forward = ['--path', '.', '-s', 'res://shows_display.gd']
      const result = await execute('engine run', { forward, ...input }, f.ws.root)
      expect(result.error).toBeNull()
      const { output } = z.looseObject({ output: z.string() }).parse(result.data)
      return /^args: (.*)$/mu.exec(output)?.[1]?.split(' ')
    }
    expect(await args({ render: 'gpu' })).toEqual(windowless)
    expect(await args({})).not.toContain('--embedded')
    setEnv({ DISPLAY: 'macos', GODOT_CLI_DISPLAY: 'macos' })
    expect(await args({})).toEqual(windowless)
  },
  testLimitMs,
)
