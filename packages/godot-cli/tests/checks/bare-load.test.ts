import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { bareLoad, parseBareLoad } from '../../src/checks/bare-load.ts'
import { Job } from '../../src/core/jobs.ts'
import { fixture, inNamespace } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { instance } from '../support/shapes.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

// Godot 4.7's output for two tests, the first reaching a class that names an autoload, the second
// reaching it too: each error is named once, at its own file and line.
const broken = [
  'Godot Engine v4.7.stable.official - https://godotengine.org',
  'Loading res://tests/a_test.gd',
  '\u001B[1;31mSCRIPT ERROR:\u001B[0m Compile Error: Identifier not found: Lobby',
  '          at: GDScript::reload (res://game/run/run.gd:12)',
  'SCRIPT ERROR: Compile Error: Failed to compile depended scripts.',
  '          at: GDScript::reload (res://tests/a_test.gd:0)',
  'Fails bare: res://tests/a_test.gd',
  'Loading res://tests/b_test.gd',
  'SCRIPT ERROR: Compile Error: Identifier not found: Lobby',
  '          at: GDScript::reload (res://game/run/run.gd:12)',
  'SCRIPT ERROR: Parse Error: an add-on of its own',
  '          at: GDScript::reload (res://addons/kit/kit.gd:3)',
  '2 scripts loaded bare.',
].join('\n')

it('bare-load output names each failing script and each first-party root error once', () => {
  expect(parseBareLoad(broken)).toEqual({
    failing: ['tests/a_test.gd', 'tests/b_test.gd'],
    errors: ['game/run/run.gd:12: Compile Error: Identifier not found: Lobby'],
    summary: '2 scripts loaded bare.',
  })
  expect(parseBareLoad('Loading res://tests/a_test.gd\n1 scripts loaded bare.\n')).toEqual({
    failing: [],
    errors: [],
    summary: '1 scripts loaded bare.',
  })
  // An error before any script loads names no failing script, only the error.
  const early = broken.split('\n').slice(2, 4).join('\n')
  expect(parseBareLoad(early)).toMatchObject({ failing: [], errors: [expect.any(String)] })
})

// A stand-in engine that answers --version, logs its arguments and prints the given output.
function engineFixture(output: string, exitCode = 0) {
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/a_test.gd': 'extends SceneTree\n',
    'tests/b_test.gd': 'extends SceneTree\n',
    'tests/kit/helper_test.gd': 'extends SceneTree\n',
    'tests/a_checks.gd': 'extends RefCounted\n',
  })
  fixtures.push(f)
  f.write('output.txt', output)
  f.write(
    'godot',
    `#!/bin/sh\nif [ "$1" = --version ]; then echo 4.7.0.stable; exit 0; fi\necho "$*" > "${f.ws.root}/args.txt"\ncat "${f.ws.root}/output.txt"\nexit ${exitCode}\n`,
  )
  chmodSync(join(f.ws.root, 'godot'), 0o755)
  const job = new Job(f.ws, 'check bare-load', {})
  const ctx = {
    ws: f.ws,
    job,
    signal: new AbortController().signal,
    env: { ...ownEnv(), GODOT: join(f.ws.root, 'godot') },
  }
  return { f, ctx, args: () => readFileSync(join(f.ws.root, 'args.txt'), 'utf8') }
}

inNamespace(
  'bare-load loads the named scripts and passes on a clean tally, and with none skips',
  async () => {
    const { ctx, args } = engineFixture('2 scripts loaded bare.\n')
    expect(await bareLoad(ctx, ['tests/a_test.gd', 'tests/b_test.gd'])).toMatchObject({
      scripts: 2,
      summary: '2 scripts loaded bare.',
    })
    expect(args()).toContain('-s res://godot_cli_tools/bare_load.gd -- ')
    expect(args()).toContain('res://tests/a_test.gd res://tests/b_test.gd')
    // GUT loads the tests once the autoloads are up.
    expect(await bareLoad(ctx, [])).toMatchObject({ skipped: true })
  },
)
inNamespace('bare-load fails naming the root error and the fix', async () => {
  const { ctx } = engineFixture(broken)
  const error = instance(
    ToolError,
    await bareLoad(ctx, ['tests/a_test.gd']).catch((e: unknown) => e),
  )
  expect(error).toBeInstanceOf(ToolError)
  expect(error.code).toBe('BARE_LOAD_FAILED')
  expect(error.message).toContain('reach the classes that name an autoload untyped')
  expect(error.details).toMatchObject({
    errors: ['game/run/run.gd:12: Compile Error: Identifier not found: Lobby'],
  })
})
inNamespace('bare-load fails when the engine exits early with no tally', async () => {
  const { ctx } = engineFixture('Segmentation fault\n', 139)
  const error = instance(
    ToolError,
    await bareLoad(ctx, ['tests/a_test.gd']).catch((e: unknown) => e),
  )
  expect(error.code).toBe('BARE_LOAD_FAILED')
  expect(error.message).toContain('no compile error')
})
inNamespace(
  'check bare-load loads the .gd files named, as res:// paths too, after importing a stale cache',
  async () => {
    const { f, ctx, args } = engineFixture('1 scripts loaded bare.\n')
    f.write('game/helper.gd', 'class_name Helper\nextends RefCounted\n')
    const result = await inProcess(
      f.ws.root,
      'check bare-load',
      { files: ['res://tests/a_test.gd', 'project.godot'] },
      ctx.env,
    )
    expect(result).toMatchObject({
      ok: true,
      data: { scripts: 1, importCache: { imported: true } },
    })
    expect(args()).toContain('-- res://tests/a_test.gd')
    expect(args()).not.toContain('project.godot')
    // With no scripts named it skips.
    const none = await inProcess(f.ws.root, 'check bare-load', {}, ctx.env)
    expect(none).toMatchObject({ ok: true, data: { skipped: true } })
  },
)
