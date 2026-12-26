import { createHash } from 'node:crypto'

/** A commit or blob id, full or abbreviated: 7 to 40 hex digits holding a digit and a letter. */
const COMMIT_ID = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/gu

/** What stands for each commit id in what a grader is shown. */
export type StandIns = (id: string) => string

/**
 * Replaces every commit id in a text.
 *
 * @param text - The text.
 * @param standIns - What each id becomes.
 * @returns The text without its ids.
 */
export function replaceCommitIds(text: string, standIns: StandIns): string {
  return text.replaceAll(COMMIT_ID, (id) => standIns(id))
}

/**
 * Makes a made-up id of an id's length. Each digit is changed by a hash of those before it, so an
 * abbreviated id's stand-in abbreviates the full one's, and two ids never share one.
 *
 * @param id - The id.
 * @param salt - Which of the possible stand-ins to give.
 * @returns The stand-in.
 */
function standIn(id: string, salt: number): string {
  const digits = Array.from(id, (digit, place) => {
    const hash = createHash('sha256')
      .update(`${salt}:${id.slice(0, place)}`)
      .digest()
    return ((Number.parseInt(digit, 16) ^ hash.readUInt8()) & 15).toString(16)
  })
  return digits.join('')
}

/**
 * Chooses the stand-ins for one grader input's commit ids, which read as real ids: a placeholder
 * reads as a field the run forgot to fill. No stand-in is found in the texts, or extends an id that is.
 *
 * @param texts - Everything the input is made from, and any id known without being in it.
 * @param salt - Which of the possible stand-ins to try first.
 * @returns The stand-ins, the same for the same texts in any order.
 */
export function standInsFor(texts: readonly string[], salt = 0): StandIns {
  const real = [...new Set(texts.flatMap((text) => text.match(COMMIT_ID) ?? []))]
  const isReal = (made: string): boolean =>
    texts.some((text) => text.includes(made)) || real.some((id) => made.startsWith(id))
  if (real.some((id) => isReal(standIn(id, salt)))) return standInsFor(texts, salt + 1)
  return (id) => standIn(id, salt)
}
