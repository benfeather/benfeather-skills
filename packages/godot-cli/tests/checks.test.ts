import { afterEach, expect, test } from 'vitest'

import { auditAssets } from '../src/operations/asset-audit.ts'
import { checkLinks } from '../src/operations/checks.ts'
import { checkLibrary, checkNames } from '../src/operations/names.ts'
import { fixture } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})
function setup(files: Readonly<Record<string, string>> = {}) {
  const f = fixture(files)
  fixtures.push(f)
  return f
}

test('Markdown links resolve relative to their document, including reference definitions', () => {
  const f = setup({ 'docs/notes.md': '[Good](../README.md) [Gone][g]\n\n[g]: missing.md\n' })
  expect(checkLinks(f.ws, ['docs/notes.md'])).toEqual([
    'docs/notes.md:3: missing.md: no such file or folder',
  ])
})
test('Markdown code spans, fenced examples and HTML comments do not create links', () => {
  const f = setup({
    'notes.md': '`[a](a.md)`\n\n```md\n[b](b.md)\n```\n\n<!-- [c](c.md) --> [real](gone.md)\n',
  })
  expect(checkLinks(f.ws, ['notes.md'])).toHaveLength(1)
  expect(checkLinks(f.ws, ['notes.md'])[0]).toContain('gone.md')
})
test('links with spaces, URL schemes and fragments are handled correctly', () => {
  const f = setup({
    'notes.md':
      '[With space](<with space.md>) [URL](https://example.test/x) [Thread](t3-thread://v1/id) [Here](#here)\n',
    'with space.md': 'exists',
  })
  expect(checkLinks(f.ws, ['notes.md'])).toEqual([])
})
test('docs links outside the repository are rejected', () => {
  const f = setup({ 'docs/a.md': '[Outside](../../elsewhere)' })
  expect(checkLinks(f.ws, ['docs/a.md'])).toHaveLength(1)
})

