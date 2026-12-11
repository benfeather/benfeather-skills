import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { config } from './config.ts'

/**
 * The folder holding the project's flake: devShellFlake, else `nix/` when it holds one, else the
 * root. Nix copies a flake's whole source to its store on each entry after any change to it, and at
 * the root that source is every tracked file, LFS assets included, which can fill a disk between
 * garbage collections; a flake in its own folder copies that folder alone.
 * @param ws - The checkout.
 * @returns The folder holding the project's flake.
 */
export function flakeDir(ws: Workspace): string {
  const configured = config(ws).devShellFlake
  if (configured !== undefined) return join(ws.root, configured)
  const nested = join(ws.root, 'nix')
  return existsSync(join(nested, 'flake.nix')) ? nested : ws.root
}

/**
 * How to name the flake in `dir` to Nix: as a path, so Nix copies that directory alone.
 * @param dir - The folder.
 * @returns How to name the flake in `dir` to Nix.
 */
export function flakeRef(dir: string): string {
  return `path:${dir}`
}
