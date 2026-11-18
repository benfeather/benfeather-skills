import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git } from 'dev-runtime'
// image sheet reads screenshots where agents leave them: in its checkout, or, from a worktree, in
// the main checkout's .tmp, where a coordinator or another agent keeps its shots, or in the
// project's user:// folder, where scenarios save them by default. It writes only in its own
// checkout.
import { afterEach, expect, it, vi } from 'vitest'

import { runOperation } from '../src/cli.ts'
import { execute, operations } from '../src/core/operations.ts'
import { imageArgument } from '../src/operations/image-paths.ts'
import { sheetCommand, tileArguments } from '../src/operations/visuals.ts'
import { fixture, defined } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const magick = Bun.which('magick') !== null

function shot(path: string, colour: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  Bun.spawnSync(['magick', '-size', '8x8', `xc:${colour}`, path])
}

it.skipIf(!magick)(
  "a worktree's image sheet reads shots from the main checkout's .tmp and writes there or its own",
  async () => {
    const repo = fixture({ 'project.godot': 'config_version=5\n' })
    cleanup.push(repo.close)
    const root = repo.ws.root
    const wt = join(root, '.tmp/worktrees/agent')
    git(root, ['worktree', 'add', '-q', '-b', 'agent', wt])
    cleanup.push(() => {
      git(root, ['worktree', 'remove', '--force', wt])
    })
    shot(join(root, '.tmp/research/a.png'), 'red')
    shot(join(root, '.tmp/research/b.png'), 'blue')
    shot(join(wt, '.tmp/own.png'), 'green')
    // One image a sheet, since a montage needs a font the fixture lacks.
    for (const image of [
      '.tmp/research/a.png',
      join(root, '.tmp/research/b.png'),
      '.tmp/own.png',
    ]) {
      const result = await execute('image sheet', { output: '.tmp/sheet.png', images: [image] }, wt)
      expect(result.error).toBeNull()
    }
    expect(existsSync(join(wt, '.tmp/sheet.png'))).toBe(true)
    // It writes over its own sheet, as above, but not an image it didn't write: a glob's first.
    const glob = await execute(
      'image sheet',
      { output: '.tmp/own.png', images: ['.tmp/research/a.png'] },
      wt,
    )
    expect(glob.error?.code).toBe('OUTPUT_EXISTS')
    // The output may go to the main checkout's .tmp, by absolute path, but not elsewhere in it.
    const shared = await execute(
      'image sheet',
      { output: join(root, '.tmp/research/sheet.png'), images: ['.tmp/own.png'] },
      wt,
    )
    expect(shared.error).toBeNull()
    expect(existsSync(join(root, '.tmp/research/sheet.png'))).toBe(true)
    const outside = await execute(
      'image sheet',
      { output: join(root, 'sheet.png'), images: ['.tmp/own.png'] },
      wt,
    )
    expect(outside.error?.code).toBe('PATH_OUTSIDE_WORKSPACE')
    const elsewhere = await execute(
      'image sheet',
      { output: '.tmp/x.png', images: [join(root, 'project.godot')] },
      wt,
    )
    expect(elsewhere.error?.code).toBe('PATH_OUTSIDE_WORKSPACE')
  },
  30_000,
)

it('an image argument is a file, or a file and the label after its =', () => {
  const repo = fixture({ 'shots/a=b.png': '', 'shots/c.png': '' })
  cleanup.push(repo.close)
  const ctx = { ws: repo.ws, env: {}, signal: new AbortController().signal }
  const root = repo.ws.root
  expect(imageArgument(ctx, 'shots/a=b.png')).toEqual({
    source: join(root, 'shots/a=b.png'),
    label: '',
  })
  expect(imageArgument(ctx, 'shots/c.png=Dusk = late')).toEqual({
    source: join(root, 'shots/c.png'),
    label: 'Dusk = late',
  })
  expect(() => imageArgument(ctx, 'shots/none.png=x')).toThrow('No file shots/none.png=x')
})

