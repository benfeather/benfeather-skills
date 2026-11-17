import type { ChildProcess } from 'node:child_process'

/** Collects the last `limit` characters a child writes to its piped stdout and stderr. */
export function captureOutput(child: ChildProcess, limit: number): () => string {
  let output = ''
  const capture = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-limit)
  }
  child.stdout?.on('data', capture)
  child.stderr?.on('data', capture)
  return () => output
}

/**
 * Resolves once the child's piped output has ended, which can come after its exit, or 2 s after
 * `drain` is called: a descendant that outlived the group's stop could hold the pipes open.
 */
export function outputEnd(child: ChildProcess): () => Promise<void> {
  const closed = new Promise<void>((resolve) => {
    child.once('close', () => {
      resolve()
    })
  })
  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 2000)
    })
    await Promise.race([closed, limit])
    clearTimeout(timer)
  }
}
