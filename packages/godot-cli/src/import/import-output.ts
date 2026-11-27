// Where Godot keeps a source's import: the imported files its .import file lists, and the .md5 entry
// it writes beside them in .godot/imported/.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { present } from '../core/narrow.ts'

/** A .import file's imported files, its dest_files list without the res:// prefix. */
export function destinations(importText: string): string[] {
  const list = /^dest_files=\[(.*)\]/mu.exec(importText)?.[1] ?? ''
  return [...list.matchAll(/"res:\/\/([^"]+)"/gu)].map((match) => present(match[1], 'a path'))
}

/** The hex md5 of a text or bytes, as Godot's import files record them. */
export const md5 = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')

/**
 * The .md5 file Godot writes beside a source's imports, holding the source's md5 at its last
 * import: the import base path (`<file name>-<md5 of its res:// path>`) plus `.md5`.
 */
export const cacheEntry = (source: string): string =>
  `.godot/imported/${basename(source)}-${md5(`res://${source}`)}.md5`

/**
 * Whether a source's last import left valid output in the checkout: its .import file doesn't mark
 * it invalid, as Godot does for a failed import, and every file it lists and its .md5 entry exist.
 *
 * @param root - The checkout.
 * @param source - The source, by its path in the checkout.
 */
export function hasValidImport(root: string, source: string): boolean {
  const settings = join(root, `${source}.import`)
  if (!existsSync(settings)) return false
  const text = readFileSync(settings, 'utf8')
  if (/^valid=false$/mu.test(text)) return false
  return [...destinations(text), cacheEntry(source)].every((path) => existsSync(join(root, path)))
}
