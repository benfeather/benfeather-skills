// Where Godot keeps its user data, and the private copy an agent's editor gets.
import { existsSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import {
  godotDataEnvironment,
  godotDataRoot,
  worktreeEditorEnvironment,
} from '../../src/core/godot-data.ts'
import { fixture } from '../support/fixtures.ts'
import { onPlatform } from '../support/platform.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it("a Mac's Godot data lies in its home's Application Support, Linux's under XDG_DATA_HOME", async () => {
  expect(await onPlatform('darwin', () => godotDataRoot({ HOME: '/home/user' }))).toBe(
    '/home/user/Library/Application Support',
  )
  expect(await onPlatform('linux', () => godotDataRoot({ HOME: '/home/user' }))).toBe(
    '/home/user/.local/share',
  )
  expect(
    await onPlatform('linux', () => godotDataRoot({ HOME: '/home/user', XDG_DATA_HOME: '/data' })),
  ).toBe('/data')
})

it("an agent's private Godot data is its own home on a Mac, its own data folder on Linux", async () => {
  const f = fixture()
  cleanup.push(f.close)
  expect(await onPlatform('darwin', () => godotDataEnvironment(f.ws))).toEqual({
    HOME: join(f.ws.state, 'home'),
  })
  expect(await onPlatform('linux', () => godotDataEnvironment(f.ws))).toEqual({
    XDG_DATA_HOME: join(f.ws.state, 'data'),
  })
})

it("a worktree's editor shares the caller's editor registry, again and again", async () => {
  const f = fixture()
  cleanup.push(f.close)
  const shared = { XDG_DATA_HOME: join(f.ws.state, 'shared') }
  const run = () => onPlatform('linux', () => worktreeEditorEnvironment(f.ws, shared))
  const env = await run()
  expect(await run()).toEqual(env)
  const link = join(f.ws.state, 'data/godot-mcp-toolkit')
  expect(existsSync(link)).toBe(true)
  expect(realpathSync(link)).toBe(realpathSync(join(shared.XDG_DATA_HOME, 'godot-mcp-toolkit')))
})

it("a worktree whose registry link points elsewhere fails, rather than hide the caller's editors", async () => {
  const f = fixture()
  cleanup.push(f.close)
  mkdirSync(join(f.ws.state, 'data/elsewhere'), { recursive: true })
  symlinkSync(join(f.ws.state, 'data/elsewhere'), join(f.ws.state, 'data/godot-mcp-toolkit'))
  const shared = { XDG_DATA_HOME: join(f.ws.state, 'shared') }
  await expect(
    onPlatform('linux', () => worktreeEditorEnvironment(f.ws, shared)),
  ).rejects.toMatchObject({ code: 'EEXIST' })
})
