import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { workspace } from '../../src/core/context.ts'
import { godotDataEnvironment, godotDataRoot } from '../../src/core/godot-data.ts'
import { fakes, stopEditors, type Fakes } from './fakes.ts'
import { fixture } from './fixtures.ts'

/**
 * A Godot project with fake engine tools; `onClose` gets what closes it (its editors stopped).
 * @param onClose - The on close.
 * @param files - The files.
 * @returns A Godot project with fake engine tools.
 */
export function editorProject(
  onClose: (close: () => void) => void,
  files: Readonly<Record<string, string>> = {},
): { root: string; f: Fakes } {
  const f = fakes()
  const repo = fixture({ 'project.godot': 'config_version=5\n', ...files })
  onClose(() => {
    stopEditors(repo.ws.root)
    repo.close()
    f.close()
  })
  return { root: repo.ws.root, f }
}

/**
 * A worktree of the project whose profile lets it open an editor of its own; `onClose` gets what
 * stops its editors.
 * @param root - The root folder.
 * @param name - The name.
 * @param onClose - The on close.
 * @returns A worktree of the project whose profile lets it open an editor of its own.
 */
export function editorWorktree(
  root: string,
  name: string,
  onClose: (close: () => void) => void,
): string {
  const wt = join(root, `.tmp/${name}`)
  Bun.spawnSync(['git', 'worktree', 'add', '-q', '-b', name, wt], { cwd: root })
  writeFileSync(
    join(wt, 'godot-cli.json'),
    JSON.stringify({ version: 1, devShell: 'none', editor: { mainCheckoutOnly: false } }),
  )
  onClose(() => {
    stopEditors(wt)
  })
  return realpathSync(wt)
}

/**
 * The registry folder in a worktree editor's private Godot data, a link to the machine's.
 * @param root - The worktree.
 * @returns The folder.
 */
export const editorRegistry = (root: string): string =>
  join(godotDataRoot(godotDataEnvironment(workspace(root))), 'godot-mcp-toolkit')
