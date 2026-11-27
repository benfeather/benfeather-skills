// The staged gate on a project in a subfolder: a commit of only the repository's own files passes
// without judging the project, which has no import cache here; one touching the project is judged.
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { inSubfolder, projectFolderName, useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const fixture = useFixtures()

/** The commit hook's gate, from the project's folder, on `path` staged with `text`. */
async function gate(path: string, text: string) {
  const f = fixture(inSubfolder())
  f.write(path, text)
  git(f.ws.root, ['add', path])
  return inProcess(join(f.ws.root, projectFolderName), 'verify', { staged: true }, process.env)
}

it("a commit wholly outside a subfolder project passes the commit hook's gate without judging it", async () => {
  const result = await gate('README.md', '# Fixture\n\nMore.\n')
  expect(result.error).toBeNull()
  expect(JSON.stringify(result.data)).toContain(`${projectFolderName}/`)
})

it("a commit touching a subfolder project is judged by the commit hook's gate", async () => {
  const result = await gate(`${projectFolderName}/main.gd`, 'extends Node\n')
  expect(result.error?.code).toBe('SETUP_REQUIRED')
})
