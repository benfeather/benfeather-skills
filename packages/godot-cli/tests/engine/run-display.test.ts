import { expect, it } from 'vitest'
import { z } from 'zod'

import { godotArgs } from '../../src/core/godot-args.ts'
import { execute } from '../../src/core/operations.ts'
import { markProvidedDisplay } from '../../src/engine/provided-display.ts'
import { displayPlan } from '../../src/engine/run-plan.ts'
import type { Render } from '../../src/engine/visuals.ts'
import { loadOperations } from '../../src/registry.ts'
import { drawnProject, setEnv } from '../support/drawn-project.ts'
import { inIsolation, likeLinux, testLimitMs, unhurriedS } from '../support/fixtures.ts'

await loadOperations()

const desktop = { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' }

/**
 * What the fake engine saw of its arguments and display under engine run with `input`.
 * @param root - The root folder.
 * @param input - The input.
 * @returns What the fake engine saw of its arguments and display under engine run with `input`.
 */
async function shown(root: string, input: Readonly<Record<string, unknown>> = {}) {
  const forward = ['--path', '.', '-s', 'res://shows_display.gd']
  const result = await execute('engine run', { forward, ...input }, root)
  expect(result.error).toBeNull()
  const output = z.looseObject({ output: z.string() }).parse(result.data).output
  return {
    headless: /^args: .*--headless/mu.test(output),
    wayland: /^args: .*--display-driver wayland/mu.test(output),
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

inIsolation(
  "engine run runs headless by default, even with the desktop's display in its environment",
  async () => {
    const f = drawnProject()
    setEnv(desktop)
    expect((await shown(f.ws.root)).headless).toBe(true)
  },
  testLimitMs,
)

likeLinux(
  "engine run's software render draws on a private Xvfb display, never the desktop's",
  async () => {
    const f = drawnProject()
    setEnv(desktop)
    expect(await shown(f.ws.root, { render: 'software' })).toEqual({
      headless: false,
      wayland: false,
      display: ':99 none',
    })
  },
  testLimitMs,
)

likeLinux(
  "engine run inside render run draws on render run's display",
  async () => {
    const f = drawnProject()
    const marked = await execute(
      'render run',
      { forward: ['sh', '-c', 'echo "marked: $DISPLAY $GODOT_CLI_DISPLAY"'] },
      f.ws.root,
    )
    expect(z.looseObject({ output: z.string() }).parse(marked.data).output).toContain(
      'marked: :99 :99',
    )
    setEnv({ ...desktop, DISPLAY: ':99', GODOT_CLI_DISPLAY: ':99' })
    expect(await shown(f.ws.root)).toEqual({
      headless: false,
      wayland: false,
      display: ':99 wayland-0',
    })
  },
  testLimitMs,
)

likeLinux(
  "engine run's display wayland draws on a private Wayland display, Godot on its Wayland driver",
  async () => {
    const f = drawnProject()
    setEnv(desktop)
    expect(await shown(f.ws.root, { render: 'software', display: 'wayland' })).toEqual({
      headless: false,
      wayland: true,
      display: expect.stringMatching(/^none \/.*\/wayland-9$/u) as unknown,
    })
  },
  testLimitMs,
)

it('display wayland on a run that draws nothing is refused, not run headless', async () => {
  const f = drawnProject()
  const forward = ['--path', '.', '-s', 'res://shows_display.gd']
  for (const input of [{}, { render: 'headless' }]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    const result = await execute('engine run', { forward, display: 'wayland', ...input }, f.ws.root)
    expect(result.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
  }
})

/** What Godot prints when it draws with software in place of the GPU. */
const line = 'OpenGL API 4.5 - Compatibility - Using Device: Mesa - llvmpipe'

it('an explicit GPU render stops at a software fallback and reports the renderer', async () => {
  const f = drawnProject()
  const result = await execute(
    'render run',
    { mode: 'gpu', forward: ['sh', '-c', `echo '${line}'; exec sleep 600`], timeout: unhurriedS },
    f.ws.root,
  )
  expect(result.error).toMatchObject({ code: 'RENDERER_UNAVAILABLE' })
  expect(result.error?.message).toContain(line)
})

likeLinux('a drawn run whose display is gone says so, whatever errors it allows', async () => {
  const f = drawnProject()
  const forward = ['--path', '.', '-s', 'res://no_display.gd']
  for (const render of ['software', 'gpu']) {
    const input = { forward, render, allowErrors: true }
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    const { error } = await execute('engine run', input, f.ws.root)
    expect(error).toMatchObject({ code: 'DISPLAY_LOST', retryable: true })
    expect(error?.message).toContain(':99')
    expect(error?.message).toContain('ERROR: X11 Display is not available')
  }
})

likeLinux('a drawn run whose display goes while it runs says so, not that it leaked', async () => {
  const f = drawnProject()
  const gone = 'X connection to :99 broken (explicit kill or server shutdown).'
  const leak = 'ERROR: Pages in use exist at exit in PagedAllocator: N10StringName5_DataE'
  const forward = ['sh', '-c', `echo '${gone}'; echo '${leak}'; exit 1`]
  const { error } = await execute('render run', { mode: 'software', forward }, f.ws.root)
  expect(error).toMatchObject({ code: 'DISPLAY_LOST', retryable: true })
  expect(error?.message).toContain(gone)
})

likeLinux('a software render draws with the software driver it asked for', async () => {
  const f = drawnProject()
  const software = await execute(
    'render run',
    { mode: 'software', forward: ['sh', '-c', `echo '${line}'`], timeout: unhurriedS },
    f.ws.root,
  )
  expect(software.ok).toBe(true)
})
