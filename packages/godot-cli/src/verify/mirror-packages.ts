import { existsSync, mkdirSync, readdirSync, readlinkSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

/** Mirrors the folder `source` at `target`: links kept as they are, scopes and .bin entered. */
function mirror(source: string, target: string): void {
  mkdirSync(target)
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = join(target, entry.name)
    // A relative link, as a workspace package's, then names that package in the tree.
    if (entry.isSymbolicLink()) symlinkSync(readlinkSync(from), to)
    else if (entry.isDirectory() && (entry.name.startsWith('@') || entry.name === '.bin'))
      mirror(from, to)
    else symlinkSync(from, to)
  }
}

/**
 * Gives the tree at `to` the packages the checkout at `from` installed in its node_modules, which
 * git ignores, without copying them: each package links to the checkout's, and each link the
 * checkout's holds is made again as it is, so a workspace package's relative link names the tree's
 * own copy of that package. A tree that holds node_modules already, or a checkout without one, gets
 * none.
 */
export function mirrorPackages(from: string, to: string): void {
  const source = join(from, 'node_modules')
  const target = join(to, 'node_modules')
  if (!existsSync(source) || existsSync(target)) return
  mirror(source, target)
}
