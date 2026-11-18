// A glTF asset's bytes and back: a GLB's chunks (its JSON, its BIN and any others, in any order on
// read) or a .gltf's plain JSON. Writing puts the JSON chunk first, pads each chunk to 4 bytes (the
// JSON with spaces, the rest with zeros) and leaves every other chunk's bytes as they were.

const magic = 0x46_54_6c_67
const jsonChunk = 0x4e_4f_53_4a
const binChunk = 0x00_4e_49_42
const headerSize = 12
const chunkHeaderSize = 8
const space = 0x20

/** A chunk of a GLB other than its JSON: the BIN chunk or one an extension adds. */
export type GlbChunk = Readonly<{ type: number; data: Buffer }>

/** A glTF asset as read: its JSON, and for a GLB its container version and other chunks. */
export type GltfAsset = Readonly<{
  kind: 'glb' | 'gltf'
  json: Readonly<Record<string, unknown>>
  /** The GLB header's version; 2 for every GLB this reads. */
  version: number
  /** The chunks after the JSON, the BIN chunk first when there is one. */
  chunks: readonly GlbChunk[]
}>

const invalid = (why: string) => new ToolError('INVALID_GLB', why)

function parseJson(bytes: Buffer): Record<string, unknown> {
  // The spec forbids a byte order mark; some exporters write one anyway, and TextDecoder drops it.
  const text = new TextDecoder().decode(bytes)
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw invalid(
      `its JSON does not parse: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json))
    throw invalid('its JSON is not an object')
  return json as Record<string, unknown>
}

/** The chunks of a GLB's body, as they lie, each checked to fit the file. */
function readChunks(bytes: Buffer, length: number): GlbChunk[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const chunks: GlbChunk[] = []
  for (let at = headerSize; at < length;) {
    if (at + chunkHeaderSize > length) throw invalid(`a chunk header at byte ${at} is cut short`)
    const size = view.getUint32(at, true)
    const type = view.getUint32(at + 4, true)
    const start = at + chunkHeaderSize
    if (start + size > length)
      throw invalid(`the chunk at byte ${at} claims ${size} bytes, past the file's end`)
    chunks.push({ type, data: Buffer.from(bytes.subarray(start, start + size)) })
    // Chunks start on 4-byte boundaries; a writer that forgot the padding still parses.
    at = start + size
  }
  return chunks
}

/**
 * Reads a GLB (by its magic) or a .gltf's JSON, finding the JSON chunk wherever it lies.
 *
 * @throws ToolError INVALID_GLB when the bytes are neither, or a chunk runs past the end.
 */
export function readGltf(bytes: Buffer): GltfAsset {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < headerSize || view.getUint32(0, true) !== magic)
    return { kind: 'gltf', json: parseJson(bytes), version: 2, chunks: [] }
  const length = view.getUint32(8, true)
  if (length > bytes.byteLength)
    throw invalid(`its header says ${length} bytes, but the file has ${bytes.byteLength}`)
  const chunks = readChunks(bytes, length)
  const jsons = chunks.filter((chunk) => chunk.type === jsonChunk)
  const [json] = jsons
  if (json === undefined || jsons.length > 1)
    throw invalid(`it has ${jsons.length} JSON chunks, not one`)
  const rest = chunks.filter((chunk) => chunk.type !== jsonChunk)
  return {
    kind: 'glb',
    json: parseJson(json.data),
    version: view.getUint32(4, true),
    chunks: [
      ...rest.filter((chunk) => chunk.type === binChunk),
      ...rest.filter((chunk) => chunk.type !== binChunk),
    ],
  }
}

const padded = (size: number) => Math.ceil(size / 4) * 4

/** The asset's bytes: a GLB with its JSON chunk first and every chunk 4-byte aligned, or JSON. */
export function writeGltf(asset: GltfAsset): Buffer {
  if (asset.kind === 'gltf') return Buffer.from(`${JSON.stringify(asset.json, null, 2)}\n`)
  const text = Buffer.from(JSON.stringify(asset.json))
  const chunks = [{ type: jsonChunk, data: text }, ...asset.chunks]
  const length = chunks.reduce(
    (total, chunk) => total + chunkHeaderSize + padded(chunk.data.byteLength),
    headerSize,
  )
  const out = Buffer.alloc(length)
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  view.setUint32(0, magic, true)
  view.setUint32(4, asset.version, true)
  view.setUint32(8, length, true)
  let at = headerSize
  for (const chunk of chunks) {
    const size = padded(chunk.data.byteLength)
    view.setUint32(at, size, true)
    view.setUint32(at + 4, chunk.type, true)
    out.set(chunk.data, at + chunkHeaderSize)
    // The JSON chunk pads with spaces, which JSON ignores; binary chunks pad with zeros.
    if (chunk.type === jsonChunk)
      out.fill(space, at + chunkHeaderSize + chunk.data.byteLength, at + chunkHeaderSize + size)
    at += chunkHeaderSize + size
  }
  return out
}
import { ToolError } from 'dev-runtime'
