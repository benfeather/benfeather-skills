import { readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'

const excluded = new Set(['.git', '.godot', '.tmp', 'node_modules', 'godot_dev_tools'])

/** A project file's identity, including changes to its bytes even if its mtime is restored. */
export function sourceIdentity(path: string): string | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false })
  return stat?.isFile() === true
    ? `${stat.dev}:${stat.ino}:${stat.ctimeNs}:${stat.mtimeNs}`
    : undefined
}

/** The resource paths and identities in the private project, including gitignored dependencies. */
export function sourceSnapshot(project: string): ReadonlyMap<string, string> {
  const result = new Map<string, string>()
  const ancestors = new Set<string>()
  const walk = (folder: string) => {
    const absolute = join(project, folder)
    const physical = realpathSync(absolute)
    if (ancestors.has(physical)) return
    ancestors.add(physical)
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`
      if (excluded.has(entry.name)) continue
      const full = join(project, path)
      if (
        entry.isDirectory() ||
        (entry.isSymbolicLink() &&
          statSync(full, { throwIfNoEntry: false })?.isDirectory() === true)
      ) {
        walk(path)
        continue
      }
      const identity = sourceIdentity(full)
      if (identity !== undefined) result.set(`res://${path}`, identity)
    }
    ancestors.delete(physical)
  }
  walk('')
  return result
}
