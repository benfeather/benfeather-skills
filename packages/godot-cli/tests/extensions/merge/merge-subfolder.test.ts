// Merge of a project in a subfolder of its repository: refused, naming why, before it changes anything.
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { fakes } from '../../support/fakes.ts'
import { inSubfolder, projectFolderName, useFixtures } from '../../support/fixtures.ts'
import { inProcess } from '../../support/in-process.ts'

const fixture = useFixtures()

it("merge check refuses a subfolder project, naming its folder, as it reads each worktree's project at its root", async () => {
  const f = fakes()
  const repo = fixture(inSubfolder())
  try {
    const result = await inProcess(
      join(repo.ws.root, projectFolderName),
      'merge check',
      { branch: 'agent' },
      f.env(),
    )
    expect(result.error?.code).toBe('PROJECT_IN_SUBFOLDER')
    expect(result.error?.message).toContain(projectFolderName)
  } finally {
    f.close()
  }
})
