// Where an assets glb command reads its file and writes its result: over the file, or the output
// --out names.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

import { ToolError } from 'dev-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { isLfsPointer } from '../setup/state.ts'
import { readGltf, writeGltf, type GltfAsset } from './glb-file.ts'

/** --out and --overwrite: where an edit writes instead of over its file. */
export const outFields = {
  out: z
    .string()
    .optional()
    .describe(
      "Write the result here instead of over the file, or into this folder (ending in /, existing, or with no extension) under the file's name; in this checkout or (from a worktree) under the .tmp of the main checkout or a checkout holding this one. An existing file under a .tmp/ folder is replaced; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite.",
    ),
  overwrite: overwriteField,
}

/** Writes the asset to `path` whole, through a temporary file beside it. */
export function saveAsset(path: string, asset: GltfAsset): void {
  const bytes = writeGltf(asset)
  // Check what was written reads back before it replaces the original.
  readGltf(bytes)
  const temporary = `${path}.godot-dev-${process.pid}`
  writeFileSync(temporary, bytes)
  renameSync(temporary, path)
}

/**
 * The asset at path. A checkout made under GIT_LFS_SKIP_SMUDGE holds LFS pointers in its place,
 * which would otherwise fail as JSON that does not parse.
 */
export function loadAsset(path: string): GltfAsset {
  const bytes = readFileSync(path)
  if (isLfsPointer(bytes))
    throw new ToolError(
      'LFS_POINTER',
      `${path} is a Git LFS pointer, not the asset: run git lfs pull (godot-dev setup runs it).`,
      { path, next: 'git lfs pull' },
    )
  return readGltf(bytes)
}

/** The file an edit writes: the output --out names (outputPath), else the file itself. */
export function target(
  ctx: Context,
  input: Readonly<{ file: string; out?: string | undefined; overwrite: boolean }>,
): string {
  const file = localPath(ctx.ws, input.file, true)
  if (input.out === undefined) return file
  const name = basename(file)
  return outputPath(ctx, { asked: input.out, name, kind: 'file', overwrite: input.overwrite })
}
