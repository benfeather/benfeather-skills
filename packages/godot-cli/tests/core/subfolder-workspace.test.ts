// The workspace of a project in a subfolder of its repository: its git facts and other checkouts.
import { realpathSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { readablePath, routedCheckout, workspace } from '../../src/core/context.ts'
import { inSubfolder, projectFolderName, useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

/** A subfolder project's repository, and a linked worktree of it under .tmp. */
function repository() {
  const f = fixture(inSubfolder())
  const root = realpathSync(f.ws.root)
  const linked = join(root, '.tmp/linked')
  git(root, ['worktree', 'add', '-q', '-b', 'linked', linked])
  return { f, root, linked, project: join(root, projectFolderName) }
}

it("a subfolder project's workspace is its folder, with its repository's root as git root", () => {
  const { root, project } = repository()
  expect(workspace(join(project, 'scenes'))).toMatchObject({
    root: project,
    gitRoot: root,
    commonDir: join(root, '.git'),
    mainRoot: project,
    isWorktree: false,
  })
})

it("a subfolder project in a linked worktree has the main checkout's project as main copy", () => {
  const { root, linked, project } = repository()
  expect(workspace(join(linked, projectFolderName))).toMatchObject({
    gitRoot: linked,
    commonDir: join(root, '.git'),
    mainRoot: project,
    isWorktree: true,
  })
})

it("from a linked worktree, a subfolder project reads the main checkout's project scratch", () => {
  const { f, linked } = repository()
  f.write(`${projectFolderName}/.tmp/next/brief.md`, '# Brief\n')
  const ws = workspace(join(linked, projectFolderName))
  expect(readablePath(ws, '.tmp/next/brief.md')).toBe(
    join(realpathSync(f.ws.root), projectFolderName, '.tmp/next/brief.md'),
  )
})

it("a checkout named by its root routes to the project's folder in it", () => {
  const { root, linked, project } = repository()
  expect(routedCheckout(workspace(project), linked)?.root).toBe(join(linked, projectFolderName))
  expect(routedCheckout(workspace(project), root)).toBeNull()
})
