import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'
import { afterEach, describe, expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import {
  recordSettingsForm,
  restoreSettingsForm,
  sameSettings,
} from '../../src/editor/settings-form.ts'
import { editorProject, editorWorktree } from '../support/editor-project.ts'
import { fixture } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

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

describe('sameSettings, on a line that sets nothing', () => {
  it('reads it as a setting of its own, by its whole text', () => {
    expect(sameSettings('[a]\nbare\n', '[a]\nbare\n')).toBe(true)
    expect(sameSettings('[a]\nbare\n', '[a]\n=bare\n')).toBe(false)
  })
})

describe('restoreSettingsForm', () => {
  const repo = () => {
    const made = fixture({ 'project.godot': written })
    cleanup.push(made.close)
    return made.ws
  }
  const settings = (ws: Workspace) => readFileSync(join(ws.root, 'project.godot'), 'utf8')
  const save = (ws: Workspace, text: string) => {
    writeFileSync(join(ws.root, 'project.godot'), text)
  }

  it("puts back the file as the editor found it when the editor's save changed only its form", () => {
    const ws = repo()
    recordSettingsForm(ws, true)
    save(ws, saved)
    expect(restoreSettingsForm(ws, true)).toBe(true)
    expect(settings(ws)).toBe(written)
  })

  it('keeps a form-only edit made before the editor opened, staged or not', () => {
    const ws = repo()
    save(ws, saved)
    recordSettingsForm(ws, true)
    expect(restoreSettingsForm(ws, true)).toBe(false)
    expect(settings(ws)).toBe(saved)
  })

  it('keeps a real settings change, and leaves a file no recorded session saw alone', () => {
    const ws = repo()
    recordSettingsForm(ws, true)
    const changed = saved.replace('4096.0', '512.0')
    save(ws, changed)
    expect(restoreSettingsForm(ws, true)).toBe(false)
    expect(settings(ws)).toBe(changed)
    save(ws, saved)
    expect(restoreSettingsForm(ws, true)).toBe(false)
    expect(settings(ws)).toBe(saved)
  })

  it('records no session for a checkout without project.godot, and restores nothing to one', () => {
    const ws = repo()
    recordSettingsForm(ws, true)
    rmSync(join(ws.root, 'project.godot'))
    expect(restoreSettingsForm(ws, false)).toBe(false)
    recordSettingsForm(ws, true)
    expect(restoreSettingsForm(ws, true)).toBe(false)
  })

  it("a restart keeps the session's record, so the quit's rewrite is undone too", () => {
    const ws = repo()
    recordSettingsForm(ws, true)
    save(ws, saved)
    recordSettingsForm(ws, false)
    expect(restoreSettingsForm(ws, false)).toBe(true)
    save(ws, saved)
    expect(restoreSettingsForm(ws, true)).toBe(true)
    expect(settings(ws)).toBe(written)
  })
})

/**
 * A worktree of an editor project whose project.godot holds the text, closed after the test.
 * @param text - The text.
 * @returns A worktree of an editor project whose project.godot holds the text, closed after the
 *   test.
 */
function editorWorktreeOf(text: string) {
  const onClose = (close: () => void) => {
    cleanup.push(close)
  }
  const { root, f } = editorProject(onClose, { 'project.godot': text })
  return { wt: editorWorktree(root, 'side', onClose), f }
}

it("editor stop leaves a worktree's project.godot as it was when only its form changed", async () => {
  const { wt, f } = editorWorktreeOf(written)
  recordSettingsForm(workspace(wt), true)
  writeFileSync(join(wt, 'project.godot'), saved)
  const stopped = await inProcess(wt, 'editor stop', { grace: 5 }, f.env())
  expect(stopped.error).toBeNull()
  expect(stopped.data).toMatchObject({ projectGodotRestored: true })
  expect(readFileSync(join(wt, 'project.godot'), 'utf8')).toBe(written)
})

it("editor stop keeps a deliberate unstaged edit that only reorders project.godot's keys", async () => {
  const { wt, f } = editorWorktreeOf(written)
  writeFileSync(join(wt, 'project.godot'), saved)
  const stopped = await inProcess(wt, 'editor stop', { grace: 5 }, f.env())
  expect(stopped.error).toBeNull()
  expect(stopped.data).not.toHaveProperty('projectGodotRestored')
  expect(readFileSync(join(wt, 'project.godot'), 'utf8')).toBe(saved)
})
