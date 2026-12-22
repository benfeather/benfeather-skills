// The raw streams a walk's drawing leaves, read a frame at a time: a long walk's run to gigabytes,
// more than one buffer should hold.
import { closeSync, openSync, readSync } from 'node:fs'

/** Reads the frame at an index of a raw stream whose frames are each `bytes` long. */
export type FrameReader = (index: number, bytes: number) => Uint8Array

/** Reads a frame of a stream that holds only some of the walk's, by the walk's index; null for one
 * it does not hold. */
export type SparseReader = (index: number, bytes: number) => Uint8Array | null

/** The runner's streams: every frame shrunk 4x, each sampled frame shrunk 2x, and each sampled
 * frame's geometry mask at 4x (both by rank among the sampled). `near` is the mask of each frame's
 * geometry within its nearReach, null for a frame with none. The repeat gives null for a frame too
 * like the first run's to flicker; it is null itself with no repeat to compare. */
export type Streams = Readonly<{
  motion: FrameReader
  near: SparseReader
  repeat: SparseReader | null
  detail: FrameReader
  mask: FrameReader
}>

/**
 * A reader of the raw stream at `path`.
 * @param path - The stream's file.
 * @returns The reader.
 */
export function streamReader(path: string): FrameReader {
  return (index, bytes) => {
    const frame = new Uint8Array(bytes)
    const file = openSync(path, 'r')
    try {
      readSync(file, frame, 0, bytes, index * bytes)
    } finally {
      closeSync(file)
    }
    return frame
  }
}

/**
 * A reader, by the walk's frame, of a stream that holds only some of its frames.
 * @param read - The stream's own reader.
 * @param written - The frames it holds, in the order it holds them.
 * @returns The reader, giving null for a frame it does not hold.
 */
export function sparseReader(read: FrameReader, written: readonly number[]): SparseReader {
  const places = new Map(written.map((frame, place) => [frame, place]))
  return (index, bytes) => {
    const place = places.get(index)
    return place === undefined ? null : read(place, bytes)
  }
}
