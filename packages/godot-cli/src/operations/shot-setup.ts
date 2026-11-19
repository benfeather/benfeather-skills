import { mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

import { ToolError, type Workspace } from 'dev-runtime'

import { localPath } from '../core/context.ts'

/**
 * Resolves the setup script in the checkout and makes its scratch resources visible to Godot.
 *
 * @param ws - The project checkout.
 * @param given - The optional setup script path.
 * @returns The resource path and any preparation the private project needs.
 * @throws FILE_NOT_FOUND or PATH_OUTSIDE_WORKSPACE when the script cannot be read in the checkout.
 */
export function shotSetup(
  ws: Workspace,
  given: string | undefined,
): Readonly<{ path: string; prepareProject?: (project: string) => void }> {
  if (given === undefined) return { path: '' }

  const script = relative(ws.root, setupFile(ws, given))
  const path = `res://${script}`
  if (!script.startsWith(`.tmp${sep}`)) return { path }

  return {
    path,
    prepareProject: (project) => {
      linkScratchSetup(ws.root, project, script)
    },
  }
}

function setupFile(ws: Workspace, given: string): string {
  try {
    return localPath(ws, given, true)
  } catch (error) {
    if (!(error instanceof ToolError) || error.code !== 'PATH_OUTSIDE_WORKSPACE') throw error
    throw new ToolError(
      error.code,
      `${error.message}. Copy the setup script and its helpers into this project's .tmp/<dir>/ and pass --setup=res://.tmp/<dir>/<script>.gd.`,
    )
  }
}

function linkScratchSetup(root: string, project: string, script: string): void {
  // Link the scratch folder at its res:// path so preloads resolve. For a setup directly in
  // .tmp/ or in the job store, link the file to avoid linking the private project into itself.
  const scratch = script.split(sep).slice(0, 2).join(sep)
  const source = realpathSync(join(root, scratch))
  const privateProject = realpathSync(project)
  const entry = privateProject.startsWith(`${source}${sep}`) ? script : scratch
  const target = join(project, entry)
  mkdirSync(dirname(target), { recursive: true })
  symlinkSync(join(root, entry), target)
}
