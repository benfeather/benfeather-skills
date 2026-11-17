import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The repository's gdlintrc accepts what gdscript-formatter writes, and the data-file marker
// CODING_STANDARDS.md documents lifts gdlint's 1000-line cap.
import { afterEach, expect, test } from 'vitest'

import { requireLint } from '../src/operations/check-scripts.ts'

const root = join(import.meta.dirname, '../..')
const tools = Bun.which('gdlint') !== null && Bun.which('gdscript-formatter') !== null

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A folder holding the repository's gdlintrc and the given scripts. */
function scripts(files: Readonly<Record<string, string>>): string {
  const folder = mkdtempSync(join(tmpdir(), 'gdlint-'))
  folders.push(folder)
  copyFileSync(join(root, 'gdlintrc'), join(folder, 'gdlintrc'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  return folder
}

function exit(folder: string, command: readonly string[]): { code: number; output: string } {
  const result = Bun.spawnSync([...command], { cwd: folder, stdout: 'pipe', stderr: 'pipe' })
  return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() }
}

test.skipIf(!tools)('gdlint passes the 101-column list item gdscript-formatter writes', () => {
  // The formatter joins this item to 101 columns: it leaves out the trailing comma it adds.
  const item = '["ssssssssssss_brass", "west", 3.6, 2.0], ["sconce_wall_brass", "west", 1.6, 2.0]'
  const folder = scripts({
    'layouts.gd': `extends Node\n\nconst LAYOUTS: Array = [\n\t{ "walls": [${item}] },\n]\n`,
  })
  expect(exit(folder, ['gdscript-formatter', '--check', 'layouts.gd']).code).toBe(0)
  expect(exit(folder, ['gdlint', 'layouts.gd'])).toMatchObject({ code: 0 })
})

test.skipIf(!tools)('a data file lifts the 1000-line cap with its first-line marker', () => {
  const rows = Array.from({ length: 1005 }, (_, i) => `\t${i},`).join('\n')
  const body = `extends Node\n\nconst ROWS: Array[int] = [\n${rows}\n]\n`
  const folder = scripts({
    'plain.gd': body,
    'data.gd': `# gdlint: disable=max-file-lines\n${body}`,
  })
  expect(exit(folder, ['gdlint', 'plain.gd']).output).toContain('max-file-lines')
  expect(exit(folder, ['gdlint', 'data.gd'])).toMatchObject({ code: 0 })
})

test.skipIf(!tools)('check scripts says the formatter joined a signature past the limit', () => {
  // gdscript-formatter 0.27.0 measures a signature without its return type, so it joins this
  // wrapped one to 109 columns (with or without --max-line-length 101), and gdlint rejects it.
  const wrapped = '\taxxxxxxxxxxxxxxxxx: int,\n\tbeta: int,\n\tgamma: int,\n\tdelta: int,\n'
  const folder = scripts({
    'area.gd': `extends RefCounted\n\n\nfunc _init(\n${wrapped}\tepsilon_value: Array[int],\n) -> void:\n\tpass\n`,
  })
  expect(exit(folder, ['gdscript-formatter', 'area.gd']).code).toBe(0)
  const command = ['gdlint', 'area.gd']
  const lint = exit(folder, command)
  const result = { command, exitCode: lint.code, output: lint.output, timedOut: false, log: null }
  expect(() => {
    requireLint(result, folder)
  }).toThrow(/formatter joined the signature at area\.gd:4/u)
})
