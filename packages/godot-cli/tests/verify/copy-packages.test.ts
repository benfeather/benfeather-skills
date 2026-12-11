// The staged tree's own copy of the checkout's installed packages.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { copyPackages } from '../../src/verify/copy-packages.ts'
import { onPlatform } from '../support/platform.ts'

/**
 * A checkout holding one installed package, and an empty tree beside it.
 *
 * @returns The checkout and the tree.
 */
function checkoutAndTree(): Readonly<{ from: string; to: string }> {
  const root = mkdtempSync(join(tmpdir(), 'copy-packages-'))
  const from = join(root, 'checkout')
  mkdirSync(join(from, 'node_modules/zod'), { recursive: true })
  writeFileSync(join(from, 'node_modules/zod/index.js'), 'export {}\n')
  const to = join(root, 'tree')
  mkdirSync(to)
  return { from, to }
}

it('off Linux the packages are copied by Node, links and all', async () => {
  const { from, to } = checkoutAndTree()
  await onPlatform('darwin', () => {
    copyPackages(from, to)
  })
  expect(readFileSync(join(to, 'node_modules/zod/index.js'), 'utf8')).toBe('export {}\n')
})

it('a copy that fails says why', () => {
  const { from, to } = checkoutAndTree()
  expect(() => {
    copyPackages(from, join(to, 'missing/folder'))
  }).toThrow(expect.objectContaining({ code: 'PROCESS_FAILED' }))
  expect(existsSync(join(to, 'missing'))).toBe(false)
})
