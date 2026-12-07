// A developer integration test against a real GUI Blender: `gui` starts one whose MCP add-on
// answers, reuses it untouched on a second call, and `gui stop` closes only it. It opens a real
// window on Xvfb and draws on the GPU, so it runs only on request:
// `BLENDER_DEV_LIVE=1 bun run test tests/gui-live.test.ts`, with Blender and Xvfb on PATH.

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { findBlender } from '../src/blender.ts'
import { execute, probe } from '../src/mcp.ts'
import { freePort } from './fake.ts'

/**
 * Whether Blender is found on this machine.
 * @returns Whether findBlender finds one.
 */
function hasBlender(): boolean {
  try {
    findBlender(ownEnv())
    return true
  } catch {
    return false
  }
}

const live =
  ownEnv()['BLENDER_DEV_LIVE'] === '1' &&
  process.platform === 'linux' &&
  Bun.which('Xvfb') !== null &&
  hasBlender()

const cli = join(import.meta.dirname, '..', 'src', 'cli.ts')

/**
 * The checkout's CLI's `--json` result for `args`, under the machine's own engine pools and cache
 * rather than the ones pools.ts gives each test: the live Blender shares the machine like any run.
 * @param cwd - The folder the CLI runs in.
 * @param args - Its command line, after `--json`.
 * @returns The printed result.
 */
function blenderDev(cwd: string, args: readonly string[]): unknown {
  const env: Record<string, string | undefined> = {
    ...ownEnv(),
    BLENDER_DEV_MEMORY_FLOOR_GB: '0',
    ENGINE_RUNTIME_STATE_DIR: undefined,
    XDG_CACHE_HOME: undefined,
  }
  const done = Bun.spawnSync(['bun', cli, '--json', ...args], { cwd, env })
  return JSON.parse(done.stdout.toString()) as unknown
}

const marker = 'blender_dev_live_test'

describe.runIf(live)('a live GUI Blender', () => {
  it('starts, keeps its scene on reuse, and stops', { timeout: 300_000 }, async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'blender-dev-live-'))
    const port = String(await freePort())
    try {
      const first = blenderDev(cwd, ['gui', '--port', port])
      expect(first).toMatchObject({ ok: true, data: { reused: false, owned: true } })
      const { pid } = z.object({ data: z.object({ pid: z.number() }) }).parse(first).data

      const add = `import bpy\nbpy.context.scene.collection.objects.link(bpy.data.objects.new("${marker}", None))\nresult = {}`
      expect(await execute(Number(port), add, 10_000)).toMatchObject({ kind: 'mcp' })

      const second = blenderDev(cwd, ['gui', '--port', port])
      expect(second).toMatchObject({ ok: true, data: { reused: true, owned: true, pid } })
      const kept = `import bpy\nresult = {"found": "${marker}" in bpy.data.objects}`
      expect(await execute(Number(port), kept, 10_000)).toMatchObject({ result: { found: true } })
    } finally {
      expect(blenderDev(cwd, ['gui', 'stop', '--port', port])).toMatchObject({ ok: true })
      expect((await probe(Number(port), 1000)).kind).toBe('none')
    }
  })
})
