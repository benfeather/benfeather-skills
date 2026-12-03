import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { godotArgs } from '../../src/core/godot-args.ts'
import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { markProvidedDisplay } from '../../src/engine/provided-display.ts'
import { displayPlan } from '../../src/engine/run-plan.ts'
import type { Render } from '../../src/engine/visuals.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { fixture, isolation, restoreEnv } from '../support/fixtures.ts'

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
  const f = fixture({
    'project.godot': '[application]\n',
    'shows_display.gd': 'extends SceneTree\n',
  })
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
    GODOT_DEV_VULKAN_GPU: join(bin, 'lvp.json'),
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
  const plain = godotArgs(['--path', '.'])
  const marked = markProvidedDisplay({ DISPLAY: ':7' })
  const drawn = (render?: Render, env = {}) => displayPlan(plain, env, render)
  expect(drawn(undefined, desktop)).toMatchObject({ godot: { headless: true }, render: 'headless' })
  expect(drawn('headless', marked).godot.headless).toBe(true)
  // --headless after the script's -- is the script's own argument, not Godot's.
  expect(displayPlan(godotArgs(['-s', 'x.gd', '--', '--headless']), {}).godot.headless).toBe(true)
  expect(displayPlan(godotArgs(['--headless', '--path', '.']), {}, 'software').render).toBe(
    'headless',
  )
  expect(drawn('software', desktop)).toEqual({ godot: plain, render: 'software' })
  expect(drawn('gpu', desktop)).toEqual({ godot: plain, render: 'gpu' })
  expect(drawn(undefined, marked)).toEqual({ godot: plain, render: 'headless' })
  // A marker left behind by a render run whose DISPLAY was since replaced marks nothing.
  expect(drawn(undefined, { ...marked, DISPLAY: ':0' }).godot.headless).toBe(true)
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

it('an explicit GPU render stops at a software fallback and reports the renderer', async () => {
  const f = project()
  const line = 'OpenGL API 4.5 - Compatibility - Using Device: Mesa - llvmpipe'
  const result = await execute(
    'render run',
    { mode: 'gpu', forward: ['sh', '-c', `echo '${line}'; exec sleep 30`], timeout: 5 },
    f.ws.root,
  )
  expect(result.error).toMatchObject({ code: 'RENDERER_UNAVAILABLE' })
  expect(result.error?.message).toContain(line)
  const software = await execute(
    'render run',
    { mode: 'software', forward: ['sh', '-c', `echo '${line}'`], timeout: 5 },
    f.ws.root,
  )
  expect(software.ok).toBe(true)
})
