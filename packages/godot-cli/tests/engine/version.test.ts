import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { checkEngine } from '../../src/core/environment.ts'
import { useFixtures, waitLimitMs } from '../support/fixtures.ts'
import { instance } from '../support/shapes.ts'

const project = useFixtures()

/** Checks the stand-in engine, one `--version` try per timeout. */
type CheckEngine = (timeoutsMs: readonly number[]) => Promise<string>

/**
 * The ToolError a check rejects with.
 * @param check - Whether only to check.
 * @returns The ToolError a check rejects with.
 */
async function failure(check: Promise<unknown>): Promise<ToolError> {
  const error: unknown = await check.then(
    () => null,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(ToolError)
  return instance(ToolError, error)
}

/**
 * A stand-in Godot whose `--version` runs `body` with $n set to its call count, and a reader of
 * that count.
 * @param body - The body.
 * @param files - The project's files.
 * @returns A stand-in Godot whose `--version` runs `body` with $n set to its call count, and a
 *   reader of that count.
 */
function fakeGodot(
  body: string,
  files: Readonly<Record<string, string>> = {},
): { path: string; calls: () => number; check: CheckEngine } {
  const f = project(files)
  const path = join(f.ws.root, 'godot')
  const count = `${path}.count`
  writeFileSync(
    path,
    `#!/bin/sh\n[ "$1" = --warm ] && exit 0\nn=$(( $(cat "${count}" 2>/dev/null || echo 0) + 1 ))\necho "$n" > "${count}"\n${body}\n`,
  )
  chmodSync(path, 0o755)
  // Launched once, uncounted: macOS checks a new executable on its first launch, which can outlast
  // the probes' short timeouts and kill the stand-in before it runs
  Bun.spawnSync([path, '--warm'])
  return {
    path,
    calls: () => Number(readFileSync(count, 'utf8')),
    check: (timeoutsMs) => checkEngine(f.ws, path, {}, timeoutsMs),
  }
}

it('a probe that times out is retried with the next timeout and passes', async () => {
  const godot = fakeGodot('[ "$n" = 1 ] && exec sleep 600\necho 4.7.2.stable')
  await godot.check([200, waitLimitMs])
  expect(godot.calls()).toBe(2)
})

it('a probe that keeps timing out is a retryable ENGINE_VERSION_UNKNOWN, not UNSUPPORTED', async () => {
  const godot = fakeGodot('exec sleep 600')
  const error = await failure(godot.check([100, 200]))
  expect(error).toMatchObject({
    code: 'ENGINE_VERSION_UNKNOWN',
    retryable: true,
    details: {
      executable: godot.path,
      attempts: [
        { timeoutMs: 100, timedOut: true },
        { timeoutMs: 200, timedOut: true },
      ],
    },
  })
  expect(error.message).toContain('timed out after 200 ms (2 tries)')
  expect(godot.calls()).toBe(2)
})

it('a probe that prints no version is ENGINE_VERSION_UNKNOWN', async () => {
  const godot = fakeGodot('exit 0')
  const error = await failure(godot.check([waitLimitMs, waitLimitMs]))
  expect(error).toMatchObject({ code: 'ENGINE_VERSION_UNKNOWN', retryable: true })
  expect(error.message).toContain('printed no version')
})

it('a probe that fails names its exit code and output', async () => {
  const godot = fakeGodot('echo "cannot open display"\nexit 3')
  const error = await failure(godot.check([waitLimitMs]))
  expect(error).toMatchObject({
    code: 'ENGINE_VERSION_UNKNOWN',
    details: { attempts: [{ exitCode: 3, output: 'cannot open display\n' }] },
  })
  expect(error.message).toContain('exited 3')
})

it('only a version read below the minimum is ENGINE_VERSION_UNSUPPORTED, probed once', async () => {
  const godot = fakeGodot('echo 4.4.1.stable')
  await expect(godot.check([waitLimitMs, waitLimitMs])).rejects.toMatchObject({
    code: 'ENGINE_VERSION_UNSUPPORTED',
    retryable: false,
    details: { version: '4.4.1' },
  })
  expect(godot.calls()).toBe(1)
})

it('concurrent and later checks of one engine share a single probe', async () => {
  const godot = fakeGodot('sleep 0.2\necho 4.7.2.stable')
  await Promise.all([godot.check([waitLimitMs]), godot.check([waitLimitMs])])
  await godot.check([waitLimitMs])
  expect(godot.calls()).toBe(1)
})

it('a failed check is forgotten, so the next one probes again', async () => {
  const godot = fakeGodot('[ "$n" = 1 ] && exit 0\necho 4.7.2.stable')
  await expect(godot.check([waitLimitMs])).rejects.toMatchObject({ code: 'ENGINE_VERSION_UNKNOWN' })
  await godot.check([waitLimitMs])
  expect(godot.calls()).toBe(2)
})

// A .0 release prints no patch number (4.8.stable), which reads as patch 0.
it.each([
  ['4.8.stable', '4.8.0'],
  ['4.8.1.stable', '4.8.1'],
  ['4.7.2.stable.official.abc123', '4.7.2'],
])('the engine check reads %s as %s', async (printed, version) => {
  const above = JSON.stringify({ version: 1, engine: { minimumVersion: '4.9.0' } })
  const godot = fakeGodot(`echo ${printed}`, { 'godot-cli.json': above })
  await expect(godot.check([waitLimitMs])).rejects.toMatchObject({
    code: 'ENGINE_VERSION_UNSUPPORTED',
    details: { version },
  })
})

it('a .0 release without its patch number passes a floor of that release', async () => {
  const floor = JSON.stringify({ version: 1, engine: { minimumVersion: '4.8.0' } })
  const godot = fakeGodot('echo 4.8.stable.nixpkgs.6b1d9928d', { 'godot-cli.json': floor })
  await expect(godot.check([waitLimitMs])).resolves.toBe('4.8.0')
})
