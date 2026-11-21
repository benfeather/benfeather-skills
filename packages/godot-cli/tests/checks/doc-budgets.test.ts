import '../../src/registry.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

/** A checkout whose profile budgets docs (tokens, a token four bytes), holding the given files. */
function budgeted(
  docBudgets: Readonly<{ files: Readonly<Record<string, number>>; total?: number }>,
  files: Readonly<Record<string, string>>,
) {
  const f = setup(files)
  f.write(
    'godot-dev.json',
    JSON.stringify({ version: 1, devShell: 'none', policies: { docBudgets } }),
  )
  return f
}

it('a doc over its budget fails, naming it and how far over it is', async () => {
  const f = budgeted({ files: { 'AGENTS.md': 10 } }, { 'AGENTS.md': 'x'.repeat(48) })
  const result = await execute('check docs', {}, f.ws.root)
  expect(result.error?.code).toBe('DOCS_OVER_BUDGET')
  expect(result.error?.details).toEqual(['AGENTS.md: 12 tokens, 2 over its budget of 10'])
})

it('docs at and under their budget pass, a byte over fails', async () => {
  const f = budgeted(
    { files: { 'at.md': 10, 'under.md': 10, 'over.md': 10 } },
    { 'at.md': 'x'.repeat(40), 'under.md': 'x'.repeat(39), 'over.md': 'x'.repeat(41) },
  )
  const result = await execute('check docs', {}, f.ws.root)
  expect(result.error?.details).toEqual(['over.md: 11 tokens, 1 over its budget of 10'])
  f.write('over.md', 'x'.repeat(40))
  expect((await execute('check docs', {}, f.ws.root)).error).toBeNull()
})

it('a glob budgets each file it matches, and every file over is listed', async () => {
  const f = budgeted(
    { files: { '.claude/agents/*.md': 5 } },
    {
      '.claude/agents/a.md': 'x'.repeat(24),
      '.claude/agents/b.md': 'x'.repeat(8),
      '.claude/agents/c.md': 'x'.repeat(28),
    },
  )
  const result = await execute('check docs', {}, f.ws.root)
  expect(result.error?.details).toEqual([
    '.claude/agents/a.md: 6 tokens, 1 over its budget of 5',
    '.claude/agents/c.md: 7 tokens, 2 over its budget of 5',
  ])
})

it('the budgeted docs together over the total fail, each file counted once', async () => {
  const f = budgeted(
    { files: { 'docs/*.md': 10, 'docs/a.md': 10 }, total: 15 },
    {
      'docs/a.md': 'x'.repeat(32),
      'docs/b.md': 'x'.repeat(32),
      'CODING_STANDARDS.md': 'x'.repeat(400),
    },
  )
  const result = await execute('check docs', {}, f.ws.root)
  expect(result.error?.details).toEqual([
    'total: 16 tokens, 1 over its budget of 15, from docs/a.md 8, docs/b.md 8',
  ])
  f.write('docs/b.md', 'x'.repeat(28))
  expect((await execute('check docs', {}, f.ws.root)).error).toBeNull()
})

it('a budget that matches no file fails, so a moved or misspelt doc keeps its budget', async () => {
  const f = budgeted({ files: { 'docs/gone.md': 10 } }, {})
  const result = await execute('check docs', {}, f.ws.root)
  expect(result.error?.details).toEqual([
    'docs/gone.md: no file matches this budget; budget the doc where it is now, or drop the entry',
  ])
})

it('a profile without doc budgets passes', async () => {
  const f = setup({ 'AGENTS.md': 'x'.repeat(4000) })
  expect((await execute('check docs', {}, f.ws.root)).error).toBeNull()
})

it('a merge commit whose sides each fit fails the total it breaks, naming each doc', async () => {
  const f = budgeted({ files: { 'docs/*.md': 10 }, total: 15 }, { 'docs/a.md': 'x'.repeat(24) })
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['commit', '-qm', 'budgets'])
  const base = git(f.ws.root, ['branch', '--show-current'])
  git(f.ws.root, ['branch', 'side'])
  f.write('docs/b.md', 'x'.repeat(20))
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['commit', '-qm', 'b, within the total'])
  git(f.ws.root, ['checkout', '-q', 'side'])
  f.write('docs/c.md', 'x'.repeat(28))
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['commit', '-qm', 'c, within the total'])
  expect((await execute('check docs', {}, f.ws.root)).error).toBeNull()
  git(f.ws.root, ['merge', '--no-commit', '--no-ff', '-q', base])
  const merging = await execute('check docs', {}, f.ws.root)
  expect(merging.error?.code).toBe('DOCS_OVER_BUDGET')
  const [total] = merging.error?.details as string[]
  expect(total).toMatch(/^total: \d+ tokens, \d+ over its budget of 15, from /u)
  // Largest first, so the doc to cut leads.
  const named = total?.slice(total.indexOf(', from ') + 7).split(', ').map((s) => s.split(' ')[0])
  expect(named).toEqual(['docs/c.md', 'docs/a.md', 'docs/b.md'])
})

it('a merge commit still fails a doc over its own budget', async () => {
  const f = budgeted({ files: { 'docs/a.md': 5 } }, { 'docs/a.md': 'x'.repeat(24) })
  writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), `${git(f.ws.root, ['rev-parse', 'HEAD'])}\n`)
  const result = await execute('check docs', {}, f.ws.root)
  expect(result.error?.details).toEqual(['docs/a.md: 6 tokens, 1 over its budget of 5'])
})
