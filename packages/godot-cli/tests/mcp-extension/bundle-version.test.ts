// The extension bundle's VERSION, which lives only in the main script, moves with every change to
// any of its scripts: a project's copy at the shipped VERSION is taken as current or newer, so a
// helper changed without a bump would keep a project's old helper running.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

const bundleDir = join(import.meta.dirname, '../../gd/mcp_extension')

/**
 * Each released VERSION's bundle digest. Changing a script means bumping VERSION in
 * godot_cli_mcp_extension.gd and adding its line here; an existing line never changes.
 */
const released: Readonly<Record<string, string>> = {
  '7': 'bd5a13fd8d4a1d83b19ff54777869233ea88ffc83feec6aced1d56587c4f25e9',
  '8': 'd9a4d25be6e5730bb796d69ef4cd0b6b7dfb804d97c0471f342edefc74144421',
  '9': 'af55ca58e97e0ce268d8c3954f6a298cf6f9e496ee19f6229160beb7616ec802',
  '10': '5b700543dcde2c9f6b342fd2ba5f837453033129e85db73dc755192cba4f2d61',
  '11': '16b942c8c0c78043c9f291b5a6922bcc2d2c9f322cbac1cfe05aa70644eaf7e3',
  '12': 'fdbd79bbab0e6a0cbb8a99668a8fee13161a0a2482e26b643cad23bfa4ebf1a5',
  '13': 'c81f08713b88d539ba32ccef5069bb1c2edf56a206d5a665f81d11e9ed9760df',
  '14': '2432c1ac773e60b65bdc54f0b406275e62ec12f40740aef2f86007a9782c62ef',
  '15': '3e0c8d7011d3d83f62c6f088cd53fe4d916b4b84d7b5bb6033e86114aafc7af5',
  '16': '6abb6f57cccececbef8304f570f354196f76894b96498bf764a9fdd61ca23b57',
  '17': 'cfec1aaf0a489a719264006d9d4eaf991cdd383b1799f41bf8cfc2cc6459cc96',
}

it('records the bundle digest of the shipped VERSION', () => {
  const names = readdirSync(bundleDir)
    .filter((name) => name.endsWith('.gd'))
    .toSorted()
  const hash = createHash('sha256')
  for (const name of names) hash.update(`${name}\0${readFileSync(join(bundleDir, name), 'utf8')}\0`)
  const main = readFileSync(join(bundleDir, 'godot_cli_mcp_extension.gd'), 'utf8')
  const version = /^const VERSION := (\d+)$/mu.exec(main)?.[1]
  expect({ version, digest: hash.digest('hex') }).toEqual({
    version,
    digest: released[String(version)],
  })
})
