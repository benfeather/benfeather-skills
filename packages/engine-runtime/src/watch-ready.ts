// A wait's file watch, for the tools' suites: a test whose clock stands still has only the watch to
// end the wait, so what it does must come once the watch hears of it.
import { rmSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Resolves once a watch opened on `folder` before this call hears of what changes there: one opened
 * after it does.
 * @param folder - The watched folder.
 */
export async function watchReady(folder: string): Promise<void> {
  const file = join(folder, 'watch-ready')
  const { promise, resolve } = Promise.withResolvers<undefined>()
  const watcher = watch(folder, () => {
    resolve(undefined)
  })
  // Real time, whichever timers the test has faked.
  const { setImmediate: next } = globalThis
  let heard = false
  const touch = () => {
    if (heard) return
    writeFileSync(file, String(performance.now()))
    next(touch)
  }
  touch()
  await promise
  heard = true
  watcher.close()
  rmSync(file, { force: true })
}
