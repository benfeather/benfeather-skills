import type { ChildProcess } from 'node:child_process'

/** The last characters of an output, and whether any before them were cut. */
export interface OutputTail {
  readonly text: string
  readonly truncated: boolean
}

/**
 * Collects the last `limit` characters a child writes to its piped stdout and stderr.
 * @param child - The child, its output piped.
 * @param limit - How many characters to keep.
 * @returns Reads the tail so far.
 */
export function captureOutput(child: ChildProcess, limit: number): () => OutputTail {
  let text = ''
  let truncated = false
  const capture = (chunk: Buffer) => {
    const joined = text + chunk.toString()
    truncated ||= joined.length > limit
    text = joined.slice(-limit)
  }
  child.stdout?.on('data', capture)
  child.stderr?.on('data', capture)
  return () => ({ text, truncated })
}

/**
 * Resolves once the child's piped output has ended, which can come after its exit, or 2 s after
 * `drain` is called: a descendant that outlived the group's stop could hold the pipes open.
 * @param child - The child, its output piped.
 * @returns Waits for the end, or the 2 s after it is called.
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
