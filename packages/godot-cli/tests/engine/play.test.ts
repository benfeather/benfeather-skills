// play on a checkout that landed branches without an import.
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { memoryPool, poolStatus } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { godotPool } from '../../src/core/engine-limits.ts'
import { lease } from '../../src/core/locks.ts'
import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { holdSlots } from '../support/admissions.ts'
import { cache, fakeEngine } from '../support/fake-engine.ts'
import { fixture, isolation } from '../support/fixtures.ts'

// A game that names its renderer as its window comes up, then plays on.
const running = "echo 'Vulkan 1.4.0 - Forward+ - Using Device #0: Fake - Card'\nexec sleep 30"

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/** A checkout whose class cache lacks HivePlanner, as one that landed branches without an import. */
function staleCheckout() {
  // Without the import, every script naming HivePlanner fails to compile: a blank screen.
  const f = fixture({ 'project.godot': '[application]\n', 'a.gd': 'class_name HivePlanner\n' })
  cleanup.push(f.close)
  f.write('fresh_cache.cfg', cache([['HivePlanner', 'a.gd']]))
  return f
}

/** Uses a godot that behaves as `body` says (playingEngine) for the rest of the test. */
function useEngine(root: string, body: string, headless = '') {
  process.env['GODOT'] = playingEngine(root, body, headless)
  cleanup.push(() => {
    delete process.env['GODOT']
  })
}

/** Has `command` hold the checkout lease, as an agent's run does, for the rest of the test. */
async function holdCheckout(state: string, command: string) {
  cleanup.push(await lease(join(state, 'locks/workspace'), command))
}

it.skipIf(!isolation)(
  'play imports a class cache that landed branches left stale, holding the checkout lease for that import alone',
  async () => {
    const f = staleCheckout()
    const lock = join(f.ws.state, 'locks/workspace')
    const leased = join(f.ws.root, '.tmp/imported-under-lease')
    useEngine(f.ws.root, running, `[ -d "${lock}" ] && touch "${leased}"`)
    const played = await execute('play', {}, f.ws.root)
    const released = !existsSync(lock)
    await execute('process stop', { name: 'play' }, f.ws.root)
    expect(played.data).toMatchObject({
      name: 'play',
      importCache: { imported: true, classes: ['HivePlanner'] },
    })
    expect(played.jobId).not.toBeNull()
    expect(existsSync(leased)).toBe(true)
    // The game plays on once its import is done, holding up no other run.
    expect(released).toBe(true)
  },
  60_000,
)

it.skipIf(!isolation)(
  'play starts the game at once while a scenario run holds the checkout lease',
  async () => {
    const f = fixture({ 'project.godot': '[application]\n' })
    cleanup.push(f.close)
    useEngine(f.ws.root, running)
    await holdCheckout(f.ws.state, 'scenario run')
    const played = await execute('play', {}, f.ws.root)
    await execute('process stop', { name: 'play' }, f.ws.root)
    expect(played.error).toBeNull()
    expect(played.data).toMatchObject({ name: 'play', state: 'running' })
  },
  60_000,
)

it.skipIf(!isolation)(
  'play starts on a stale import, saying so, rather than import under a scenario run holding the checkout lease',
  async () => {
    const f = staleCheckout()
    const imported = join(f.ws.root, '.tmp/imported')
    useEngine(f.ws.root, running, `touch "${imported}"`)
    await holdCheckout(f.ws.state, 'scenario run')
    const played = await execute('play', {}, f.ws.root)
    await execute('process stop', { name: 'play' }, f.ws.root)
    expect(played.error).toBeNull()
    expect(played.data).toMatchObject({
      importCache: { skipped: true, classes: ['HivePlanner'] },
    })
    expect((played.data as { importCache: { reason: string } }).importCache.reason).toContain(
      'scenario run',
    )
    expect(existsSync(imported)).toBe(false)
  },
  60_000,
)

/**
 * A godot that hands its version and headless runs (the import) to the fake engine, running the
 * `headless` shell line before each headless run, and plays as `body` says.
 */
