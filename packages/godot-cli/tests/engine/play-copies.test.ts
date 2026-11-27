// play --copies watches each copy start, as play does one: a group with a copy that opens no window
// is stopped whole, and fails naming each copy's failure.
import { join } from 'node:path'

import { alive } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import { startProcess, stopProcess } from '../../src/editor/processes.ts'
import { copiesStarted } from '../../src/engine/play-copies.ts'
import { fixture } from '../support/fixtures.ts'

const renderer = 'Vulkan 1.4.0 - Forward+ - Using Device #0: Fake - Card'
const allFailed = 'ERROR: Unable to create DisplayServer, all display drivers failed.'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close()
})

// Writes copy $2's exit marker as $1 through a rename, as the worker does, so the watcher never
// reads one half written
const mark = 'mark() { echo "$1" >"$DIR/$2.exit.tmp" && mv "$DIR/$2.exit.tmp" "$DIR/$2.exit"; }'

/**
 * A play worker started as a shell running `lines` in a fresh checkout, writing its copies' logs
 * and exit markers in $DIR as the real one does.
 */
function group(lines: readonly string[]) {
  const f = fixture({ 'project.godot': '[application]\n' })
  cleanup.push(f.close)
  const ctx: Context = { ws: f.ws, signal: new AbortController().signal, env: process.env }
  const dir = join(f.ws.root, '.tmp/godot-dev/play/1')
  const script = ['mkdir -p "$DIR"', mark, ...lines].join('\n')
  const worker = startProcess(ctx, 'play', ['sh', '-c', script], { ...process.env, DIR: dir })
  cleanup.push(() => stopProcess(ctx, 'play'))
  return { ctx, worker, dir }
}

/** The error copiesStarted fails with, or null when it took the group as running. */
function watched(made: Readonly<ReturnType<typeof group>>, copies: number, waitMs?: number) {
  return copiesStarted(made.ctx, { ...made, copies }, { DISPLAY: ':0' }, waitMs).then(
    () => null,
    (error: unknown) => error,
  )
}

it('takes a group as running once each copy names its renderer', async () => {
  const made = group([
    `echo '${renderer}' >"$DIR/copy_1.log"`,
    'sleep 0.3',
    `echo '${renderer}' >"$DIR/copy_2.log"`,
    'exec sleep 30',
  ])
  expect(await watched(made, 2)).toBeNull()
  expect(alive(made.worker.pid, made.worker.identity)).toBe(true)
})

it('stops the whole group when a later copy opens no window, naming that copy', async () => {
  const made = group([
    `echo '${renderer}' >"$DIR/copy_1.log"`,
    `echo '${allFailed}' >"$DIR/copy_2.log"`,
    'mark 255 copy_2',
    'exec sleep 30',
  ])
  const failed = await watched(made, 2)
  expect(failed).toMatchObject({ code: 'DISPLAY_UNAVAILABLE' })
  expect(String(failed)).toMatch(/1 of 2 copies.*Copy 2: Godot opened no window.*DISPLAY=:0/u)
  expect(String(failed)).not.toContain('Copy 1:')
  expect(alive(made.worker.pid, made.worker.identity)).toBe(false)
})

it('fails PLAY_EXITED for a host that exits as it starts, naming the copies it kept from starting', async () => {
  const made = group(['echo boom >"$DIR/copy_1.log"', 'mark 3 copy_1', 'exit 1'])
  const failed = await watched(made, 2)
  expect(failed).toMatchObject({ code: 'PLAY_EXITED' })
  expect(String(failed)).toMatch(/2 of 2 copies.*Copy 1: .*exit 3.*Copy 2: .*never started/u)
})

it('fails PLAY_EXITED at once for a later copy that exits as it starts, while the others play on', async () => {
  const made = group([
    `echo '${renderer}' >"$DIR/copy_1.log"`,
    'echo boom >"$DIR/copy_2.log"',
    'mark 3 copy_2',
    'exec sleep 30',
  ])
  const started = Date.now()
  const failed = await watched(made, 2)
  expect(failed).toMatchObject({ code: 'PLAY_EXITED' })
  expect(String(failed)).toMatch(/1 of 2 copies.*Copy 2: The game exited as it started.*exit 3/u)
  expect(Date.now() - started).toBeLessThan(3000)
  expect(alive(made.worker.pid, made.worker.identity)).toBe(false)
})

it('takes a copy still alive when its wait runs out as running', async () => {
  const made = group(['touch "$DIR/copy_1.log"', 'exec sleep 30'])
  expect(await watched(made, 1, 300)).toBeNull()
})

it('names how the host ended when it dies after its watch, before the next copy starts', async () => {
  const made = group([
    `echo '${renderer}' >"$DIR/copy_1.log"`,
    'sleep 0.5',
    'mark 1 copy_1',
    'exit 1',
  ])
  const failed = await watched(made, 2)
  expect(String(failed)).toMatch(
    /Copy 2: It never started.*after the host, copy 1, ended \(exit 1\)/u,
  )
})

it('says a copy the worker stopped was stopped, not an exit status', async () => {
  const made = group([
    `echo '${renderer}' >"$DIR/copy_1.log"`,
    'echo boom >"$DIR/copy_2.log"',
    'mark stopped copy_2',
    'exec sleep 30',
  ])
  const failed = await watched(made, 2)
  expect(String(failed)).toMatch(/Copy 2: .*stopped with the play worker/u)
  expect(String(failed)).not.toContain('exit stopped')
})
