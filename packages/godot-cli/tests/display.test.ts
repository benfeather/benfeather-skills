import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// withDisplay starts Xvfb by name, so a stand-in first on PATH plays it: one that prints a display
// number and waits, as Xvfb -displayfd does, or one that exits first.
import { afterEach, expect, test } from 'vitest'

import { vulkanDriver, withDisplay } from '../src/operations/visuals.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function standIn(script: string): Record<string, string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'display-'))
  cleanup.push(dir)
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin/Xvfb'), `#!/bin/sh\n${script}\n`)
  chmodSync(join(dir, 'bin/Xvfb'), 0o755)
  writeFileSync(join(dir, 'lvp.json'), '{}')
  return {
    PATH: `${join(dir, 'bin')}:${process.env['PATH']}`,
    GODOT_DEV_VULKAN_SOFTWARE: join(dir, 'lvp.json'),
  }
}

const signal = new AbortController().signal

test('a headless run gets its environment as it is', async () => {
  const env = { A: '1' }
  expect(await withDisplay('headless', env, signal, (given) => Promise.resolve(given))).toBe(env)
})

test('a drawn run plays on the display Xvfb gives, with the chosen Vulkan driver', async () => {
  const env = standIn('echo 99\nexec sleep 30')
  const given = await withDisplay('software', env, signal, (display) => Promise.resolve(display))
  expect(given).toMatchObject({
    DISPLAY: ':99',
    VK_ICD_FILENAMES: env['GODOT_DEV_VULKAN_SOFTWARE'],
    VK_DRIVER_FILES: env['GODOT_DEV_VULKAN_SOFTWARE'],
  })
  expect(given['WAYLAND_DISPLAY']).toBeUndefined()
})

test('an Xvfb that exits before it is ready fails the run', async () => {
  const env = standIn('exit 1')
  await expect(
    withDisplay('software', env, signal, () => Promise.resolve('played')),
  ).rejects.toThrow('Xvfb exited before becoming ready.')
})

test('a drawn run without Xvfb on PATH fails saying where it comes from', async () => {
  const env = { ...standIn('exit 1'), PATH: '/nonexistent' }
  await expect(
    withDisplay('software', env, signal, () => Promise.resolve('played')),
  ).rejects.toMatchObject({
    code: 'DISPLAY_UNAVAILABLE',
    message: expect.stringContaining('xorg-server') as unknown,
  })
})

test('a driver override that names no file fails with RENDERER_UNAVAILABLE', () => {
  expect(() => vulkanDriver('gpu', { GODOT_DEV_VULKAN_GPU: '/nonexistent/nvidia.json' })).toThrow(
    'No matching Vulkan ICD',
  )
})
