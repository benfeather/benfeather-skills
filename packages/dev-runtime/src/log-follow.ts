import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

/** The most a follow reads at once, so a flooded log can't stall the event loop it runs on. */
const CHUNK_BYTES = 4 * 2 ** 20

/** The most of an unfinished line a follow keeps for its next read. */
const CARRY_CHARS = 4096

/**
 * Follows a growing log: each call returns the text written since the last, at most CHUNK_BYTES
 * more, led by the line the last call left unfinished, so a line-anchored pattern sees each line
 * whole. A log rewritten shorter is followed from its start again.
 *
 * @param path - The log, which need not exist yet
 * @returns The next text, empty while there is none
 */
export function followLog(path: string): () => string {
  let offset = 0
  let carry = ''
  let decoder = new TextDecoder()
  return () => {
    let fd: number
    try {
      fd = openSync(path, 'r')
    } catch {
      return ''
    }
    try {
      const size = fstatSync(fd).size
      if (size < offset) {
        offset = 0
        carry = ''
        decoder = new TextDecoder()
      }
      const buffer = Buffer.alloc(Math.min(size - offset, CHUNK_BYTES))
      const read = readSync(fd, buffer, 0, buffer.length, offset)
      offset += read
      const text = carry + decoder.decode(buffer.subarray(0, read), { stream: true })
      carry = text.slice(text.lastIndexOf('\n') + 1).slice(-CARRY_CHARS)
      return text
    } finally {
      closeSync(fd)
    }
  }
}
