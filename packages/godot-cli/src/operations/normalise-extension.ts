/** Canonicalises line endings and the final newline while preserving all other bytes. */
export function normaliseExtension(bytes: Buffer): Buffer {
  // Latin-1 provides a one-to-one mapping even for bytes that aren't valid UTF-8.
  const lines = bytes.toString('latin1').replaceAll(/\r\n?/gu, '\n').replace(/\n+$/u, '')
  return Buffer.from(`${lines}\n`, 'latin1')
}
