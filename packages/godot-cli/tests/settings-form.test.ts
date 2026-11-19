import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { restoreSettingsForm, sameSettings } from '../src/operations/settings-form.ts'
import { editorProject, editorWorktree } from './editor-project.ts'
import { fixture } from './fixtures.ts'
import { inProcess } from './in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

// A hand-written project.godot, and the same settings as the editor's save writes them back.
const written = `; Engine configuration file.
config_version=5

[application]

config/name = "Game 1.0"
config/version="1.0"

[input]

jump={
"deadzone": 0.2,
"events": [ ]
}

[rendering]

; Raised so no decal is dropped.
limits/cluster_builder/max_clustered_elements=4096
`
const saved = `; Engine configuration file.

config_version=5

[application]

config/version="1.0"
config/name="Game 1.0"

[input]

jump={
"deadzone": 0.2,
"events": []
}

[rendering]

limits/cluster_builder/max_clustered_elements=4096.0
`

describe('sameSettings', () => {
  it("holds across the editor's rewrite: comments, spacing, order and whole floats", () => {
    expect(sameSettings(written, saved)).toBe(true)
  })

  it.each([
    ['a changed number', saved.replace('4096.0', '512.0')],
    ['a changed float', saved.replace('0.2', '0.25')],
    ['a changed string', saved.replace('"1.0"', '"1"')],
    ['a spaced string', saved.replace('"Game 1.0"', '"Game  1.0"')],
    ['a removed setting', saved.replace('config/version="1.0"\n', '')],
    ['a setting moved to another section', saved.replace('[rendering]', '[physics]')],
    ['a changed input map', saved.replace('"events": []', '"events": [1]')],
  ])('fails on %s', (_change, edited) => {
    expect(sameSettings(written, edited)).toBe(false)
  })
})

describe('restoreSettingsForm', () => {
  const repo = () => {
    const made = fixture({ 'project.godot': written })
    cleanup.push(made.close)
    return made.ws.root
  }
  const settings = (root: string) => readFileSync(join(root, 'project.godot'), 'utf8')

  it("puts back the indexed file when the editor's save changed only its form", () => {
    const root = repo()
    writeFileSync(join(root, 'project.godot'), saved)
    expect(restoreSettingsForm(root)).toBe(true)
    expect(settings(root)).toBe(written)
  })

  it('keeps a real settings change, and leaves an unchanged file alone', () => {
    const root = repo()
    expect(restoreSettingsForm(root)).toBe(false)
    const changed = saved.replace('4096.0', '512.0')
    writeFileSync(join(root, 'project.godot'), changed)
    expect(restoreSettingsForm(root)).toBe(false)
    expect(settings(root)).toBe(changed)
  })

  it('leaves a project.godot git does not track alone', () => {
    const made = fixture()
    cleanup.push(made.close)
    made.write('project.godot', saved)
    expect(restoreSettingsForm(made.ws.root)).toBe(false)
  })

  it("editor stop leaves a worktree's project.godot as it was when only its form changed", async () => {
    const onClose = (close: () => void) => {
      cleanup.push(close)
    }
    const { root, f } = editorProject(onClose, { 'project.godot': written })
    const wt = editorWorktree(root, 'side', onClose)
    writeFileSync(join(wt, 'project.godot'), saved)
    const stopped = await inProcess(wt, 'editor stop', { grace: 5 }, f.env())
    expect(stopped.error).toBeNull()
    expect(stopped.data).toMatchObject({ projectGodotRestored: true })
    expect(settings(wt)).toBe(written)
  })
})
