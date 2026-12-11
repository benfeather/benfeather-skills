// A minimal Godot project for the change tests, and the edits a test makes to it through git.

import { git } from '@benfeather-skills/engine-runtime'

import { changeSet, type ChangeSet, type ChangeSource } from '../../src/change/change-set.ts'
import type { fixture } from '../support/fixtures.ts'

/**
 * Two tests, one loading the torch through the run and one the clock; the Lobby autoload loads the
 * crew's names; a .gdignore'd folder holding a script, and a page of notes.
 */
export const godotProject: Readonly<Record<string, string>> = {
  'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
  'game/lobby.gd': 'extends Node\nconst Names := preload("res://game/names.gd")\n',
  'game/names.gd': 'extends RefCounted\n',
  'game/run.gd': 'class_name Run\nextends Node\nvar torch: Torch\n',
  'items/torch.gd': 'class_name Torch\nextends Node\n',
  'items/torch.gd.uid': 'uid://torch\n',
  'items/clock.gd': 'class_name Clock\nextends Node\n',
  'levels/unused.gd': 'extends Node\n',
  'tests/run_test.gd': 'extends SceneTree\nvar run: Run\n',
  'tests/clock_test.gd': 'extends SceneTree\nvar clock: Clock\n',
  'docs/.gdignore': '',
  'docs/concept.gd': 'extends Node\n',
  'notes.md': '# Notes\n',
}

/** The project's tests, sorted. */
export const projectTests = ['tests/clock_test.gd', 'tests/run_test.gd']

/** An edit to the fixture: files written, then git commands run (git rm, git mv, git commit). */
export type Edit = Readonly<{
  write?: Readonly<Record<string, string>>
  git?: readonly (readonly string[])[]
}>

/** A fixture, as tests/support/fixtures.ts makes one. */
export type Fixture = ReturnType<typeof fixture>

/** A fixture maker, as useFixtures gives one: each fixture is removed after its test. */
export type Make = (files: Readonly<Record<string, string>>) => Fixture

/**
 * Makes a committed fixture of `files` (the project by default) with `edit` made to it.
 * @param make - The make.
 * @returns What it gives.
 */
export const editing =
  (make: Make): ((edit: Edit, files?: Readonly<Record<string, string>>) => Fixture) =>
  (edit, files = godotProject) => {
    const f = make(files)
    for (const [path, text] of Object.entries(edit.write ?? {})) f.write(path, text)
    for (const args of edit.git ?? []) git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', ...args])
    return f
  }

/**
 * The change set `source` lists in a fixture.
 * @param f - The fixture.
 * @param source - The source.
 * @returns The change set `source` lists in a fixture.
 */
export const setOf = (f: Readonly<{ ws: Fixture['ws'] }>, source?: ChangeSource): ChangeSet =>
  changeSet(f.ws, source ?? { kind: 'uncommitted' })
