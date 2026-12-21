// A GPU run on a machine whose NVIDIA driver and library disagree fails before any display starts.
// A file of its own: the card is probed once a process, and this probe's nvidia-smi is a stand-in.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { withLinuxDisplay } from '../support/linux-display.ts'

const setup = useFixtures()

it('an NVIDIA driver/library version mismatch refuses a GPU run, saying to reboot', async () => {
  const f = setup({})
  const bin = join(f.ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(
    join(bin, 'nvidia-smi'),
    '#!/bin/sh\necho "Failed to initialize NVML: Driver/library version mismatch" >&2\nexit 18\n',
  )
  chmodSync(join(bin, 'nvidia-smi'), 0o755)
  const driver = join(f.ws.root, '.tmp/nvidia_icd.json')
  writeFileSync(driver, '{}')
  vi.stubEnv('PATH', `${bin}:${ownEnv()['PATH'] ?? ''}`)
  try {
    const env = { GODOT_CLI_VULKAN_GPU: driver }
    await expect(
      withLinuxDisplay({ render: 'gpu', env, signal: new AbortController().signal }, () =>
        Promise.resolve('played'),
      ),
    ).rejects.toMatchObject({
      code: 'RENDERER_UNAVAILABLE',
      message: expect.stringContaining('Reboot to load the matching NVIDIA driver') as unknown,
    })
  } finally {
    vi.unstubAllEnvs()
  }
})
