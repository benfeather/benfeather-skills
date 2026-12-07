// The repository's main checkout, which a workspace's own folder may lie in a subfolder of.

import { join, relative } from 'node:path'

import type { Workspace } from './workspace.ts'

/**
 * The root of the repository's main checkout, whose worktrees share its pools: `mainRoot` itself
 * for a project at its repository's root, the folder holding it for one in a subfolder, and
 * `mainRoot` outside git.
 * @param ws - The workspace.
 * @returns The main checkout's root.
 */
export function mainCheckout(ws: Pick<Workspace, 'root' | 'gitRoot' | 'mainRoot'>): string {
  return ws.gitRoot === null ? ws.mainRoot : join(ws.mainRoot, relative(ws.root, ws.gitRoot))
}
