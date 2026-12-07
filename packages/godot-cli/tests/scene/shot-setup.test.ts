import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { fakes } from '../support/fakes.ts'
import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { inNamespace } from '../support/linux.ts'

const fixture = useFixtures()
const setup = '.tmp/shot/setup.gd'
const helper = '.tmp/shot/helper.gd'

// Model the engine boundary: look up the setup script and its preload inside the engine project
// and return a shot only when both resources load.
const shotEngine = `#!${process.execPath}
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('4.7.0.stable')
  process.exit(0)
}
const job = JSON.parse(readFileSync(process.env.GODOT_DEV_JOB, 'utf8'))
const project = args[args.indexOf('--path') + 1]
const readResource = (path) => readFileSync(join(project, path.replace(/^res:\\/\\//u, '')), 'utf8')
try {
  const script = readResource(job.setup)
  for (const [, path] of script.matchAll(/preload\\("([^"]+)"\\)/gu)) readResource(path)
} catch (error) {
  writeFileSync(job.result, JSON.stringify({ error: error.message }))
  process.exit(1)
}
const path = join(job.dir, 'current.png')
mkdirSync(dirname(path), { recursive: true })
writeFileSync(path, 'fake png')
writeFileSync(job.result, JSON.stringify({ ok: true, shots: [{ label: 'current', path }] }))
`

inNamespace.each([
  ['resource', () => `res://${setup}`],
  ['absolute', (root: string) => join(root, setup)],
] as const)(
  'scene shot loads a scratch setup and its preload by %s path',
  async (_form, setupPath) => {
    const f = fixture({
      'project.godot': '[application]\n',
      'tiny.tscn': '[gd_scene format=3]\n',
      [setup]: `extends RefCounted\nconst Helper := preload("res://${helper}")\nfunc setup(root: Node) -> void:\n\tHelper.prepare(root)\n`,
      [helper]:
        'extends RefCounted\nstatic func prepare(root: Node) -> void:\n\troot.name = &"Prepared"\n',
      '.tmp/shot-engine': shotEngine,
    })
    const engine = join(f.ws.root, '.tmp/shot-engine')
    chmodSync(engine, 0o755)
    const display = fakes()
    try {
      const result = await inProcess(
        f.ws.root,
        'scene shot',
        {
          scene: 'tiny.tscn',
          setup: setupPath(f.ws.root),
        },
        display.env({ GODOT: engine }),
      )
      expect(result.error).toBeNull()
      expect(result.data).toMatchObject({
        shots: [expect.stringContaining('current.png') as unknown],
      })
    } finally {
      display.close()
    }
  },
)

it('scene shot tells the caller how to move an external setup into the project', async () => {
  const f = fixture({
    'project.godot': '[application]\n',
    'tiny.tscn': '[gd_scene format=3]\n',
  })
  const other = fixture({ 'setup.gd': 'extends RefCounted\n' })
  const result = await inProcess(
    f.ws.root,
    'scene shot',
    { scene: 'tiny.tscn', setup: join(other.ws.root, 'setup.gd') },
    { ...process.env },
  )
  expect(result.error?.code).toBe('PATH_OUTSIDE_WORKSPACE')
  expect(result.error?.message).toContain('--setup=res://.tmp/<dir>/<script>.gd')
})
