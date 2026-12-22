// When a wait looks again at what it waits for: at once when a watched file changes, its caller
// says so or its run is cancelled; else on a timer that starts short and backs off. A watch may
// miss an event or never open, so it only ever brings a look forward: the timer alone is enough.

import { existsSync, watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'

/** The wait before the second look; each later one doubles, up to the wait's slowest. */
const firstMs = 5

/** A folder a wait watches, and which of its entries' changes bring its next look forward. */
export type Watched = Readonly<{ folder: string; wakes: (name: string) => boolean }>

/** What a wait watches, how seldom it ever looks, and what cancels it. */
export type LookOptions = Readonly<{
  slowestMs: number
  watched?: readonly Watched[]
  signal?: AbortSignal | undefined
}>

/** The looks of one wait. */
export interface NextLook extends Disposable {
  /**
   * Resolves when it is time to look again: `restMs` after a wake (also one since the last look),
   * and within `withinMs` whatever happens.
   */
  readonly again: (withinMs?: number, restMs?: number) => Promise<undefined>
  /** Brings the next look forward, for an event no file shows. */
  readonly wake: () => void
}

/**
 * A watch for the entry `name` of `folder`: any change of it.
 * @param folder - The folder.
 * @param name - The entry.
 * @returns The watch.
 */
export const changeOf = (folder: string, name: string): Watched => ({
  folder,
  wakes: (changed) => changed === name,
})

/**
 * A watch for the entry `name` leaving `folder`; for none, any of its records, which frees what the
 * record held. A record's beat and a new record's arrival free nothing, so neither wakes the wait.
 * @param folder - The folder.
 * @param name - The entry, or undefined for any record.
 * @returns The watch.
 */
export const leaving = (folder: string, name?: string): Watched => ({
  folder,
  wakes: (changed) =>
    (name === undefined ? changed.endsWith('.json') : changed === name) &&
    !existsSync(join(folder, changed)),
})

/**
 * Watches a folder, or nothing where the system gives no watch (a missing folder, no watches left).
 * @param watched - What to watch.
 * @param watched.folder - The folder.
 * @param watched.wakes - Which of its entries count.
 * @param wake - Called for each that does.
 * @returns The open watch, if any.
 */
function open({ folder, wakes }: Watched, wake: () => void): FSWatcher[] {
  try {
    const watcher = watch(folder, (_event, name) => {
      if (name === null || wakes(name)) wake()
    })
    watcher.on('error', () => {
      watcher.close()
    })
    return [watcher]
  } catch {
    return []
  }
}

/**
 * The looks of one wait, which watches from the first `again`. Dispose of it when the wait ends.
 * @param options - The wait's.
 * @param options.slowestMs - The longest it goes without a look.
 * @param options.watched - What it watches.
 * @param options.signal - What cancels it.
 * @returns The looks.
 */
export function nextLook({ slowestMs, watched = [], signal }: LookOptions): NextLook {
  let interval = Math.min(firstMs, slowestMs)
  let woken = false
  let rouse: (() => void) | undefined
  const wake = () => {
    woken = true
    rouse?.()
  }
  let watchers: readonly FSWatcher[] | undefined
  signal?.addEventListener('abort', wake)
  return {
    wake,
    again: (withinMs = slowestMs, restMs = 0) => {
      // Only a wait that has to wait pays for its watches.
      watchers ??= watched.flatMap((each) => open(each, wake))
      const { promise, resolve } = Promise.withResolvers<undefined>()
      let rest: ReturnType<typeof setTimeout> | undefined
      const look = () => {
        clearTimeout(timer)
        clearTimeout(rest)
        rouse = undefined
        woken = false
        resolve(undefined)
      }
      const timer = setTimeout(look, Math.max(1, Math.min(interval, withinMs)))
      interval = Math.min(interval * 2, slowestMs)
      rouse = () => {
        if (restMs === 0) look()
        else rest ??= setTimeout(look, restMs)
      }
      if (woken) rouse()
      return promise
    },
    [Symbol.dispose]: () => {
      signal?.removeEventListener('abort', wake)
      for (const watcher of watchers ?? []) watcher.close()
    },
  }
}
