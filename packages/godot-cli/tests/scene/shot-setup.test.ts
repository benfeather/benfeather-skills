import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { fakes } from '../support/fakes.ts'
import { drawnRender, inIsolation, useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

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
const job = JSON.parse(readFileSync(process.env.GODOT_CLI_JOB, 'utf8'))
const project = args[args.indexOf('--path') + 1]
// FAKE_SHOT_RESULT: the result the runner writes instead of a shot.
if (process.env.FAKE_SHOT_RESULT !== undefined) {
  writeFileSync(job.result, process.env.FAKE_SHOT_RESULT)
  process.exit(0)
}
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

inIsolation.each([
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
          render: drawnRender,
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
    { ...ownEnv() },
  )
  expect(result.error?.code).toBe('PATH_OUTSIDE_WORKSPACE')
  expect(result.error?.message).toContain('--setup=res://.tmp/<dir>/<script>.gd')
})

/**
 * A project with the stand-in shot engine, and a shot of tiny.tscn with `input` on it.
 * @param input - The input.
 * @param extra - The extra.
 * @returns A project with the stand-in shot engine, and a shot of tiny.tscn with `input` on it.
 */
async function shoot(
  input: Readonly<Record<string, unknown>>,
  extra: Readonly<Record<string, string>> = {},
) {
  const f = fixture({
    'project.godot': '[application]\n',
    'tiny.tscn': '[gd_scene format=3]\n',
    'setup.gd': 'extends RefCounted\n',
    '.tmp/godot-cli/scratch/setup.gd': 'extends RefCounted\n',
    '.tmp/shot-engine': shotEngine,
  })
  const engine = join(f.ws.root, '.tmp/shot-engine')
  chmodSync(engine, 0o755)
  const display = fakes()
  try {
    return await inProcess(
      f.ws.root,
      'scene shot',
      { scene: 'tiny.tscn', render: drawnRender, ...input },
      display.env({ GODOT: engine, ...extra }),
    )
  } finally {
    display.close()
  }
}

inIsolation('scene shot takes a setup from anywhere in the project, or the job store', async () => {
  for (const script of ['setup.gd', '.tmp/godot-cli/scratch/setup.gd']) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    const result = await shoot({ setup: script })
    expect(result.error).toBeNull()
  }
})

inIsolation('scene shot names a setup script that is not there', async () => {
  const result = await shoot({ setup: 'missing.gd' })
  expect(result.error?.code).toBe('FILE_NOT_FOUND')
})

inIsolation.each([
  ['a result that is not JSON', '{', 'not JSON'],
  ['no shots', '{"ok":true,"shots":[]}', 'saved no shots'],
  ['shots godot-cli cannot read', '{"ok":true,"shots":[{"label":3}]}', "can't read"],
] as const)('scene shot fails on %s', async (_what, written, said) => {
  const result = await shoot({}, { FAKE_SHOT_RESULT: written })
  expect(result.error?.message).toContain(said)
})

inIsolation('scene shot reports a shot the runner could not take, beside the rest', async () => {
  const written = '{"ok":false,"error":"","shots":[{"label":"current","error":"no camera"}]}'
  const result = await shoot({}, { FAKE_SHOT_RESULT: written })
  expect(result.data).toMatchObject({ shots: ['current: ERROR no camera'] })
})
