import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { execute, operations } from '../../src/core/operations.ts'
import { jsonSort } from '../../src/format/format.ts'
import { lintSettings } from '../../src/format/line-limit.ts'
import type { LintConfig } from '../../src/format/line-limit.ts'
import { overLongLines } from '../../src/format/over-long-lines.ts'
import { rewrapComments } from '../../src/format/rewrap.ts'
import { loadOperations } from '../../src/registry.ts'
import { fixture, defined } from '../support/fixtures.ts'

await loadOperations()

const lint: LintConfig = { 'max-line-length': 100, 'tab-characters': 1, disable: [] }

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})
function setup(files: Readonly<Record<string, string>> = {}) {
  const f = fixture(files)
  fixtures.push(f)
  return f
}

/**
 * Whether a comment line hangs under the marker's text, with no extra space after it.
 * @param line - The line.
 * @param hang - The hang.
 * @returns Whether a comment line hangs under the marker's text, with no extra space after it.
 */
function hangsUnder(line: string, hang: string): boolean {
  return line.startsWith(`## ${hang}`) && line[3 + hang.length] !== ' '
}

it('JSON sorting recurses without reordering arrays and has a read-only check', () => {
  const f = setup({ 'data.json': '{"z":{"b":1,"a":2},"a":[{"z":1,"b":2},3,1]}\n' })
  expect(jsonSort(f.ws, ['data.json'], true)).toHaveLength(1)
  expect(readFileSync(join(f.ws.root, 'data.json'), 'utf8')).toContain('"z":{"b"')
  expect(jsonSort(f.ws, ['data.json'], false)).toEqual([])
  expect(
    z
      .looseObject({ a: z.array(z.unknown()) })
      .parse(JSON.parse(readFileSync(join(f.ws.root, 'data.json'), 'utf8'))).a[1],
  ).toBe(3)
  expect(jsonSort(f.ws, ['data.json'], true)).toEqual([])
})
it('JSON sorting excludes package metadata and commented editor configuration', () => {
  const f = setup({
    'package.json': '{"z":1,"a":2}',
    '.vscode/settings.json': '{//comment\n"z":1}',
  })
  expect(jsonSort(f.ws, ['package.json', '.vscode/settings.json'], true)).toEqual([])
})
it('invalid JSON is reported without overwriting the file', () => {
  const f = setup({ 'bad.json': '{bad' })
  expect(jsonSort(f.ws, ['bad.json'], false)).toEqual(['bad.json: not plain JSON'])
  expect(readFileSync(join(f.ws.root, 'bad.json'), 'utf8')).toBe('{bad')
})
it('long comments rewrap without modifying runner directives or code examples', () => {
  const prose = '## ' + 'words '.repeat(30).trim()
  const directive = '## two_copies.sh: TWO_COPIES_LATE=' + 'x'.repeat(120)
  const code = '## [codeblock]\n## ' + 'code '.repeat(35) + '\n## [/codeblock]'
  const result = rewrapComments(`${prose}\n${directive}\n${code}\n`, lint)
  expect(result).toContain(directive)
  expect(result).toContain(code)
  expect(defined(result.split('\n')[0]).length).toBeLessThanOrEqual(100)
  expect(rewrapComments(result, lint)).toBe(result)
})
it('a long list item rewraps whole, its continuation lines included', () => {
  for (const [marker, next] of [
    ['-', '-'],
    ['1.', '2.'],
  ] as const) {
    const hang = ' '.repeat(marker.length + 1)
    const example = '##   godot-cli example --stays ' + 'x'.repeat(80)
    const text = [
      '## Intro.',
      `## ${marker} ${'word '.repeat(22).trim()}`,
      `## ${hang}tail of the item.`,
      `## ${next} short item`,
      '##',
      example,
      '',
    ].join('\n')
    const result = rewrapComments(text, lint)
    const lines = result.split('\n')
    const end = lines.indexOf(`## ${next} short item`)
    const item = lines.slice(1, end)
    // Its words in order, each line within 100 columns, each after the first hanging under the
    // marker, and the continuation joined in rather than left as an orphan after the overflow.
    expect(item.map((l) => l.slice(3).trim()).join(' ')).toBe(
      `${marker} ${'word '.repeat(22).trim()} tail of the item.`,
    )
    expect(item.every((l) => l.length <= 100)).toBe(true)
    expect(item.slice(1).every((l) => hangsUnder(l, hang))).toBe(true)
    expect(item).toHaveLength(2)
    expect(lines.slice(end)).toEqual([`## ${next} short item`, '##', example, ''])
    expect(rewrapComments(result, lint)).toBe(result)
  }
})

