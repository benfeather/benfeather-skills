// The bytes of a scene Godot imported, read from its artifact in .godot/imported/, so a test sees the
// import as it stands, which an engine run would bring up to date first.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/** Godot's compressed resource container (FileAccessCompressed), and its zstd mode. */
const magic = 'RSCC'
const zstdMode = 2

/**
 * The uncompressed bytes of the file Godot imported a source to: the path its .import names, read
 * as Godot's RSCC container (a header, then each block's size, then the zstd blocks).
 *
 * @param root - The checkout.
 * @param source - The source, by its path in the checkout.
 * @returns The uncompressed bytes of the file Godot imported a source to.
 */
export function importedSceneBytes(root: string, source: string): Buffer {
  const settings = readFileSync(join(root, `${source}.import`), 'utf8')
  const path = /^path="res:\/\/([^"]+)"/mu.exec(settings)?.[1]
  if (path === undefined) throw new Error(`${source}.import names no imported path`)
  const file = readFileSync(join(root, path))
  if (file.toString('latin1', 0, 4) !== magic || file.readUInt32LE(4) !== zstdMode)
    throw new Error(`${path} is not a zstd RSCC file`)
  const blockSize = file.readUInt32LE(8)
  const blocks = Math.ceil(file.readUInt32LE(12) / blockSize)
  let at = 16 + 4 * blocks
  return Buffer.concat(
    Array.from({ length: blocks }, (_, block) => {
      const size = file.readUInt32LE(16 + 4 * block)
      const part = zstdDecompressSync(file.subarray(at, at + size))
      at += size
      return part
    }),
  )
}