it("an image may be in the project's user:// folder, by user:// path or the resolved one", () => {
  const repo = fixture({
    'project.godot': 'config_version=5\n\n[application]\n\nconfig/name="Fixture Game"\n',
  })
  cleanup.push(repo.close)
  const data = mkdtempSync(join(tmpdir(), 'user-data-'))
  cleanup.push(() => {
    rmSync(data, { recursive: true, force: true })
  })
  const user = join(data, 'godot/app_userdata/Fixture Game')
  mkdirSync(join(user, 'scenario'), { recursive: true })
  writeFileSync(join(user, 'scenario/a.png'), '')
  writeFileSync(join(data, 'other.png'), '')
  symlinkSync(join(data, 'other.png'), join(user, 'scenario/out.png'))
  const ctx = { ws: repo.ws, env: { XDG_DATA_HOME: data }, signal: new AbortController().signal }
  const source = join(user, 'scenario/a.png')
  expect(imageArgument(ctx, 'user://scenario/a.png')).toEqual({ source, label: '' })
  expect(imageArgument(ctx, `${source}=Dusk`)).toEqual({ source, label: 'Dusk' })
  // Only that folder: not the rest of the data folder, nor a link out of it.
  for (const outside of [
    join(data, 'other.png'),
    'user://../../../other.png',
    'user://scenario/out.png',
  ])
    expect(() => imageArgument(ctx, outside)).toThrow(/outside/u)
  expect(() => imageArgument(ctx, 'user://scenario/none.png')).toThrow(/No file/u)
})

it('the CLI waits for a failed sheet and ends its output with that failure', async () => {
  const repo = fixture({ 'project.godot': 'config_version=5\n' })
  cleanup.push(repo.close)
  repo.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none' }))
  const home = process.cwd()
  process.chdir(repo.ws.root)
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await runOperation(
      defined(operations.get('image sheet')),
      ['.tmp/x.png', '/etc/hostname'],
      () => Promise.resolve(''),
      { json: false, quiet: false },
    )
    const text = error.mock.calls.map((call) => call.join(' ')).join('\n')
    expect(process.exitCode).toBe(1)
    expect(text).toContain('PATH_OUTSIDE_WORKSPACE')
    // Read through tail, the last line must not pass for a job that is still running.
    expect(text.split('\n').at(-1)).toMatch(/^job: \S+ failed: PATH_OUTSIDE_WORKSPACE$/u)
  } finally {
    error.mockRestore()
    process.chdir(home)
    process.exitCode = 0
  }
})

it('a tile shrinks unless native, pads among several, and takes a caption in the given font', () => {
  expect(tileArguments(true, 1, '', null)).toEqual([])
  expect(tileArguments(false, 1, '', null)).toEqual(['-resize', '960x>'])
  expect(tileArguments(false, 2, '', null)).toEqual([
    '-resize',
    '480x270>',
    '-background',
    'black',
    '-gravity',
    'center',
    '-extent',
    '480x270',
  ])
  const captioned = tileArguments(true, 1, 'Dusk', 'Mono')
  expect(captioned.slice(0, 2)).toEqual(['-font', 'Mono'])
  expect(captioned.at(-1)).toBe(' Dusk ')
})

it('a caption with no font is refused, since magick has no default font on every machine', () => {
  expect(() => tileArguments(true, 1, 'Dusk', null)).toThrow(/font/u)
  expect(tileArguments(true, 1, '', null)).toEqual([])
})

it('one tile is the sheet as it is; several make a montage at most `columns` wide', () => {
  expect(sheetCommand(['a.png'], 3, 'out.png')).toEqual([
    'magick',
    'a.png',
    '-set',
    'comment',
    'godot-dev image sheet',
    'PNG24:out.png',
  ])
  const montage = sheetCommand(['a.png', 'b.png'], 3, 'out.png')
  expect(montage.slice(0, 4)).toEqual(['magick', 'montage', 'a.png', 'b.png'])
  expect(montage).toContain('2x')
})
