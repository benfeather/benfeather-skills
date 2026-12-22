// A drawn job queued for the machine's leases (the GPU, or an engine slot) leaves its checkout to
// the gate, then draws the checkout as the gate left it, holding its lease again.
import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, vi } from 'vitest'

import { holdGpu, holdSlots } from '../support/admissions.ts'
import { fakes } from '../support/fakes.ts'
import { inIsolation, until, useFixtures } from '../support/fixtures.ts'
import { execute, inProcess } from '../support/in-process.ts'

const fixture = useFixtures()
afterEach(() => {
  vi.restoreAllMocks()
})

// An engine that marks $DRAW_MARK with the project it was given and who holds the checkout.
const drawEngine = `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
if (process.argv.includes('--version')) {
  console.log('4.7.0.stable')
  process.exit(0)
}
const project = readFileSync(join(process.argv[process.argv.indexOf('--path') + 1], 'project.godot'), 'utf8')
const owner = JSON.parse(readFileSync(process.env.DRAW_LEASE + '/owner.json', 'utf8'))
writeFileSync(process.env.DRAW_MARK, JSON.stringify({ project, holder: owner.command }))
`

const slotEnv = { ENGINE_RUNTIME_SLOTS: '1' }

/**
 * A project of one scene and its views file, drawn by the engine above.
 * @returns The project, its mark, and the environment its runs take.
 */
function project() {
  const f = fixture({
    'project.godot': '[application]\n',
    'tiny.tscn': '[gd_scene format=3]\n',
    'views.json': JSON.stringify({
      scene: 'tiny.tscn',
      views: [{ name: 'front', at: [0, 0, 5], look: [0, 0, 0] }],
    }),
    'tests/scenarios/recipes.json': '{}',
    '.tmp/draw-engine': drawEngine,
    // A stand-in GPU driver, so the run picks one where no card's is installed (Nix's sandbox).
    '.tmp/nvidia.json': '{}',
  })
  const engine = join(f.ws.root, '.tmp/draw-engine')
  chmodSync(engine, 0o755)
  const mark = join(f.ws.root, '.tmp/drawn')
  const display = fakes()
  const env = display.env({
    ...slotEnv,
    GODOT: engine,
    GODOT_CLI_VULKAN_GPU: join(f.ws.root, '.tmp/nvidia.json'),
    DRAW_MARK: mark,
    DRAW_LEASE: join(f.ws.state, 'locks/workspace'),
  })
  return { f, mark, display, env }
}

inIsolation.each([
  { queue: 'the GPU', notice: /for the GPU/u },
  { queue: 'an engine slot', notice: /for 1 of the 1 engine slots/u },
])(
  'a scene views run queued for $queue leaves the checkout free for a verify, then draws the tree as it is after the wait',
  async ({ queue, notice }) => {
    const { f, mark, display, env } = project()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const other =
      queue === 'the GPU'
        ? await holdGpu(fixture().ws)
        : await holdSlots(f.ws, 1, 'bake', { ...ownEnv(), ...slotEnv })
    try {
      const input = { views: 'views.json', render: 'gpu' }
      const views = inProcess(f.ws.root, 'scene views', input, env)
      await until(() => said.mock.calls.some(([line]) => notice.test(String(line))))
      f.write('project.godot', '[application]\nconfig/name="changed"\n')
      const gate = await execute(
        'verify',
        { files: ['README.md'], noGodot: true, wait: 0 },
        f.ws.root,
      )
      expect(gate.error).toBeNull()
      expect(existsSync(mark)).toBe(false)
      await other.release()
      await views
      expect(JSON.parse(readFileSync(mark, 'utf8'))).toEqual({
        project: expect.stringContaining('changed') as unknown,
        holder: 'scene views',
      })
    } finally {
      await other.release()
      display.close()
    }
  },
)
