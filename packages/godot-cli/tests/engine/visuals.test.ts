import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
// image sheet reads screenshots where agents leave them: in its checkout, or, from a worktree, in
// the main checkout, where a coordinator or another agent keeps its shots, or in the project's
// user:// folder, where scenarios save them by default. It writes in its own checkout or the main
// checkout's .tmp.
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { sheetCommand, tileArguments } from '../../src/engine/visuals.ts'
import { imageArgument } from '../../src/image/paths.ts'
import { fixture } from '../support/fixtures.ts'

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
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      const result = await execute('image sheet', { out: '.tmp/sheet.png', images: [image] }, wt)
      expect(result.error).toBeNull()
    }
    expect(existsSync(join(wt, '.tmp/sheet.png'))).toBe(true)
    // The output may go to the main checkout's .tmp, by absolute path, but not elsewhere in it.
    const shared = await execute(
      'image sheet',
      { out: join(root, '.tmp/research/sheet.png'), images: ['.tmp/own.png'] },
      wt,
    )
    expect(shared.error).toBeNull()
    expect(existsSync(join(root, '.tmp/research/sheet.png'))).toBe(true)
    const outside = await execute(
      'image sheet',
      { out: join(root, 'sheet.png'), images: ['.tmp/own.png'] },
      wt,
    )
    expect(outside.error?.code).toBe('PATH_OUTSIDE_WORKSPACE')
    const elsewhere = await execute(
      'image sheet',
      { out: '.tmp/x.png', images: [join(root, '../elsewhere.png')] },
      wt,
    )
    expect(elsewhere.error?.code).toBe('PATH_OUTSIDE_WORKSPACE')
  },
)

it.skipIf(!magick)(
  'image sheet replaces a file under .tmp/, and one elsewhere only with overwrite',
  async () => {
    const repo = fixture({ 'project.godot': 'config_version=5\n' })
    cleanup.push(repo.close)
    const root = repo.ws.root
    shot(join(root, '.tmp/a.png'), 'red')
    shot(join(root, 'art/a.png'), 'blue')
    const images = ['.tmp/a.png']
    for (const pass of ['first', 'again']) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      const result = await execute('image sheet', { out: '.tmp/sheet.png', images }, root)
      expect({ pass, error: result.error }).toEqual({ pass, error: null })
    }
    const refused = await execute('image sheet', { out: 'art/a.png', images }, root)
    expect(refused.error?.code).toBe('OUTPUT_EXISTS')
    expect(refused.error?.message).toContain('--overwrite')
    const replaced = await execute(
      'image sheet',
      { out: 'art/a.png', images, overwrite: true },
      root,
    )
    expect(replaced.error).toBeNull()
    const folder = await execute('image sheet', { out: 'art/', images }, root)
    expect(folder.data).toMatchObject({ output: join(root, 'art/sheet.png') })
  },
)

it.skipIf(!magick)(
  "image sheet given no --out writes sheet.png in the job's folder and names it",
  async () => {
    const repo = fixture({ 'project.godot': 'config_version=5\n' })
    cleanup.push(repo.close)
    const root = repo.ws.root
    shot(join(root, '.tmp/shots/a.png'), 'red')
    shot(join(root, '.tmp/shots/b.png'), 'blue')
    const images = ['.tmp/shots/a.png', '.tmp/shots/b.png']
    const result = await execute('image sheet', { images }, root)
    expect(result.error).toBeNull()
    const { output } = z.looseObject({ output: z.string() }).parse(result.data)
    expect(output.startsWith(repo.ws.state)).toBe(true)
    expect(existsSync(output)).toBe(true)
  },
)

it('image sheet refuses an --out that is one of its images, even under .tmp/', async () => {
  const repo = fixture({ 'project.godot': 'config_version=5\n', '.tmp/shots/a.png': 'a' })
  cleanup.push(repo.close)
  const root = repo.ws.root
  const out = '.tmp/shots/a.png'
  const result = await execute('image sheet', { out, images: [`${out}=Dusk`] }, root)
  expect(result.error?.code).toBe('OUTPUT_IS_IMAGE')
  expect(readFileSync(join(root, out), 'utf8')).toBe('a')
})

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

