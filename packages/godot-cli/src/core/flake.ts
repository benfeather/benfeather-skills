import { join } from 'node:path'

/**
 * The directory holding a checkout's flake: `nix/`, not the root. Nix copies a flake's whole source
 * to its store on each entry after any change to it, and at the root that source is every tracked
 * file, LFS assets included: close to 1 GB per copy, made each time an agent's edit and a shell
 * meet, which filled the disk between garbage collections.
 */
export function flakeDir(root: string): string {
  return join(root, 'nix')
}

/** How to name the flake in `dir` to Nix: as a path, so Nix copies that directory alone. */
export function flakeRef(dir: string): string {
  return `path:${dir}`
}
