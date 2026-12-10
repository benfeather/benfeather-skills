// Change selection for a project in a subfolder of its repository: its own folder's change alone.
import { join } from 'node:path'

import { git, type Workspace } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { selectByChange } from '../../src/change/select.ts'
import { targets } from '../../src/change/targets.ts'
import { workspace } from '../../src/core/context.ts'
import { useFixtures } from '../support/fixtures.ts'
import { editing, godotProject } from './project.ts'

const edit = editing(useFixtures())

const contextOf = (ws: Workspace) => ({ ws, signal: new AbortController().signal, env: {} })

it('--changed and --since select in a project in a subfolder of its repository', () => {
  const inGame = Object.entries(godotProject).map(([path, text]): [string, string] => [
    `game/${path}`,
    text,
  ])
  const f = edit({}, { ...Object.fromEntries(inGame), 'tools/notes.md': '# Notes\n' })
  const ctx = contextOf(workspace(join(f.ws.root, 'game')))
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('game/items/torch.gd', 'class_name Torch\nextends Node3D\n')
  f.write('tools/notes.md', '# Notes, beside the project\n')
  expect(selectByChange(ctx, { changed: true }, targets.tests)?.names).toEqual([
    'tests/run_test.gd',
  ])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'torch'])
  const since = selectByChange(ctx, { since: base }, targets.tests)
  expect(since?.names).toEqual(['tests/run_test.gd'])
})