test('asset audit requires coverage and origin-specific provenance', () => {
  const f = setup({
    'assets/credits/credits.json': JSON.stringify({
      Author: {
        items: {
          Generated: { origin: 'generated', licence: 'CC0', files: ['res://assets/icon.png'] },
        },
      },
    }),
    'assets/icon.png': 'fixture',
    'assets/other.wav': 'fixture',
  })
  const problems = auditAssets(f.ws).problems
  expect(problems.some((p) => p.includes('generated needs a tool'))).toBe(true)
  expect(problems.some((p) => p.includes('generated needs a generated'))).toBe(true)
  expect(problems.some((p) => p.includes('other.wav: no files entry'))).toBe(true)
})
test('asset folder claims cover contents and preserve third-party shipped names', () => {
  const f = setup({
    'assets/credits/credits.json': JSON.stringify({
      Author: {
        items: {
          Pack: {
            origin: 'third-party',
            licence: 'CC0',
            source: 'https://example.test',
            files: ['res://assets/pack/'],
          },
        },
      },
    }),
    'assets/pack/Big-Tree.PNG': 'fixture',
  })
  expect(auditAssets(f.ws).problems).toEqual([])
  expect(checkNames(f.ws)).toEqual([])
})
test('ignored tool/docs assets do not require credits', () => {
  const f = setup({
    'assets/credits/credits.json': '{}',
    'docs/.gdignore': '',
    'docs/example.png': 'fixture',
    '.scratch/example.png': 'fixture',
    'addons/other.png': 'fixture',
  })
  expect(auditAssets(f.ws).assets).toBe(0)
})
test('library files and shipped SOURCE.txt files fail the audit', () => {
  const f = setup({
    'assets/credits/credits.json': '{}',
    'assets/library/copied.png': 'fixture',
    'entities/SOURCE.txt': 'fixture',
  })
  expect(auditAssets(f.ws).problems.some((p) => p.includes('library stays out of git'))).toBe(true)
  expect(auditAssets(f.ws).problems.some((p) => p.includes('only library packs'))).toBe(true)
})
test('generated asset listing uses the most specific credit claim', () => {
  const f = setup({
    'assets/credits/credits.json': JSON.stringify({
      Author: {
        items: {
          Pack: { origin: 'made', licence: 'CC0', files: ['res://assets/pack/'] },
          Generated: {
            origin: 'generated',
            licence: 'CC0',
            tool: 'Fixture',
            generated: '2026-10-26',
            files: ['res://assets/pack/icon.png'],
          },
        },
      },
    }),
    'assets/pack/icon.png': 'fixture',
  })
  expect(auditAssets(f.ws, true).generated).toEqual([
    { path: 'assets/pack/icon.png', tool: 'Fixture' },
  ])
})
test('library references fail in code and resources but remain usable in docs', () => {
  const f = setup({
    'code.gd': 'const PATH = "res://assets/library/tree.glb"\n',
    'notes.md': '`res://assets/library/tree.glb`',
  })
  expect(checkLibrary(f.ws)).toEqual(['code.gd:1: const PATH = "res://assets/library/tree.glb"'])
})
test('file name rules distinguish docs, tools and Blender projects', () => {
  const f = setup({
    'docs/bad_name.md': '# Bad',
    'tools/BadName.ts': '',
    'asset_tools/wrong.blend': 'fixture',
    'entities/good_name.gd': '',
  })
  expect(checkNames(f.ws)).toContain('docs/bad_name.md')
  expect(checkNames(f.ws)).toContain('tools/BadName.ts')
  expect(checkNames(f.ws).some((p) => p.includes('Blender projects belong'))).toBe(true)
})
test('names GitHub requires (issue and PR templates) pass the naming rule', () => {
  const f = setup({
    '.github/ISSUE_TEMPLATE/ticket.md': '',
    '.github/pull_request_template.md': '',
    '.github/Other_Name.md': '',
  })
  expect(checkNames(f.ws)).toEqual(['.github/Other_Name.md'])
})
test('Blender projects sit in the projects folder at any depth, beside only the server files', () => {
  const f = setup({
    'asset_tools/blender/README.md': '# Blender\n',
    'asset_tools/blender/pyproject.toml': '',
    'asset_tools/blender/uv.lock': '',
    'asset_tools/blender/projects/entities/earwig/earwig.blend': 'fixture',
    'asset_tools/blender/projects/top.blend1': 'fixture',
    'asset_tools/blender/stray.py': '',
    'asset_tools/blender/loose.blend': 'fixture',
    'entities/earwig/earwig.blend': 'fixture',
  })
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      policies: { names: true },
      assets: {
        blenderProject: 'asset_tools/blender',
        blenderProjects: 'asset_tools/blender/projects',
      },
    }),
  )
  expect(checkNames(f.ws).toSorted()).toEqual([
    'asset_tools/blender/loose.blend: Blender projects belong in asset_tools/blender/projects/; move it there',
    'asset_tools/blender/stray.py: asset_tools/blender/ holds only README.md, pyproject.toml, uv.lock and asset_tools/blender/projects/; move it into asset_tools/blender/projects/ or out of asset_tools/blender/',
    'entities/earwig/earwig.blend: Blender projects belong in asset_tools/blender/projects/; move it there',
  ])
})
test('a code span naming a missing repository path fails, naming its file, line and span', () => {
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
test('a code span outside a tracked, visible top-level folder, or naming no path, is skipped', () => {
  const f = setup({
    '.gitignore': '.tmp/\nbuild/\nassets/library/\n',
    '.vscode/settings.json': '{}',
    'assets/concepts/hive_01_crater.jpg': '',
    'tools/operations/kept.ts': '',
    'tools/tools/nested.ts': '',
    'tools/README.md': [
      'Under its page: `tools/nested.ts`.',
      'Feature-relative: `operations/kept.ts`, `art/deck.glb`. Words: `tools/dev verify`, `x.md`.',
      'Scratch and saves: `.tmp/gone.md`, `user://save.json`, `https://example.test/tools/a.md`.',
      'Patterns: `tools/*.md`, `tools/<n>.md`, `res://tools/%s.png`, `tools/{a,b}.ts`.',
      'Ignored or hidden: `build/notes.md`, `res://assets/library`, `.vscode/mcp.json`.',
      'A name that begins files: `assets/concepts/hive_01` to `03`.',
      '',
    ].join('\n'),
  })
  expect(checkLinks(f.ws, ['tools/README.md'])).toEqual([])
})
test("a scratch page's code spans are a record of past paths, not checked", () => {
  const f = setup({ '.scratch/log.md': '`tools/gone.ts` [gone](gone.md)\n' })
  expect(checkLinks(f.ws, ['.scratch/log.md'])).toEqual([
    '.scratch/log.md:1: gone.md: no such file or folder',
  ])
})
