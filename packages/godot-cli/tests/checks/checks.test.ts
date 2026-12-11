import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { checkLinks } from '../../src/checks/links.ts'
import { checkNames } from '../../src/checks/names.ts'
import { fixture } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})
function setup(files: Readonly<Record<string, string>> = {}) {
  const f = fixture(files)
  fixtures.push(f)
  return f
}

it('Markdown links resolve relative to their document, including reference definitions', () => {
  const f = setup({ 'docs/notes.md': '[Good](../README.md) [Gone][g]\n\n[g]: missing.md\n' })
  expect(checkLinks(f.ws, ['docs/notes.md'])).toEqual([
    'docs/notes.md:3: missing.md: no such file or folder',
  ])
})
it('Markdown code spans, fenced examples and HTML comments do not create links', () => {
  const f = setup({
    'notes.md': '`[a](a.md)`\n\n```md\n[b](b.md)\n```\n\n<!-- [c](c.md) --> [real](gone.md)\n',
  })
  expect(checkLinks(f.ws, ['notes.md'])).toHaveLength(1)
  expect(checkLinks(f.ws, ['notes.md'])[0]).toContain('gone.md')
})
it('links with spaces, URL schemes and fragments are handled correctly', () => {
  const f = setup({
    'notes.md':
      '[With space](<with space.md>) [URL](https://example.test/x) [Thread](t3-thread://v1/id) [Here](#here)\n\n## Here\n',
    'with space.md': 'exists',
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([])
})
it('docs links outside the repository, or badly encoded, are rejected', () => {
  const f = setup({ 'docs/a.md': '[Outside](../../elsewhere) [Bad](a%zz.md)' })
  expect(checkLinks(f.ws, ['docs/a.md'])).toEqual([
    expect.stringContaining('outside the repository'),
    expect.stringContaining('invalid URL encoding'),
  ])
})

it('file name rules distinguish docs and tools', () => {
  const f = setup({
    'docs/bad_name.md': '# Bad',
    'tools/BadName.ts': '',
    'entities/good_name.gd': '',
  })
  expect(checkNames(f.ws)).toContain('docs/bad_name.md')
  expect(checkNames(f.ws)).toContain('tools/BadName.ts')
})
it('check names fails a misnamed file, and assets audit passes a project with no models', async () => {
  const f = setup({ 'docs/bad_name.md': '# Bad' })
  const names = await inProcess(f.ws.root, 'check names', {}, ownEnv())
  expect(names).toMatchObject({ ok: false, error: { code: 'NAMES_FAILED' } })
  expect(await inProcess(f.ws.root, 'assets audit', {}, ownEnv())).toMatchObject({ ok: true })
})
it('names GitHub requires (issue and PR templates) pass the naming rule', () => {
  const f = setup({
    '.github/ISSUE_TEMPLATE/ticket.md': '',
    '.github/pull_request_template.md': '',
    '.github/Other_Name.md': '',
  })
  expect(checkNames(f.ws)).toEqual(['.github/Other_Name.md'])
})
it('a code span naming a missing repository path fails, naming its file, line and span', () => {
  const f = setup({
    'tools/kept.ts': '',
    'docs/notes.md': [
      'Kept: `tools/kept.ts`, `README.md`, `tools/`, `res://tools/kept.ts`, `tools/kept.ts:3`.',
      'Gone: `tools/gone.ts`, `docs/gone/`, `res://tools/gone.tscn`, `tools/gone`.',
      '',
    ].join('\n'),
  })
  expect(checkLinks(f.ws, ['docs/notes.md'])).toEqual([
    'docs/notes.md:2: `tools/gone.ts`: no such file or folder',
    'docs/notes.md:2: `docs/gone/`: no such file or folder',
    'docs/notes.md:2: `res://tools/gone.tscn`: no such file or folder',
    'docs/notes.md:2: `tools/gone`: no such file or folder',
  ])
})
it('a code span outside a tracked, visible top-level folder, or naming no path, is skipped', () => {
  const f = setup({
    '.gitignore': '.tmp/\nbuild/\nassets/library/\n',
    '.vscode/settings.json': '{}',
    'assets/concepts/hive_01_crater.jpg': '',
    'src/operations/kept.ts': '',
    'tools/tools/nested.ts': '',
    'tools/README.md': [
      'Under its page: `tools/nested.ts`.',
      'Feature-relative: `operations/kept.ts`, `art/deck.glb`. Words: `godot-cli verify`, `x.md`.',
      'Scratch and saves: `.tmp/gone.md`, `user://save.json`, `https://example.test/tools/a.md`.',
      'Patterns: `tools/*.md`, `tools/<n>.md`, `res://tools/%s.png`, `tools/{a,b}.ts`.',
      'Ignored or hidden: `build/notes.md`, `res://assets/library`, `.vscode/mcp.json`.',
      'A name that begins files: `assets/concepts/hive_01` to `03`.',
      '',
    ].join('\n'),
  })
  expect(checkLinks(f.ws, ['tools/README.md'])).toEqual([])
})
it('outside git, the top-level folders a code span may start with are those on disk', () => {
  const f = setup({ 'tools/kept.ts': '', 'docs/notes.md': '`tools/kept.ts` and `tools/gone.ts`\n' })
  expect(checkLinks({ ...f.ws, gitRoot: null }, ['docs/notes.md'])).toEqual([
    expect.stringContaining('`tools/gone.ts`'),
  ])
})
it("a scratch page's code spans are a record of past paths, not checked", () => {
  const f = setup({ '.scratch/log.md': '`tools/gone.ts` [gone](gone.md)\n' })
  expect(checkLinks(f.ws, ['.scratch/log.md'])).toEqual([
    '.scratch/log.md:1: gone.md: no such file or folder',
  ])
})
