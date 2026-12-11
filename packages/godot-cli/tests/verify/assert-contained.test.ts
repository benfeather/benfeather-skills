// A staged path may follow symlinks only within the staged tree.
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { assertContained } from '../../src/verify/assert-contained.ts'

/**
 * A staged tree holding a folder, with a symlink at each name to its target.
 *
 * @param links - Each link's target, by its name.
 * @returns The tree's root.
 */
function tree(links: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'staged-contained-'))
  mkdirSync(join(root, 'game'))
  for (const [name, target] of Object.entries(links)) symlinkSync(target, join(root, name))
  return root
}

it('a link to an absolute path inside the tree is followed from its root', () => {
  const root = tree({})
  symlinkSync(join(root, 'game'), join(root, 'inside'))
  expect(() => {
    assertContained(root, 'inside/main.gd')
  }).not.toThrow()
})

it('a link to an absolute path outside the tree is refused, naming the fix for a source link', () => {
  const root = tree({ out: '/etc' })
  expect(() => {
    assertContained(root, 'out/hosts')
  }).toThrow(/out\/hosts follows a symlink outside .* Fix the link, stage the change/u)
})

it('a chain of links that loops is refused', () => {
  const root = tree({ a: 'b', b: 'a' })
  expect(() => {
    assertContained(root, 'a/x')
  }).toThrow(/loops/u)
})

it('a broken package link is refused, saying to reinstall the packages', () => {
  const root = tree({})
  mkdirSync(join(root, 'node_modules'))
  symlinkSync('/nowhere', join(root, 'node_modules/godot-cli'))
  expect(() => {
    assertContained(root, 'node_modules/godot-cli/index.ts')
  }).toThrow(/Reinstall the packages \(bun install\)/u)
})
