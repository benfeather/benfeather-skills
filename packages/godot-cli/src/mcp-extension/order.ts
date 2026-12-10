const preloadPattern = /\bpreload\("([^"/]+\.gd)"\)/gu

/**
 * Orders a bundle's scripts so each comes after the scripts of the bundle it preloads, by name
 * where the order is free: the editor parses a script as it is written, and Godot 4.7 can crash
 * parsing one whose preload is still missing.
 *
 * @param scripts - Each script's file name in the bundle folder, and its source.
 * @returns The file names in install order.
 */
export function installOrder(scripts: ReadonlyMap<string, string>): readonly string[] {
  const ordered: string[] = []
  const visit = (name: string, path: readonly string[]) => {
    const source = scripts.get(name)
    if (source === undefined || ordered.includes(name) || path.includes(name)) return
    for (const [, dependency] of source.matchAll(preloadPattern))
      if (dependency !== undefined) visit(dependency, [...path, name])
    ordered.push(name)
  }
  for (const name of [...scripts.keys()].toSorted()) visit(name, [])
  return ordered
}