function playingEngine(root: string, body: string, headless = ''): string {
  const path = join(root, '.tmp/playing-godot')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    `#!/bin/sh\ncase " $* " in *" --headless "*) ${headless}\n exec "${fakeEngine(root)}" "$@" ;; *" --version "*) exec "${fakeEngine(root)}" "$@" ;; esac\n${body}\n`,
  )
  chmodSync(path, 0o755)
  return path
}

/** Plays with a godot that behaves as `body` says, and stops it after. */
async function playWith(body: string) {
  const f = fixture({ 'project.godot': '[application]\n' })
  cleanup.push(f.close)
  useEngine(f.ws.root, body)
  const played = await execute('play', {}, f.ws.root)
  await execute('process stop', { name: 'play' }, f.ws.root)
  return played
}

it.skipIf(!isolation)(
  'play fails DISPLAY_UNAVAILABLE when Godot opens no window, rather than report it running',
  async () => {
    const played = await playWith(
      [
        "echo 'ERROR: X11 Display is not available'",
        'echo "ERROR: Can\'t connect to a Wayland display."',
        "echo 'ERROR: Unable to create DisplayServer, all display drivers failed.'",
        'exit 255',
      ].join('\n'),
    )
    expect(played.error).toMatchObject({ code: 'DISPLAY_UNAVAILABLE' })
    expect(played.error?.message).toContain("Can't connect to a Wayland display")
    expect(played.error?.message).toMatch(/Log: .*play-\d+\.log/u)
  },
  60_000,
)

it.skipIf(!isolation)(
  'play fails PLAY_EXITED when the game exits as it starts',
  async () => {
    const played = await playWith("echo 'boom'\nexit 3")
    expect(played.error).toMatchObject({ code: 'PLAY_EXITED' })
  },
  60_000,
)

it.skipIf(!isolation)(
  'play reports the game running once Godot names its renderer',
  async () => {
    const played = await playWith(running)
    expect(played.error).toBeNull()
    expect(played.data).toMatchObject({ name: 'play', state: 'running' })
  },
  60_000,
)

it.skipIf(!isolation)(
  'play --copies fails the group DISPLAY_UNAVAILABLE when a copy opens no window, stopping the rest',
  async () => {
    const f = fixture({ 'project.godot': '[application]\n' })
    cleanup.push(f.close)
    // The first copy hosts and draws; each later one finds no display.
    const host = join(f.ws.root, '.tmp/hosted')
    const body = `if mkdir "${host}" 2>/dev/null; then echo Hosting; ${running}; fi\necho 'ERROR: Unable to create DisplayServer, all display drivers failed.'\nexit 255`
    process.env['GODOT'] = playingEngine(f.ws.root, body)
    cleanup.push(() => {
      delete process.env['GODOT']
    })
    const played = await execute('play', { copies: 2 }, f.ws.root)
    expect(played.error).toMatchObject({ code: 'DISPLAY_UNAVAILABLE' })
    expect(played.error?.message).toMatch(/1 of 2 copies.*Copy 2: Godot opened no window/u)
    const stopped = await execute('process stop', { name: 'play' }, f.ws.root)
    expect(stopped.data).toMatchObject({ stopped: false })
  },
  60_000,
)

it.skipIf(!isolation)(
  'play starts at once over a full slot pool, registered as a holder beside the run that filled it (ADR 0005)',
  async () => {
    const f = fixture({ 'project.godot': '[application]\n' })
    cleanup.push(f.close)
    useEngine(f.ws.root, running)
    vi.stubEnv('GODOT_DEV_SLOTS', '1')
    cleanup.push(() => {
      vi.unstubAllEnvs()
    })
    const scenario = await holdSlots(f.ws, 1, 'scenario run')
    cleanup.push(() => void scenario.release())
    const holders = (pool: ReturnType<typeof memoryPool>) =>
      poolStatus(pool)
        .holders.filter((holder) => holder.stale !== true)
        .map((holder) => holder.operation)
    const played = await execute('play', {}, f.ws.root)
    const slots = holders(godotPool(f.ws))
    const memory = holders(memoryPool())
    await execute('process stop', { name: 'play' }, f.ws.root)
    expect(played.error).toBeNull()
    expect(slots).toEqual(expect.arrayContaining(['scenario run', 'play']))
    expect(memory).toContain('play')
  },
  60_000,
)
