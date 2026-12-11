import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
// Asset moves, run in this process on a fixture repository.
import { afterEach, expect, it } from 'vitest'

import { fixture } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

function setup(files: Readonly<Record<string, string>>) {
  const f = fixture(files)
  cleanup.push(f.close)
  return f.ws.root
}

it('assets move takes the sidecars along and points the .import at the new path', async () => {
  const root = setup({
    'art/a.png': 'png',
    'art/a.png.import': '[deps]\n\nsource_file="res://art/a.png"\n',
    'art/taken.png': 'png',
  })
  const move = (to: string) =>
    inProcess(root, 'assets move', { from: 'art/a.png', to }, process.env)
  expect((await move('art/taken.png')).error?.code).toBe('DESTINATION_EXISTS')
  const result = await move('art/moved/b.png')
  expect(result.error).toBeNull()
  expect(existsSync(join(root, 'art/a.png'))).toBe(false)
  expect(existsSync(join(root, 'art/moved/b.png.uid'))).toBe(false)
  expect(readFileSync(join(root, 'art/moved/b.png.import'), 'utf8')).toContain(
    'source_file="res://art/moved/b.png"',
  )
  expect(git(root, ['status', '--porcelain'])).toContain('R  art/a.png -> art/moved/b.png')
})

it('assets move of a file Godot imports nothing for moves it alone', async () => {
  const root = setup({ 'game/a.gd': 'extends Node\n' })
  const result = await inProcess(
    root,
    'assets move',
    { from: 'game/a.gd', to: 'game/b.gd' },
    process.env,
  )
  expect(result.error).toBeNull()
  expect(readFileSync(join(root, 'game/b.gd'), 'utf8')).toBe('extends Node\n')
  expect(existsSync(join(root, 'game/b.gd.import'))).toBe(false)
})
