import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { renderResult } from '../../src/core/render.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { fixture, inIsolation, restoreEnv, testLimitMs } from '../support/fixtures.ts'
import { probeLines, probeLog } from '../support/probe-log.ts'

await loadOperations()

const forward = ['--path', '.', '-s', 'res://prints_log.gd']
const grip = probeLines.filter((line) => line.startsWith('[FK-grip]'))

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A project whose fake engine prints probeLog for prints_log.gd, failing when `fail` is set.
 * @param fail - Whether fail.
 * @returns A project whose fake engine prints probeLog for prints_log.gd, failing when `fail` is
 *   set.
 */
function project(fail = false) {
  const f = fixture({
    'project.godot': '[application]\n',
    'prints_log.gd': 'extends SceneTree\n',
    'printed.log': probeLog,
    ...(fail ? { fail: '' } : {}),
  })
  const before = ownEnv()['GODOT']
  ownEnv()['GODOT'] = fakeEngine(f.ws.root)
  cleanup.push(f.close, () => {
    restoreEnv('GODOT', before)
  })
  return f
}

inIsolation(
  "a passing engine run shows its own lines, without the engine's boilerplate",
  async () => {
    const f = project()
    const result = await execute('engine run', { forward, allowErrors: true }, f.ws.root)
    expect(result.data).toMatchObject({ lines: probeLines, linesCut: 0 })
    const text = renderResult(result, f.ws.root)
    expect(text).toContain(grip[0])
    expect(text).not.toContain('loading_editor_layout')
    expect(text).toContain('log: ')
  },
  testLimitMs,
)

inIsolation(
  'engine run with grep returns the lines it matches',
  async () => {
    const f = project()
    const input = { forward, allowErrors: true, grep: 'FK-grip' }
    const result = await execute('engine run', input, f.ws.root)
    expect(result.data).toMatchObject({ lines: grip })
  },
  testLimitMs,
)

inIsolation(
  "a failed engine run's error shows the lines its grep matched",
  async () => {
    const f = project(true)
    const input = { forward, allowErrors: true, grep: 'FK-grip' }
    const result = await execute('engine run', input, f.ws.root)
    expect(result.error).toMatchObject({ code: 'PROCESS_FAILED', details: { lines: grip } })
    for (const line of grip) expect(renderResult(result, f.ws.root)).toContain(line)
  },
  testLimitMs,
)

it('engine run refuses a grep that is no regular expression', async () => {
  const f = project()
  const result = await execute('engine run', { forward, grep: '(' }, f.ws.root)
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result.error)).toContain('grep')
})