it('format --check fails naming the script whose long comment format would rewrap', async () => {
  const long = `## ${'words '.repeat(30).trim()}\nextends Node\n`
  const f = setup({
    'game/a.gd': long,
    'game/b.gd': '## Short.\nextends Node\n',
    'fmt.sh': '#!/bin/sh\nexit 0\n',
  })
  chmodSync(join(f.ws.root, 'fmt.sh'), 0o755)
  f.write(
    'godot-cli.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      format: { gdscript: [join(f.ws.root, 'fmt.sh')] },
    }),
  )
  const files = ['game/a.gd', 'game/b.gd']
  const result = await execute('format', { files, check: true }, f.ws.root)
  expect(result.error?.code).toBe('FORMAT_FAILED')
  expect(result.error?.message).toContain('game/a.gd')
  expect(result.error?.message).not.toContain('game/b.gd')
  expect(readFileSync(join(f.ws.root, 'game/a.gd'), 'utf8')).toBe(long)
})

it("format wraps comments to the project's gdlint limit and reports each line it can't fix", async () => {
  const url = `https://example.com/${'path/'.repeat(20)}`
  const trailing = `var speed := 1.0 # ${'a trailing comment after code '.repeat(3).trim()}`
  const source = [
    `## ${'words '.repeat(20).trim()}`,
    `## ${url}`,
    'extends Node',
    trailing,
    '',
  ].join('\n')
  const f = setup({
    'game/a.gd': source,
    'game/b.gd': '## Short.\nextends Node\n',
    gdlintrc: 'max-line-length: 80\n',
    'fmt.sh': '#!/bin/sh\nexit 0\n',
  })
  chmodSync(join(f.ws.root, 'fmt.sh'), 0o755)
  f.write(
    'godot-cli.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      format: { gdscript: [join(f.ws.root, 'fmt.sh')] },
    }),
  )
  const result = await execute('format', { files: ['game/a.gd', 'game/b.gd'] }, f.ws.root)
  expect(result.error).toBeNull()
  const lines = readFileSync(join(f.ws.root, 'game/a.gd'), 'utf8').split('\n')
  const long = [lines.indexOf(`## ${url}`) + 1, lines.indexOf(trailing) + 1]
  expect(lines.filter((text) => text.length > 80)).toEqual([`## ${url}`, trailing])
  const { overLong } = z
    .looseObject({
      overLong: z.array(z.looseObject({ path: z.string(), line: z.number(), columns: z.number() })),
    })
    .parse(result.data)
  expect(overLong.map(({ path, line }) => `${path}:${line}`)).toEqual(
    long.map((line) => `game/a.gd:${line}`),
  )
  expect(overLong.every(({ columns }) => columns > 80)).toBe(true)
})

it('format runs the GDScript formatter again until a line it splits has settled', async () => {
  // A formatter that needs two passes: the first leaves the file half done, the second settles it.
  const f = setup({
    'game/a.gd': 'extends Node\n',
    'fmt.sh': [
      '#!/bin/sh',
      'if [ "$1" = --check ]; then grep -q settled "$2"; exit $?; fi',
      'if grep -q half "$1"; then echo "extends Node # settled" >"$1"; else echo "extends Node # half" >"$1"; fi',
      '',
    ].join('\n'),
  })
  chmodSync(join(f.ws.root, 'fmt.sh'), 0o755)
  f.write(
    'godot-cli.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      format: { gdscript: [join(f.ws.root, 'fmt.sh')] },
    }),
  )
  const result = await execute('format', { files: ['game/a.gd'] }, f.ws.root)
  expect(result.error).toBeNull()
  expect(readFileSync(join(f.ws.root, 'game/a.gd'), 'utf8')).toBe('extends Node # settled\n')
})

it('format fails naming the file whose formatter output never settles', async () => {
  // A formatter that changes the file on every pass and never passes its own check.
  const f = setup({
    'game/a.gd': 'extends Node\n',
    'game/b.gd': 'extends Node\n',
    'fmt.sh': [
      '#!/bin/sh',
      'if [ "$1" = --check ]; then shift; for f in "$@"; do grep -q " # again" "$f" && exit 1; done; exit 0; fi',
      'for f in "$@"; do case "$f" in *a.gd) echo "$(cat "$f") # again" >"$f";; esac; done',
      '',
    ].join('\n'),
  })
  chmodSync(join(f.ws.root, 'fmt.sh'), 0o755)
  f.write(
    'godot-cli.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      format: { gdscript: [join(f.ws.root, 'fmt.sh')] },
    }),
  )
  const result = await execute('format', { files: ['game/a.gd', 'game/b.gd'] }, f.ws.root)
  expect(result.error?.code).toBe('FORMAT_UNSETTLED')
  expect(result.error?.message).toContain('game/a.gd')
  expect(result.error?.message).not.toContain('game/b.gd')
  expect(result.error?.message).toMatch(/kept changing/u)
  expect(defined(operations.get('format')).description).toContain(
    'formats again until the output settles, and fails naming the file when the formatter keeps changing it',
  )
})

