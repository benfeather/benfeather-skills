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

it.each(['linux', 'darwin'] as const)('the packages are copied on %s', async (platform) => {
  const { from, to } = checkoutAndTree()
  await onPlatform(platform, () => {
    copyPackages(from, to)
  })
  expect(readFileSync(join(to, 'node_modules/zod/index.js'), 'utf8')).toBe('export {}\n')
})

it.each(['linux', 'darwin'] as const)('a copy that fails on %s says why', async (platform) => {
  const { from, to } = checkoutAndTree()
  const copying = onPlatform(platform, () => {
    copyPackages(from, join(to, 'missing/folder'))
  })
  await expect(copying).rejects.toMatchObject({ code: 'PROCESS_FAILED' })
  expect(existsSync(join(to, 'missing'))).toBe(false)
})
