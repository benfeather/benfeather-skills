import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { drawnProject, setEnv } from '../support/drawn-project.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { inNamespace } from '../support/fixtures.ts'
import { heldGrant } from '../support/held-grant.ts'

await loadOperations()

inNamespace(
  'an engine run on the GPU takes one slot of the GPU lease, and a timed one takes all of it',
  async () => {
    const f = drawnProject()
    const seen = join(f.ws.root, '.tmp/slots')
    const engine = join(f.ws.root, '.tmp/recording-godot')
    writeFileSync(
      engine,
      `#!/bin/sh\ncase "$*" in *script_runner.gd*) echo ${heldGrant('gpu', true)} >> ${seen} ;; esac\nexec ${fakeEngine(f.ws.root)} "$@"\n`,
    )
    chmodSync(engine, 0o755)
    setEnv({ GODOT: engine })
    const forward = ['--path', '.', '-s', 'res://shows_display.gd']
    for (const timed of [false, true]) {
      const run = { forward, render: 'gpu', timed }
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      expect(await execute('engine run', run, f.ws.root)).toMatchObject({ error: null })
    }
    expect(readFileSync(seen, 'utf8').trim().split('\n')).toEqual(['"slots": 1', '"slots": 2'])
  },
)

inNamespace(
  'network run on the GPU takes one slot of the GPU lease, and a timed one takes all of it',
  async () => {
    const f = drawnProject()
    const seen = join(f.ws.root, '.tmp/slots')
    const forward = ['sh', '-c', `echo ${heldGrant('gpu', true)} >> ${seen}`]
    for (const timed of [false, true]) {
      const run = { forward, mode: 'gpu', timed }
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      expect(await execute('network run', run, f.ws.root)).toMatchObject({ error: null })
    }
    expect(readFileSync(seen, 'utf8').trim().split('\n')).toEqual(['"slots": 1', '"slots": 2'])
  },
)
