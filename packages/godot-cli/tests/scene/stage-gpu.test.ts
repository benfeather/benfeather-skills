// A scene shot drawn on the card (--render gpu) holds the machine's GPU lease, as engine run does:
// it waits for another run's lease, and refuses to wait where it would break the lock order.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { withGpu } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { claim } from '../../src/core/claim.ts'
import { leaseHandover } from '../../src/core/locks.ts'
import { fakes } from '../support/fakes.ts'
import { isolation, useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const fixture = useFixtures()
afterEach(() => {
  vi.restoreAllMocks()
})

// An engine that marks $SHOT_MARK once started with the project.godot it was given, then writes one
// shot and its result.
const shotEngine = `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
if (process.argv.includes('--version')) {
  console.log('4.7.0.stable')
  process.exit(0)
}
const project = process.argv[process.argv.indexOf('--path') + 1]
writeFileSync(process.env.SHOT_MARK, readFileSync(join(project, 'project.godot')))
const job = JSON.parse(readFileSync(process.env.GODOT_DEV_JOB, 'utf8'))
const path = join(dirname(job.result), 'current.png')
writeFileSync(path, 'fake png')
writeFileSync(job.result, JSON.stringify({ ok: true, shots: [{ label: 'current', path }] }))
`

/** A project with a scene and the shot engine, and the environment a gpu shot runs under. */
function project() {
  const f = fixture({
    'project.godot': '[application]\n',
    'tiny.tscn': '[gd_scene format=3]\n',
    '.tmp/shot-engine': shotEngine,
    // A stand-in GPU driver, so the run picks one where no card's is installed (Nix's sandbox).
    '.tmp/nvidia.json': '{}',
  })
  const engine = join(f.ws.root, '.tmp/shot-engine')
  chmodSync(engine, 0o755)
  const mark = join(f.ws.root, '.tmp/started')
  const display = fakes()
  const shoot = (extra: Readonly<Record<string, string>> = {}) =>
    inProcess(
      f.ws.root,
      'scene shot',
      { scene: 'tiny.tscn', render: 'gpu' },
      display.env({
        GODOT: engine,
        GODOT_DEV_VULKAN_GPU: join(f.ws.root, '.tmp/nvidia.json'),
        SHOT_MARK: mark,
        ...extra,
      }),
    )
  return { f, mark, display, shoot }
}

/** Resolves once `ready` holds, polling, or fails after five seconds. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

it.skipIf(!isolation)(
  'scene shot --render gpu waits for the GPU while another run holds it, then shoots the project as it is after the wait',
  async () => {
    const { f, mark, display, shoot } = project()
    const other = fixture()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const granted = Promise.withResolvers<void>()
    const done = Promise.withResolvers<void>()
    const held = withGpu(other.ws, 'gpu', { operation: 'render run', timed: true }, () => {
      granted.resolve()
      return done.promise
    })
    try {
      await granted.promise
      const shot = shoot()
      await until(() => said.mock.calls.some(([line]) => /for the GPU/u.test(String(line))))
      expect(existsSync(mark)).toBe(false)
      // The checkout lease is set down while it waits, so the checkout's work goes on meanwhile.
      writeFileSync(join(f.ws.root, 'project.godot'), '[application]\nconfig/name="changed"\n')
      done.resolve()
      await held
      const result = await shot
      expect(result.error).toBeNull()
      expect(readFileSync(mark, 'utf8')).toContain('changed')
    } finally {
      done.resolve()
      await held
      display.close()
    }
  },
)

it.skipIf(!isolation)(
  'scene shot --render gpu under an operation that handed it the checkout lease without --mode gpu fails GPU_NOT_INHERITED, never starting Godot',
  async () => {
    const { f, mark, display, shoot } = project()
    const directory = join(f.ws.state, 'locks/workspace')
    const parent = await claim(directory, 'compare builds')
    try {
      const result = await shoot(leaseHandover(directory))
      expect(result.error?.code).toBe('GPU_NOT_INHERITED')
      expect(existsSync(mark)).toBe(false)
    } finally {
      parent.release()
      display.close()
    }
  },
)
