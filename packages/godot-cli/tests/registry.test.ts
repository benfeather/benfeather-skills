// The table that lets a command load its own operation alone.
import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { expect, it } from 'vitest'

import { builtInNames } from '../src/registry.ts'

/**
 * What a command line's words load, from an empty registry.
 * @param words - The words.
 * @returns The names of the operations loaded.
 */
async function loadedBy(...words: readonly string[]): Promise<readonly string[]> {
  const registry = await freshLoad(() => import('../src/registry.ts'))
  await registry.loadNamedOperations(words)
  const { operations } = await import('../src/core/operations.ts')
  return [...operations.keys()]
}

it('a command loads the operation it names, those named under it, and few others', async () => {
  const format = await loadedBy('format', 'a.gd')
  expect(format).toEqual(expect.arrayContaining(['format', 'format comments']))
  expect(format).not.toContain('scene shot')
  expect(await loadedBy('format', 'comments', 'a.gd')).toContain('format comments')
})

it('help lists the operations in one order, whichever loads first', async () => {
  expect(await loadedBy('help')).toEqual(builtInNames)
  const scene = await loadedBy('scene')
  expect(scene).toEqual(builtInNames.filter((name) => scene.includes(name)))
})

it('a group loads its operations, and an unknown word none', async () => {
  const group = await loadedBy('scene', 'nope')
  const own = builtInNames.filter((name) => name.startsWith('scene '))
  expect(group).toEqual(expect.arrayContaining(own))
  expect(group).not.toContain('worktree add')
  expect(await loadedBy('animation', 'sweep')).toEqual([])
})

it('help, and an operation that reads the others, load every one', async () => {
  for (const words of [[], ['help'], ['--help'], ['verify'], ['job', 'start', 'test']])
    // oxlint-disable-next-line eslint/no-await-in-loop -- each load empties the registry first
    expect((await loadedBy(...words)).toSorted()).toEqual([...builtInNames].toSorted())
})

it("each module's own load defines the operations the table gives it", async () => {
  const missing: string[] = []
  for (const name of builtInNames)
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    if (!(await loadedBy(...name.split(' '))).includes(name)) missing.push(name)
  expect(missing).toEqual([])
})
