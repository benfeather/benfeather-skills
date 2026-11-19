import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { execute } from '../src/core/operations.ts'
import '../src/operations/index.ts'
import { displayPlan } from '../src/operations/engine-run.ts'
import { markProvidedDisplay } from '../src/operations/provided-display.ts'
import { fakeEngine } from './fake-engine.ts'
import { fixture, isolation, restoreEnv } from './fixtures.ts'

const desktop = { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' }

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/** Sets each variable for the test, restoring it after. */
function setEnv(vars: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(vars)) {
    const before = process.env[name]
    process.env[name] = value
    cleanup.push(() => {
      restoreEnv(name, before)
    })
  }
}

/**
 * A project on the fake engine, with a stand-in Xvfb on PATH that gives display :99 and a software
 * Vulkan driver to pin.
 */
function project() {
  const f = fixture({ 'project.godot': '[application]\n', 'shows_display.gd': 'extends SceneTree\n' })
  cleanup.push(f.close)
  const bin = join(f.ws.root, '.tmp/xbin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'Xvfb'), '#!/bin/sh\necho 99\nexec sleep 30\n')
  chmodSync(join(bin, 'Xvfb'), 0o755)
  writeFileSync(join(bin, 'lvp.json'), '{}')
  setEnv({
    GODOT: fakeEngine(f.ws.root),
    PATH: `${bin}:${process.env['PATH'] ?? ''}`,
    GODOT_DEV_VULKAN_SOFTWARE: join(bin, 'lvp.json'),
  })
  return f
}

/** What the fake engine saw of its arguments and display under engine run with `input`. */
async function shown(root: string, input: Readonly<Record<string, unknown>> = {}) {
  const forward = ['--path', '.', '-s', 'res://shows_display.gd']
  const result = await execute('engine run', { forward, ...input }, root)
  expect(result.error).toBeNull()
  const output = (result.data as { output: string }).output
  return {
    headless: /^args: .*--headless/mu.test(output),
    display: /^display: (.*)$/mu.exec(output)?.[1],
  }
}

it('engine run is headless unless render or render run gives it a display', () => {
  const plain = ['--path', '.']
  const marked = markProvidedDisplay({ DISPLAY: ':7' })
  expect(displayPlan(plain, desktop, undefined).forward).toContain('--headless')
  expect(displayPlan(plain, marked, 'headless').forward).toContain('--headless')
  // --headless after the script's -- is the script's own argument, not Godot's.
  expect(displayPlan(['-s', 'x.gd', '--', '--headless'], {}, undefined).forward[0]).toBe(
    '--headless',
  )
  expect(displayPlan(['--headless', ...plain], {}, 'software')).toEqual({
    forward: ['--headless', ...plain],
    render: 'headless',
  })
  expect(displayPlan(plain, desktop, 'software')).toEqual({ forward: plain, render: 'software' })
  expect(displayPlan(plain, desktop, 'gpu')).toEqual({ forward: plain, render: 'gpu' })
  expect(displayPlan(plain, marked, undefined)).toEqual({ forward: plain, render: 'headless' })
  // A marker left behind by a render run whose DISPLAY was since replaced marks nothing.
  expect(displayPlan(plain, { ...marked, DISPLAY: ':0' }, undefined).forward).toContain('--headless')
})

it.skipIf(!isolation)(
  "engine run runs headless by default, even with the desktop's display in its environment",
  async () => {
    const f = project()
    setEnv(desktop)
    expect((await shown(f.ws.root)).headless).toBe(true)
  },
  60_000,
)

it.skipIf(!isolation)(
  "engine run's software render draws on a private Xvfb display, never the desktop's",
  async () => {
    const f = project()
    setEnv(desktop)
    expect(await shown(f.ws.root, { render: 'software' })).toEqual({
      headless: false,
      display: ':99 none',
    })
  },
  60_000,
)

it.skipIf(!isolation)(
  "engine run inside render run draws on render run's display",
  async () => {
    const f = project()
    const marked = await execute(
      'render run',
      { forward: ['sh', '-c', 'echo "marked: $DISPLAY $GODOT_DEV_DISPLAY"'] },
      f.ws.root,
    )
    expect((marked.data as { output: string }).output).toContain('marked: :99 :99')
    setEnv({ ...desktop, DISPLAY: ':99', GODOT_DEV_DISPLAY: ':99' })
    expect(await shown(f.ws.root)).toEqual({ headless: false, display: ':99 wayland-0' })
  },
  60_000,
)
