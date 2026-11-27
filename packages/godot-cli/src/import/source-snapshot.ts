import { readdirSync, realpathSync, statSync, type BigIntStats } from 'node:fs'
import { join } from 'node:path'

const excluded = new Set(['.git', '.godot', '.tmp', 'node_modules', 'godot_dev_tools'])

/** A file's identity, including changes to its bytes even if its mtime is restored. */
function fingerprint(
  stat: Readonly<Pick<BigIntStats, 'dev' | 'ino' | 'ctimeNs' | 'mtimeNs'>>,
): string {
  return `${stat.dev}:${stat.ino}:${stat.ctimeNs}:${stat.mtimeNs}`
}

/** A project file's identity, or undefined if it is missing. */
export function sourceIdentity(path: string): string | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false })
  return stat?.isFile() === true ? fingerprint(stat) : undefined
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
    for (const entry of readdirSync(absolute)) {
      if (excluded.has(entry)) continue
      const full = join(absolute, entry)
      const path = folder === '' ? entry : `${folder}/${entry}`
      const stat = statSync(full, { bigint: true, throwIfNoEntry: false })
      if (stat === undefined) continue
      if (stat.isDirectory()) walk(path)
      else if (stat.isFile()) result.set(`res://${path}`, fingerprint(stat))
    }
    ancestors.delete(physical)
  }
  walk('')
  return result
}
