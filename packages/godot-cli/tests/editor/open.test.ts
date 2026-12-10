// Whether the text route sees an editor on the checkout: godot-dev's own launch counts while its
// process lives.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, processIdentity, type Workspace } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { editorName } from '../../src/editor/name.ts'
import { editorOpen } from '../../src/editor/open.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A checkout with godot-dev's editor launch recorded on this test's pid, under `identity`. */
function launched(identity: string): Workspace {
  const f = fixture()
  cleanup.push(f.close)
  mkdirSync(join(f.ws.state, 'processes'), { recursive: true })
  atomicJson(join(f.ws.state, `processes/${editorName}.json`), {
    name: editorName,
    pid: process.pid,
    identity,
    command: ['godot', '--editor'],
    log: 'editor.log',
    state: 'running',
  })
  return f.ws
}

it("counts godot-dev's editor launch while its process lives", () => {
  expect(editorOpen(launched(processIdentity(process.pid)))).toBe(true)
})

it('ignores a launch record whose process has gone, even with its pid reused', () => {
  expect(editorOpen(launched('an earlier process'))).toBe(false)
})
