// A started holder (an editor, Blender's GUI) as a reader in another pid namespace
// sees it once the tool that admitted it has stopped beating its records: live while it runs, and
// given back once it exits.
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { admit, poolDirectory, type Run, type Workspace } from '../src/index.ts'
import { readJson } from '../src/json-file.ts'
import { reap } from '../src/reap.ts'
import { caller, headless, pools, scratch } from './admission-support.ts'
import { elsewhere, staleLater } from './foreign-job.ts'

const games: Bun.Subprocess[] = []
afterEach(async () => {
  for (const game of games.splice(0)) {
    game.kill()
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    await game.exited
  }
})

/**
 * An editor, as a started holder: a process that runs until it is killed.
 * @returns The game.
 */
function startGame(): Bun.Subprocess {
  const game = Bun.spawn(['sleep', '30'])
  games.push(game)
  return game
}

/**
 * An editor's run: one engine, held by the process its launch starts.
 * @returns The run.
 */
const editorRun = (): Run & Readonly<{ holder: 'started' }> => ({
  operation: 'editor',
  engines: [headless()],
  holder: 'started',
  inside: caller(),
})

/**
 * The folders a started holder's records live in: its slots, its memory claim, its admission.
 * @param ws - The checkout.
 * @returns The folders.
 */
const folders = (ws: Workspace): string[] => [
  join(poolDirectory(ws, pools()), 'holders'),
  join(pools(), 'memory', 'holders'),
  join(pools(), 'admissions'),
]

/**
 * Every record file a started holder keeps.
 * @param ws - The checkout.
 * @returns The record files.
 */
const recordFiles = (ws: Workspace): string[] =>
  folders(ws).flatMap((folder) => readdirSync(folder).map((name) => join(folder, name)))

/**
 * Rewrites each record as a process in another pid namespace recorded it, whose pid none sees.
 * @param files - The record files.
 */
function seenFromElsewhere(files: readonly string[]): void {
  for (const file of files) {
    const record = readJson<object>(file)
    writeFileSync(file, JSON.stringify({ ...record, namespace: elsewhere }))
  }
}

it("a started process's grants stay live to a reader in another pid namespace for as long as it runs (#291)", async () => {
  const ws = scratch()
  const game = startGame()
  await admit(ws, editorRun(), () => Promise.resolve({ pid: game.pid }))
  const [slots, memory] = folders(ws)
  seenFromElsewhere(recordFiles(ws))
  const look = () => [...reap(String(slots)), ...reap(String(memory))]
  expect(look()).toHaveLength(2)
  // Long enough for its keeper to beat, which the tool that admitted it no longer does.
  await Bun.sleep(100)
  expect(staleLater(look)).toHaveLength(2)
})

it("a started process's grants are given back once it exits, also to a reader in another pid namespace (#291)", async () => {
  const ws = scratch()
  const game = startGame()
  await admit(ws, editorRun(), () => Promise.resolve({ pid: game.pid }))
  const files = recordFiles(ws)
  seenFromElsewhere(files)
  game.kill()
  await game.exited
  await expect.poll(() => files.filter((file) => existsSync(file))).toEqual([])
})
