// Whether a running import still advances, read from its log. Godot names each source there as it
// starts on it (`[  16% ] reimport | rock.glb`), and a multi-threaded import prints its current line
// again every second whether it advances or not, so progress is a new line, not a longer log.
import { followLog } from '@benfeather-skills/engine-runtime'

/** The complete progress lines of some of a log. */
const progressLines = /^\[\s*\d+% \] .*(?=\n)/gmu

/**
 * The most one look adds to the time without progress: looks come several a second, so a longer gap
 * is the machine asleep, or too busy to run this process, rather than an import that hangs.
 */
const longestLookMs = 1000

/** A running import's progress, as its process's timeout asks for it. */
export type ImportProgress = {
  /** Whether it was found stalled. */
  readonly stalled: () => boolean
  /** ProcessOptions' `deadline`: none while the import advances, past once it has stalled. */
  readonly deadline: () => number | undefined
}

/**
 * Follows an import's log, which finds the import stalled once it has printed no new progress line
 * for `stallMs`, counted from the first look.
 * @param log - The log Godot's output goes to, which need not exist yet.
 * @param stallMs - How long the import may go without a new progress line.
 * @returns The import's progress.
 */
export function followProgress(log: string, stallMs: number): ImportProgress {
  const next = followLog(log)
  let last: string | undefined
  let looked = Date.now()
  let quietMs = 0
  return {
    stalled: () => quietMs >= stallMs,
    deadline: () => {
      const now = Date.now()
      quietMs += Math.min(now - looked, longestLookMs)
      looked = now
      for (const [line] of next().matchAll(progressLines)) {
        if (line !== last) quietMs = 0
        last = line
      }
      return quietMs >= stallMs ? 0 : undefined
    },
  }
}
