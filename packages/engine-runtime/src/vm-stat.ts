// macOS's available memory, from vm_stat: its free pages, and the pages the OS hands a new run on
// demand. os.freemem() counts free pages alone, a fraction of what a Mac gives a run.

/** The vm_stat counts that make up available memory: free pages, and those reclaimed on demand. */
const availablePages = ['free', 'inactive', 'purgeable', 'speculative'] as const

/**
 * The count on `output`'s line `Pages <name>:`, or undefined where it has none.
 * @param output - vm_stat's output.
 * @param name - The count's name.
 * @returns The page count, or undefined.
 */
const pageCount = (output: string, name: string): number | undefined => {
  const count = new RegExp(`^Pages ${name}:\\s+(\\d+)\\.$`, 'mu').exec(output)?.[1]
  return count === undefined ? undefined : Number(count)
}

/**
 * The bytes available in vm_stat's `output`: its free, inactive, purgeable and speculative pages
 * at its page size; undefined for output that lacks the page size or any of those counts.
 * @param output - vm_stat's output.
 * @returns The bytes, or undefined.
 */
export function vmStatAvailableBytes(output: string): number | undefined {
  const pageSize = /page size of (\d+) bytes/u.exec(output)?.[1]
  if (pageSize === undefined) return undefined
  let pages = 0
  for (const name of availablePages) {
    const count = pageCount(output, name)
    if (count === undefined) return undefined
    pages += count
  }
  return pages * Number(pageSize)
}

/**
 * This Mac's available memory, as vm_stat (`command`) reports it; undefined where it cannot run.
 * @param command - The vm_stat command.
 * @returns The bytes, or undefined.
 */
export function darwinAvailableBytes(command = ['/usr/bin/vm_stat']): number | undefined {
  try {
    const proc = Bun.spawnSync(command, { stdout: 'pipe', stderr: 'ignore' })
    return proc.success ? vmStatAvailableBytes(proc.stdout.toString()) : undefined
  } catch {
    // No vm_stat to start, as in a build sandbox
    return undefined
  }
}
