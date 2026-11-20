// The order the editor install writes a bundle in: no script before a script it preloads.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { installOrder } from '../src/operations/extension-order.ts'

const preloads = (source: string) =>
  [...source.matchAll(/preload\("(?<name>[^"]+)"\)/gu)].flatMap(
    ({ groups }) => groups?.['name'] ?? [],
  )

it('puts a preloaded script first whatever the names, and a cycle does not loop', () => {
  const scripts = new Map([
    ['a.gd', 'const B := preload("b.gd")\n'],
    ['b.gd', 'const C := preload("c.gd")\n'],
    ['c.gd', 'const A := preload("a.gd")\nconst Gone := preload("gone.gd")\n'],
    ['d.gd', 'extends RefCounted\n'],
  ])
  const order = installOrder(scripts)
  expect(order.toSorted()).toEqual([...scripts.keys()].toSorted())
  expect(order.indexOf('b.gd')).toBeLessThan(order.indexOf('a.gd'))
  expect(order.indexOf('c.gd')).toBeLessThan(order.indexOf('b.gd'))
})

it('orders the shipped bundle so each script follows every script it preloads', () => {
  const folder = join(import.meta.dirname, '../gd/mcp_extension')
  const names = readdirSync(folder).filter((name) => name.endsWith('.gd'))
  const scripts = new Map(names.map((name) => [name, readFileSync(join(folder, name), 'utf8')]))
  const order = installOrder(scripts)
  for (const [name, source] of scripts)
    for (const dependency of preloads(source))
      expect(order.indexOf(dependency)).toBeLessThan(order.indexOf(name))
})
