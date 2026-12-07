import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/engine/runs.ts'
import '../../src/scenario/scenarios.ts'
import { fixture } from '../support/fixtures.ts'
import { inNamespace } from '../support/linux.ts'

inNamespace.each([
  {
    names: ['look', 'aim'],
    out: { out: '.tmp/shots' },
    repeat: 1,
    shots: [
      { name: 'look', iteration: 1, folder: 'look_1', tag: 'look' },
      { name: 'aim', iteration: 1, folder: 'aim_1', tag: 'aim' },
    ],
  },
  {
    names: ['look'],
    out: { out: '.tmp/shots' },
    repeat: 2,
    shots: [
      { name: 'look', iteration: 1, folder: 'look_1', tag: 'look' },
      { name: 'look', iteration: 2, folder: 'look_2', tag: 'look' },
    ],
  },
])('keeps and reports every idle.png for $names repeated $repeat time(s)', async (test) => {
  const recipe = {
    script: 'tests/scenarios/shots.gd',
    alone: true,
    early: 0,
    late: null,
    lateWait: 1,
    sweep: true,
  }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/shots.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      look: { ...recipe, args: ['--tag', 'look'] },
      aim: { ...recipe, args: ['--tag', 'aim'] },
    }),
  })
  try {
    f.write(
      '.tmp/godot',
      '#!/bin/sh\nset -eu\nwhile [ $# -gt 0 ]; do case "$1" in --out) out=$2;; --tag) tag=$2;; esac; shift; done\nmkdir -p "$out"\nprintf "%s" "$tag" > "$out/idle.png"\necho "Scenario: 1 checks, 0 failures"\n',
    )
    const engine = join(f.ws.root, '.tmp/godot')
    chmodSync(engine, 0o755)
    vi.stubEnv('GODOT', engine)
    const result = await execute(
      'scenario run',
      { names: test.names, repeat: test.repeat, render: 'headless', ...test.out },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    const runs = test.shots.map(({ name, iteration, folder }) => ({
      name,
      iteration,
      shots: join(f.ws.root, '.tmp/shots', folder),
    }))
    expect(result.data).toMatchObject({ runs })
    expect(runs.map(({ shots }) => readFileSync(join(shots, 'idle.png'), 'utf8'))).toEqual(
      test.shots.map(({ tag }) => tag),
    )
  } finally {
    vi.unstubAllEnvs()
    f.close()
  }
})
