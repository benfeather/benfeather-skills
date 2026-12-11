import { followLog } from '@benfeather-skills/engine-runtime'

import { softwareStall, type Stall } from './stall.ts'

/**
 * Follows a software-drawn copy's log until its first step, calling `stalled` with the stall when
 * it stalls first (softwareStall). Returns what stops the watch.
 * @param log - The log file.
 * @param stalled - The stalled.
 * @returns What it gives.
 */
export function watchStall(log: string, stalled: (stall: Stall) => void): () => void {
  const next = followLog(log)
  let seen = ''
  const timer = setInterval(() => {
    // Whole lines only: followLog leads its next text with the line this one left unfinished.
    const text = next()
    seen += text.slice(0, text.lastIndexOf('\n') + 1)
    const found = softwareStall(seen)
    if (found === undefined) return
    clearInterval(timer)
    if (found !== null) stalled(found)
  }, 500)
  return () => {
    clearInterval(timer)
  }
}
