import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { afterEach, expect, it } from 'vitest'

import type * as Memory from '../src/memory.ts'
import type { MemoryLimit } from '../src/memory.ts'
import { checkout } from './fixtures.ts'
import { onPlatform } from './platform.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/**
 * An environment whose PATH holds a stand-in systemd-run that runs `probe` for a scope probe (its
 * arguments in $@), and a stand-in systemctl that shows `shown` for any unit.
 * @param probe - What the probe prints.
 * @param shown - What systemctl show prints.
 * @returns The environment.
 */
function systemd(probe: string, shown = ''): Record<string, string> {
  const { ws, close } = checkout()
  closing.push(close)
  const write = (name: string, body: string) => {
    writeFileSync(join(ws.root, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(ws.root, name), 0o755)
  }
  write('systemd-run', probe)
  write('systemctl', `[ "$2" = show ] && printf '${shown}'\nexit 0`)
  return { PATH: `${ws.root}:/usr/bin:/bin` }
}

/**
 * memory.ts as a new process loads it, its systemd unprobed.
 * @returns The module.
 */
const fresh = (): Promise<typeof Memory> => freshLoad(() => import('../src/memory.ts'))

const gib = 2 ** 30
const limit: MemoryLimit = {
  setting: 'engine.memoryGB',
  owner: 'test',
  processBytes: 2 * gib,
  totalBytes: 4 * gib,
  claimBytes: 4 * gib,
}

it("gives a run a scope beside the caller's where systemd takes --slice-inherit", async () => {
  const memory = await fresh()
  const env = systemd('exit 0')
  expect(await onPlatform('linux', () => memory.scopeSupport(env))).toBe('systemd')
  // A limit below any machine's scopeCeiling, so the MemoryMax shows the headroom, not this host's RAM.
  const scoped = memory.memoryScope(['godot'], { ...limit, totalBytes: gib }, env)
  expect(scoped.slice(0, 5)).toEqual([
    'systemd-run',
    '--user',
    '--scope',
    '--quiet',
    '--slice-inherit',
  ])
  expect(scoped).toContain(`MemoryMax=${String(1.25 * gib)}`)
  expect(scoped.at(-1)).toBe('godot')
  expect(memory.memoryScope(['godot'], undefined, env)).toEqual(['godot'])
})

it("gives a run a scope in the user manager's slice where systemd is older", async () => {
  const memory = await fresh()
  const env = systemd('case "$*" in *--slice-inherit*) exit 1;; esac; exit 0')
  await onPlatform('linux', () => memory.scopeSupport(env))
  expect(memory.memoryScope(['godot'], limit, env)).not.toContain('--slice-inherit')
})

it('leaves a run to the watchdog where systemd gives no scope, or is not there or Linux', async () => {
  for (const [platform, env] of [
    ['linux', systemd('exit 1')],
    ['linux', {}],
    ['darwin', systemd('exit 0')],
  ] as const) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each case loads the module afresh, which resets the last case's
    const memory = await fresh()
    // oxlint-disable-next-line eslint/no-await-in-loop -- onPlatform swaps the platform for one call at a time
    expect(await onPlatform(platform, () => memory.scopeSupport(env))).toBe('watchdog only')
    expect(memory.memoryScope(['godot'], limit, env)).toEqual(['godot'])
  }
  // Unless told, it reads this process's environment.
  expect((await fresh()).memoryScope(['godot'])).toEqual(['godot'])
})

it("caps a scope's MemoryMax at the machine's RAM less its reserve, or half a small one's", async () => {
  const { scopeCeiling } = await fresh()
  expect(scopeCeiling(64 * gib)).toBeGreaterThan(32 * gib)
  expect(scopeCeiling(2 * gib)).toBe(gib)
  expect(scopeCeiling()).toBeGreaterThan(0)
})

it('claims a learned peak with headroom, in whole steps, at least one', async () => {
  const { learnedClaimGB } = await fresh()
  expect(learnedClaimGB(2.4)).toBe(3)
  expect(learnedClaimGB(0)).toBe(0.5)
})

/** A run's scoped command, its scope's MemoryMax 4 GB. */
const scopedRun = [
  'systemd-run',
  '--user',
  '--scope',
  '--unit=run-1',
  '-p',
  `MemoryMax=${String(4 * gib)}`,
  '--',
  'godot',
]

it.each([
  [
    'at its MemoryMax',
    `Result=oom-kill\\nMemoryPeak=${String(4 * gib)}\\n`,
    /killed the run at its systemd scope's MemoryMax of 4 GB/u,
  ],
  [
    'under its MemoryMax',
    `Result=oom-kill\\nMemoryPeak=${String(gib)}\\n`,
    /ran out of memory before the run reached/u,
  ],
  ['with no MemoryPeak', 'Result=oom-kill\\nMemoryPeak=[not set]\\n', /either it reached/u],
])("names the OOM kill of a run's scope %s", async (_, shown, message) => {
  const { scopeVerdict } = await fresh()
  expect(scopeVerdict(scopedRun, limit, systemd('exit 0', shown))).toMatchObject({
    code: 'MEMORY_LIMIT',
    message: expect.stringMatching(message) as unknown,
  })
})

it('names no OOM kill for a scope that ended otherwise, or a run in none', async () => {
  const { scopeVerdict } = await fresh()
  expect(scopeVerdict(scopedRun, limit, systemd('exit 0', 'Result=exit-code\\n'))).toBeUndefined()
  expect(scopeVerdict(['godot'], limit)).toBeUndefined()
  expect(scopeVerdict(['systemd-run', 'godot'], limit)).toBeUndefined()
})
