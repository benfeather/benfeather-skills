// A checkout's assets as Godot's import leaves them: each source, its .import file, and under
// .godot/ its imported file, its .md5 entry and its line in the editor's file index.
import { createHash } from 'node:crypto'
import { utimesSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * The hex md5 of some text, as Godot writes it.
 * @param text - The text.
 * @returns The hex md5 of some text, as Godot writes it.
 */
const md5 = (text: string): string => createHash('md5').update(text).digest('hex')

/**
 * Where Godot imports a source to, before the imported file's extension.
 * @param source - The source.
 * @returns Where Godot imports a source to, before the imported file's extension.
 */
export const importBase = (source: string): string =>
  `.godot/imported/${basename(source)}-${md5(`res://${source}`)}`

/** An asset as a checkout holds it, and the bytes its cached import is of. */
export interface Asset {
  readonly source: string
  /** The imported file's extension, such as scn or s3tc.ctex. */
  readonly ext: string
  readonly bytes: string
  readonly cached: string
  /** The .import file's own text, when not the one importFile writes. */
  readonly importText?: string
}

/**
 * The .import file Godot writes for a source imported to `ext`.
 * @param source - The source.
 * @param ext - The extension.
 * @returns The .import file Godot writes for a source imported to `ext`.
 */
export const importFile = (source: string, ext: string): string =>
  `[remap]\n\nimporter="scene"\npath="res://${importBase(source)}.${ext}"\n\n[deps]\n\nsource_file="res://${source}"\ndest_files=["res://${importBase(source)}.${ext}"]\n`

/**
 * The .md5 entry Godot writes beside an import of `bytes`.
 * @param bytes - The bytes.
 * @returns The .md5 entry Godot writes beside an import of `bytes`.
 */
export const md5Entry = (bytes: string): string => `source_md5="${md5(bytes)}"\ndest_md5="0"\n\n`

/**
 * Godot's file index (filesystem_cache10), recording each .import file's md5 as last imported.
 * @param imports - The imports.
 * @returns Godot's file index.
 */
function fileIndex(imports: readonly (readonly [string, string])[]): string {
  const dirs = Map.groupBy(imports, ([source]) => dirname(source))
  return `${md5('index')}\n${[...dirs]
    .map(([dir, entries]) =>
      [
        `::res://${dir === '.' ? '' : `${dir}/`}::0`,
        ...entries.map(
          ([source, text]) =>
            `${basename(source)}::PackedScene::0::0::0::1::::<><><>0<>0<>${md5(text)}<>res://x::`,
        ),
      ].join('\n'),
    )
    .join('\n')}\n`
}

/**
 * The files of a checkout whose import cache holds each asset's import of its `cached` bytes.
 * @param assets - The assets.
 * @returns The files of a checkout whose import cache holds each asset's import of its `cached`
 *   bytes.
 */
export function importedAssets(assets: readonly Asset[]): Record<string, string> {
  const files: Record<string, string> = {}
  for (const a of assets) {
    const text = a.importText ?? importFile(a.source, a.ext)
    files[a.source] = a.bytes
    files[`${a.source}.import`] = text
    files[`${importBase(a.source)}.${a.ext}`] = 'imported'
    files[`${importBase(a.source)}.md5`] = md5Entry(a.cached)
  }
  files['.godot/editor/filesystem_cache10'] = fileIndex(
    assets.map((a) => [a.source, a.importText ?? importFile(a.source, a.ext)] as const),
  )
  return files
}

const past = new Date('2026-01-01T00:00:00Z')

/**
 * Dates each source and .import file before its import, as a checkout looks after an import.
 * @param root - The root folder.
 * @param assets - The assets.
 */
export function ageSources(root: string, assets: readonly Asset[]): void {
  for (const a of assets)
    for (const path of [a.source, `${a.source}.import`]) utimesSync(join(root, path), past, past)
}
