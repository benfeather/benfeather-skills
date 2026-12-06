import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// withDisplay starts Xvfb by name, so a stand-in first on PATH plays it: one that prints a display
// number and waits, as Xvfb -displayfd does, or one that exits first.
import { afterEach, expect, it } from 'vitest'

import { withDisplay } from '../../src/engine/private-display.ts'
import { vulkanDriver } from '../../src/engine/visuals.ts'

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

it('a headless run gets its environment as it is', async () => {
  const env = { A: '1' }
  expect(await withDisplay('headless', env, signal, (given) => Promise.resolve(given))).toBe(env)
})

it('a drawn run plays on the display Xvfb gives, with the chosen Vulkan driver', async () => {
  const env = standIn('echo 99\nexec sleep 30')
  const given = await withDisplay('software', env, signal, (display) => Promise.resolve(display))
  expect(given).toMatchObject({
    DISPLAY: ':99',
    VK_ICD_FILENAMES: env['GODOT_DEV_VULKAN_SOFTWARE'],
    VK_DRIVER_FILES: env['GODOT_DEV_VULKAN_SOFTWARE'],
  })
  expect(given['WAYLAND_DISPLAY']).toBeUndefined()
})

it('an Xvfb that exits before it is ready fails the run', async () => {
  const env = standIn('exit 1')
  await expect(
    withDisplay('software', env, signal, () => Promise.resolve('played')),
  ).rejects.toThrow('Xvfb exited before becoming ready.')
})

it('a drawn run without Xvfb on PATH fails saying where it comes from', async () => {
  const env = { ...standIn('exit 1'), PATH: '/nonexistent' }
  await expect(
    withDisplay('software', env, signal, () => Promise.resolve('played')),
  ).rejects.toMatchObject({
    code: 'DISPLAY_UNAVAILABLE',
    message: expect.stringContaining('xorg-server') as unknown,
  })
})

it('a driver override that names no file fails with RENDERER_UNAVAILABLE', () => {
  expect(() => vulkanDriver('gpu', { GODOT_DEV_VULKAN_GPU: '/nonexistent/nvidia.json' })).toThrow(
    'No matching Vulkan ICD',
  )
})

it('an abort once the display is up leaves it to the action, and stops it after', async () => {
  const env = standIn('echo $$ > "$GODOT_DEV_VULKAN_SOFTWARE.pid"\necho 99\nexec sleep 30')
  const pidFile = `${env['GODOT_DEV_VULKAN_SOFTWARE']}.pid`
  const controller = new AbortController()
  let pid = 0
  await withDisplay('software', env, controller.signal, async () => {
    pid = Number(readFileSync(pidFile, 'utf8'))
    controller.abort()
    await Bun.sleep(200)
    // The copy, stopped by its own run, still has its display while it ends.
    expect(alive(pid)).toBe(true)
  })
  await Bun.sleep(200)
  expect(alive(pid)).toBe(false)
})

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
