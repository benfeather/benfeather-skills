// Where Godot keeps a source's import: the imported files its .import file lists, and the .md5 entry
// it writes beside them in .godot/imported/; and whether an import just run wrote them afresh.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { present } from '../core/narrow.ts'

/**
 * A .import file's imported files, its dest_files list without the res:// prefix.
 * @param importText - The import text.
 * @returns A .import file's imported files, its dest_files list without the res:// prefix.
 */
export function destinations(importText: string): string[] {
  const list = /^dest_files=\[(.*)\]/mu.exec(importText)?.[1] ?? ''
  return [...list.matchAll(/"res:\/\/([^"]+)"/gu)].map((match) => present(match[1], 'a path'))
}

/**
 * The hex md5 of a text or bytes, as Godot's import files record them.
 * @param data - The data.
 * @returns The hex md5 of a text or bytes, as Godot's import files record them.
 */
export const md5 = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')

const importedFolder = '.godot/imported'

/**
 * A source's import base path, `<file name>-<md5 of its res:// path>`, which each import file
 * extends.
 * @param source - The source.
 * @returns A source's import base path, `<file name>-<md5 of its res:// path>`, which each import
 *   file extends.
 */
const importBase = (source: string): string =>
  `${importedFolder}/${basename(source)}-${md5(`res://${source}`)}`

/**
 * The .md5 file Godot writes beside a source's imports, holding the source's md5 at its last
 * import: the import base path plus `.md5`.
 * @param source - The source.
 * @returns The .md5 file Godot writes beside a source's imports, holding the source's md5 at its
 *   last import.
 */
export const cacheEntry = (source: string): string => `${importBase(source)}.md5`

/**
 * The import files of some sources in a project, by path, each with its identity (inode, mtime in
 * ns, size); a file under a snapshotted source's import base that it lacks was absent.
 */
export type ImportSnapshot = {
  readonly sources: ReadonlySet<string>
  readonly files: ReadonlyMap<string, string>
}

/**
 * A file's identity, which any rewrite moves on, or undefined when it is absent.
 * @param path - The path.
 * @returns A file's identity, which any rewrite moves on, or undefined when it is absent.
 */
function identity(path: string): string | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false })
  return stat === undefined ? undefined : `${stat.ino}:${stat.mtimeNs}:${stat.size}`
}

/**
 * Takes each import file of the sources in the project's .godot/imported/, before an import runs,
 * for freshImport to compare against.
 *
 * @param project - The project the import runs in.
 * @param sources - The sources, by path in the project.
 * @returns The import snapshot.
 */
export function snapshotImports(project: string, sources: readonly string[]): ImportSnapshot {
  const folder = join(project, importedFolder)
  const names = existsSync(folder) ? readdirSync(folder) : []
  const bases = sources.map((source) => `${basename(importBase(source))}.`)
  // Each name was listed just now, so it is there to stat.
  const files = names
    .filter((name) => bases.some((base) => name.startsWith(base)))
    .map(
      (name) => [`${importedFolder}/${name}`, present(identity(join(folder, name)), name)] as const,
    )
  return { sources: new Set(sources), files: new Map(files) }
}

/**
 * Whether the import run since the snapshot gave a source valid output of its own: its .import file
 * doesn't mark it invalid, as Godot does for a failed import, and each file it lists and its .md5
 * entry sit under its import base and were written since the snapshot. An import whose post-import
 * script returns null rewrites the .md5 and .import but keeps the old output, so that fails it.
 *
 * @param project - The project the import ran in.
 * @param source - The source, by its path in the project.
 * @param before - The snapshot taken before the import (snapshotImports), which must cover source.
 * @returns Whether the import run since the snapshot gave a source valid output of its own.
 */
export function freshImport(project: string, source: string, before: ImportSnapshot): boolean {
  const settings = join(project, `${source}.import`)
  if (!before.sources.has(source) || !existsSync(settings)) return false
  const text = readFileSync(settings, 'utf8')
  if (/^valid=false$/mu.test(text)) return false
  const outputs = destinations(text)
  if (outputs.length === 0) return false
  const base = `${importBase(source)}.`
  return [...outputs, cacheEntry(source)].every((path) => {
    if (!path.startsWith(base) || path.slice(base.length).includes('/')) return false
    const now = identity(join(project, path))
    return now !== undefined && now !== before.files.get(path)
  })
}
