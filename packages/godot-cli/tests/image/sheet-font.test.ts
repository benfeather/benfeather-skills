import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { sheetFont } from '../../src/image/sheet-font.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/**
 * A PATH holding only a fake fc-match that prints `file`.
 * @param file - The file.
 * @returns A PATH holding only a fake fc-match that prints `file`.
 */
function fontconfig(file: string): string {
  const bin = mkdtempSync(join(tmpdir(), 'sheet-font-'))
  cleanup.push(bin)
  const script = join(bin, 'fc-match')
  writeFileSync(script, `#!/bin/sh\nprintf '%s' '${file}'\n`)
  chmodSync(script, 0o755)
  return bin
}

function context(env: Readonly<Record<string, string>>) {
  return { env, ws: { root: tmpdir() }, signal: new AbortController().signal }
}

it("a sheet captions in the dev shell's pinned font, else fontconfig's monospace face", async () => {
  const PATH = fontconfig('/fonts/Mono.ttf')
  expect(await sheetFont(context({ PATH }))).toBe('/fonts/Mono.ttf')
  expect(await sheetFont(context({ PATH, CONTACT_SHEET_FONT: '/pinned.ttf' }))).toBe('/pinned.ttf')
})

it('no font resolves without fontconfig, or when it names none', async () => {
  expect(await sheetFont(context({ PATH: '' }))).toBeNull()
  expect(await sheetFont(context({ PATH: fontconfig('') }))).toBeNull()
})