/**
 * Runs `body` with the process in `directory`, as the CLI runs in the shell's.
 * @param directory - The directory.
 * @param body - The body.
 * @returns The t.
 */
function inDirectory<T>(directory: string, body: () => T): T {
  const home = process.cwd()
  process.chdir(directory)
  try {
    return body()
  } finally {
    process.chdir(home)
  }
}

it("a relative image path is taken from the shell's directory, as its glob would be", () => {
  const repo = fixture({ '.tmp/evidence/532/port/idle.png': '' })
  cleanup.push(repo.close)
  const ctx = { ws: repo.ws, env: {}, signal: new AbortController().signal }
  const evidence = join(repo.ws.root, '.tmp/evidence/532')
  inDirectory(evidence, () => {
    expect(imageArgument(ctx, 'port/idle.png=Idle')).toEqual({
      source: join(evidence, 'port/idle.png'),
      label: 'Idle',
    })
  })
})

it('a refused image path names where it resolved and the checkout it was checked against', () => {
  const repo = fixture({ 'shots/a.png': '' })
  cleanup.push(repo.close)
  const ctx = { ws: repo.ws, env: {}, signal: new AbortController().signal }
  const root = repo.ws.root
  inDirectory(join(root, 'shots'), () => {
    expect(() => imageArgument(ctx, '../../a.png')).toThrow(`(${root})`)
    expect(() => imageArgument(ctx, '../../a.png')).toThrow(join(root, '../a.png'))
  })
})

/**
 * Godot's data folder put under `data`, and the environment that puts it there: XDG_DATA_HOME's on
 * Linux, the home's Library on macOS.
 * @param data - The data.
 * @returns Godot's data folder put under `data`, and the environment that puts it there.
 */
function godotData(data: string): { folder: string; env: Record<string, string> } {
  return process.platform === 'darwin'
    ? { folder: join(data, 'Library/Application Support/Godot'), env: { HOME: data } }
    : { folder: join(data, 'godot'), env: { XDG_DATA_HOME: data } }
}

const privateDataDirectory = process.platform === 'darwin' ? 'home' : 'data'

it("an image may be in the project's user:// folder, by user:// path or the resolved one", () => {
  const repo = fixture({
    'project.godot': 'config_version=5\n\n[application]\n\nconfig/name="Fixture Game"\n',
  })
  cleanup.push(repo.close)
  const data = mkdtempSync(join(tmpdir(), 'user-data-'))
  cleanup.push(() => {
    rmSync(data, { recursive: true, force: true })
  })
  const { folder } = godotData(join(repo.ws.state, privateDataDirectory))
  const { folder: humanFolder, env } = godotData(data)
  const human = join(humanFolder, 'app_userdata/Fixture Game')
  mkdirSync(human, { recursive: true })
  writeFileSync(join(human, 'human.png'), '')
  const user = join(folder, 'app_userdata/Fixture Game')
  mkdirSync(join(user, 'scenario'), { recursive: true })
  writeFileSync(join(user, 'scenario/a.png'), '')
  writeFileSync(join(data, 'other.png'), '')
  symlinkSync(join(data, 'other.png'), join(user, 'scenario/out.png'))
  const ctx = { ws: repo.ws, env, signal: new AbortController().signal }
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
  expect(() => imageArgument(ctx, 'user://human.png')).toThrow(/No file/u)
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

it('a montage lays its tiles out at most `columns` wide, and no wider than its tiles', () => {
  const montage = sheetCommand(['a.png', 'b.png'], 3, 'out.png')
  expect(montage.slice(0, 4)).toEqual(['magick', 'montage', 'a.png', 'b.png'])
  expect(montage).toContain('2x')
})
