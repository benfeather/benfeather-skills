import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { fixture, inIsolation, restoreEnv, testLimitMs, unhurriedS } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A project whose fake engine runs `script`, with the time an engine run on it took.
 * @param script - The script.
 * @param timeout - The timeout.
 * @returns A project whose fake engine runs `script`, with the time an engine run on it took.
 */
async function runScript(script: string, timeout: number) {
  const f = fixture({ 'project.godot': '[application]\n', [script]: 'extends SceneTree\n' })
  const before = ownEnv()['GODOT']
  ownEnv()['GODOT'] = fakeEngine(f.ws.root)
  cleanup.push(f.close, () => {
    restoreEnv('GODOT', before)
  })
  const forward = ['--headless', '--path', '.', '-s', `res://${script}`]
  const result = await execute('engine run', { forward, timeout }, f.ws.root)
  return { f, result }
}

/**
 * Whether a process with `pid` is still running.
 * @param pid - The process ID.
 * @returns Whether a process with `pid` is still running.
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

inIsolation(
  "engine run stops a -s script that doesn't compile at once, failing on its compile error",
  async () => {
    const { result } = await runScript('compile_error.gd', unhurriedS)
    expect(result.error?.code).toBe('ENGINE_ERROR')
    expect(result.error?.message).toContain('SCRIPT ERROR: Compile Error')
  },
  testLimitMs,
)

inIsolation(
  'engine run ends a script that floods its output at its timeout, with its children',
  async () => {
    const { f, result } = await runScript('floods.gd', 3)
    expect(result.error?.code).toBe('PROCESS_TIMEOUT')
    expect(result.error?.message).toContain('timed out')
    expect(alive(Number(readFileSync(join(f.ws.root, 'flood.pid'), 'utf8')))).toBe(false)
  },
  testLimitMs,
)