it('format refuses a file holding conflict markers, leaving every file as it was', async () => {
  const marked = '# A\n\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> topic\n'
  const f = setup({ 'a.md': marked, 'b.md': '# B\n\ntext   *x*\n' })
  const result = await execute('format', { files: ['a.md', 'b.md'] }, f.ws.root)
  expect(result.error?.code).toBe('FORMAT_CONFLICTED')
  expect(result.error?.message).toContain('a.md')
  expect(result.error?.message).not.toContain('b.md')
  expect(readFileSync(join(f.ws.root, 'a.md'), 'utf8')).toBe(marked)
  expect(readFileSync(join(f.ws.root, 'b.md'), 'utf8')).toBe('# B\n\ntext   *x*\n')
  expect(defined(operations.get('format')).description).toContain('FORMAT_CONFLICTED')
})

/**
 * A fixture whose GDScript formatter marks each file it formats, and whose check wants the mark.
 * @param files - The files.
 * @returns A fixture whose GDScript formatter marks each file it formats, and whose check wants the
 *   mark.
 */
function markingFormatter(files: Readonly<Record<string, string>>) {
  const f = setup({
    ...files,
    'fmt.sh': [
      '#!/bin/sh',
      'if [ "$1" = --check ]; then shift; for f in "$@"; do grep -q "# formatted" "$f" || exit 1; done; exit 0; fi',
      'for f in "$@"; do grep -q "# formatted" "$f" || echo "# formatted" >>"$f"; done',
      '',
    ].join('\n'),
  })
  chmodSync(join(f.ws.root, 'fmt.sh'), 0o755)
  f.write(
    'godot-cli.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      format: { gdscript: [join(f.ws.root, 'fmt.sh')] },
    }),
  )
  return f
}

it('format given a folder formats the first-party files under it, and only those', async () => {
  const f = markingFormatter({
    'game/a.gd': 'extends Node\n',
    'game/sub/b.gd': 'extends Node\n',
    'game/icon.png': 'png',
    'gamekit/c.gd': 'extends Node\n',
    'addons/x/game/d.gd': 'extends Node\n',
  })
  const result = await execute('format', { files: ['game'] }, f.ws.root)
  expect(result.error).toBeNull()
  expect(result.data).toEqual({ files: 2, check: false })
  const read = (path: string) => readFileSync(join(f.ws.root, path), 'utf8')
  expect(read('game/a.gd')).toContain('# formatted')
  expect(read('game/sub/b.gd')).toContain('# formatted')
  expect(read('gamekit/c.gd')).toBe('extends Node\n')
  expect(read('addons/x/game/d.gd')).toBe('extends Node\n')
})

it('format refuses a missing path, and a folder holding nothing it formats, naming each', async () => {
  const f = markingFormatter({
    'art/icon.png': 'png',
    'addons/x/d.gd': 'extends Node\n',
    'game/a.gd': 'extends Node\n',
  })
  const missing = await execute('format', { files: ['game/gone.gd'] }, f.ws.root)
  expect(missing.error?.code).toBe('FILE_NOT_FOUND')
  expect(missing.error?.message).toContain('game/gone.gd')
  const empty = await execute('format', { files: ['art'] }, f.ws.root)
  expect(empty.error?.code).toBe('NO_MATCHING_FILES')
  expect(empty.error?.message).toContain('art')
  const vendored = await execute('format', { files: ['addons'] }, f.ws.root)
  expect(vendored.error?.code).toBe('NO_MATCHING_FILES')
  for (const path of ['game/a.gd', 'addons/x/d.gd'])
    expect(readFileSync(join(f.ws.root, path), 'utf8')).toBe('extends Node\n')
})

it('format comments rewraps the named scripts in place', async () => {
  const long = `## ${'words '.repeat(30).trim()}\nextends Node\n`
  const f = setup({ 'game/a.gd': long })
  const result = await execute('format comments', { files: ['game/a.gd'] }, f.ws.root)
  expect(result.data).toEqual({ files: ['game/a.gd'] })
  const lines = readFileSync(join(f.ws.root, 'game/a.gd'), 'utf8').split('\n')
  expect(lines.length).toBeGreaterThan(long.split('\n').length)
})

it("an empty gdlintrc is gdlint's defaults, and a disabled line limit reports no long lines", () => {
  const f = setup({ gdlintrc: '', 'game/a.gd': `## ${'words '.repeat(30)}\n` })
  const defaults = lintSettings(f.ws.root)
  expect(defaults.disable).toEqual([])
  expect(overLongLines(f.ws, ['game/a.gd'], defaults)).toHaveLength(1)
  const off = { ...defaults, disable: ['max-line-length'] }
  expect(overLongLines(f.ws, ['game/a.gd'], off)).toEqual([])
})
