// A private display that never comes up: silent past its wait, unstartable, or given up on.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { withLinuxDisplay } from '../support/linux-display.ts'

const setup = useFixtures()

afterEach(() => {
  vi.useRealTimers()
})

/**
 * An environment whose PATH starts with an Xvfb that is `script`, the shebang line included.
 *
 * @param script - The stand-in's whole text.
 * @returns The environment, with a software Vulkan driver to pin.
 */
function standIn(script: string): Record<string, string | undefined> {
  const f = setup({})
  const bin = join(f.ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'Xvfb'), script)
  chmodSync(join(bin, 'Xvfb'), 0o755)
  writeFileSync(join(f.ws.root, '.tmp/lvp.json'), '{}')
  return {
    PATH: `${bin}:${ownEnv()['PATH'] ?? ''}`,
    GODOT_CLI_VULKAN_SOFTWARE: join(f.ws.root, '.tmp/lvp.json'),
  }
}

const played = () => Promise.resolve('played')

it('a display server that names no display within its wait fails the run', async () => {
  const env = standIn('#!/bin/sh\nexec sleep 600\n')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const run = withLinuxDisplay(
    { render: 'software', env, signal: new AbortController().signal },
    played,
  )
  const outcome = Promise.allSettled([run])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await outcome).toMatchObject([{ status: 'rejected', reason: { code: 'DISPLAY_TIMEOUT' } }])
})

it('a display server that cannot start fails the run as unavailable', async () => {
  const env = standIn('#!/nonexistent/interpreter\n')
  await expect(
    withLinuxDisplay({ render: 'software', env, signal: new AbortController().signal }, played),
  ).rejects.toMatchObject({ code: 'DISPLAY_UNAVAILABLE' })
})

it('a run aborted while its display starts stops the server, and fails', async () => {
  const env = standIn('#!/bin/sh\nexec sleep 600\n')
  const controller = new AbortController()
  const run = withLinuxDisplay({ render: 'software', env, signal: controller.signal }, played)
  controller.abort()
  await expect(run).rejects.toThrow('Xvfb exited before becoming ready.')
})

it('a GPU run on an NVIDIA driver whose library matches draws with that driver', async () => {
  const env = standIn('#!/bin/sh\necho 99\nexec sleep 600\n')
  const driver = join(String(env['GODOT_CLI_VULKAN_SOFTWARE']), '..', 'nvidia_icd.json')
  writeFileSync(driver, '{}')
  const given = await withLinuxDisplay(
    {
      render: 'gpu',
      env: { ...env, GODOT_CLI_VULKAN_GPU: driver },
      signal: new AbortController().signal,
    },
    (display) => Promise.resolve(display),
  )
  expect(given).toMatchObject({ DISPLAY: ':99', VK_ICD_FILENAMES: driver })
})
