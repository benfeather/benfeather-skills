// A project whose drawn engine runs need no display or card: a fake engine, Xvfb, sway and Vulkan
// driver.

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach } from 'vitest'

import { fakeEngine } from './fake-engine.ts'
import { fixture, restoreEnv } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * Sets each variable for the test, restoring it after.
 * @param vars - The vars.
 */
export function setEnv(vars: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(vars)) {
    const before = ownEnv()[name]
    ownEnv()[name] = value
    cleanup.push(() => {
      restoreEnv(name, before)
    })
  }
}

/**
 * A project on the fake engine, with stand-ins on PATH for Xvfb, giving display :99, and sway,
 * giving socket wayland-9, and a software Vulkan driver to pin.
 * @returns A project on the fake engine, with stand-ins on PATH for Xvfb, giving display :99, and
 *   sway.
 */
export function drawnProject(): ReturnType<typeof fixture> {
  const f = fixture({
    'project.godot': '[application]\n',
    'shows_display.gd': 'extends SceneTree\n',
    'no_display.gd': 'extends SceneTree\n',
  })
  cleanup.push(f.close)
  const bin = join(f.ws.root, '.tmp/xbin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'Xvfb'), '#!/bin/sh\necho 99\nexec sleep 600\n')
  chmodSync(join(bin, 'Xvfb'), 0o755)
  writeFileSync(join(bin, 'sway'), '#!/bin/sh\necho wayland-9\nexec sleep 600\n')
  chmodSync(join(bin, 'sway'), 0o755)
  writeFileSync(join(bin, 'lvp.json'), '{}')
  setEnv({
    GODOT: fakeEngine(f.ws.root),
    PATH: `${bin}:${ownEnv()['PATH'] ?? ''}`,
    GODOT_CLI_VULKAN_SOFTWARE: join(bin, 'lvp.json'),
    GODOT_CLI_VULKAN_GPU: join(bin, 'lvp.json'),
  })
  return f
}
