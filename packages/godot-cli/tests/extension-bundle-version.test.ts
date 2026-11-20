// The extension bundle's VERSION, which lives only in the main script, moves with every change to
// any of its scripts: a project's copy at the shipped VERSION is taken as current or newer, so a
// helper changed without a bump would keep a project's old helper running.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

const bundleDir = join(import.meta.dirname, '../gd/mcp_extension')

/**
 * Each released VERSION's bundle digest. Changing a script means bumping VERSION in
 * godot_dev_mcp_extension.gd and adding its line here; an existing line never changes.
 */
const released: Readonly<Record<string, string>> = {
  '7': 'bd5a13fd8d4a1d83b19ff54777869233ea88ffc83feec6aced1d56587c4f25e9',
  '8': 'c73f26921f942b969eccb7fba5f7d56d3a56a3b806e0d404cdf44f951a70e5ca',
}

it('records the bundle digest of the shipped VERSION', () => {
  const names = readdirSync(bundleDir)
    .filter((name) => name.endsWith('.gd'))
    .toSorted()
  const hash = createHash('sha256')
  for (const name of names) hash.update(`${name}\0${readFileSync(join(bundleDir, name), 'utf8')}\0`)
  const main = readFileSync(join(bundleDir, 'godot_dev_mcp_extension.gd'), 'utf8')
  const version = /^const VERSION := (\d+)$/mu.exec(main)?.[1]
  expect({ version, digest: hash.digest('hex') }).toEqual({
    version,
    digest: released[String(version)],
  })
})
