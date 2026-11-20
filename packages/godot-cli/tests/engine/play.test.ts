// play on a checkout that landed branches without an import.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { cache, fakeEngine } from '../support/fake-engine.ts'
import { fixture, isolation } from '../support/fixtures.ts'

// A game that names its renderer as its window comes up, then plays on.
const running = "echo 'Vulkan 1.4.0 - Forward+ - Using Device #0: Fake - Card'\nexec sleep 30"

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it.skipIf(!isolation)(
  'play imports a class cache that landed branches left stale before it starts the game',
  async () => {
    // Without the import, every script naming HivePlanner fails to compile: a blank screen.
    const f = fixture({ 'project.godot': '[application]\n', 'a.gd': 'class_name HivePlanner\n' })
    cleanup.push(f.close)
    f.write('fresh_cache.cfg', cache([['HivePlanner', 'a.gd']]))
    process.env['GODOT'] = playingEngine(f.ws.root, running)
    cleanup.push(() => {
      delete process.env['GODOT']
    })
    const played = await execute('play', {}, f.ws.root)
    await execute('process stop', { name: 'play' }, f.ws.root)
    expect(played.data).toMatchObject({
      name: 'play',
      importCache: { imported: true, classes: ['HivePlanner'] },
    })
    expect(played.jobId).not.toBeNull()
  },
  60_000,
)

/**
 * A godot that hands its version and headless runs (the import) to the fake engine, and plays as
 * `body` says.
 */
function playingEngine(root: string, body: string): string {
  const path = join(root, '.tmp/playing-godot')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    `#!/bin/sh\ncase " $* " in *" --headless "* | *" --version "*) exec "${fakeEngine(root)}" "$@" ;; esac\n${body}\n`,
  )
  chmodSync(path, 0o755)
  return path
}

/** Plays with a godot that behaves as `body` says, and stops it after. */
async function playWith(body: string) {
  const f = fixture({ 'project.godot': '[application]\n' })
  cleanup.push(f.close)
  process.env['GODOT'] = playingEngine(f.ws.root, body)
  cleanup.push(() => {
    delete process.env['GODOT']
  })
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
