// The post-import resolver's project starts none of the game's autoloads, and keeps its other
// settings.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { dropAutoloads, namedAutoload } from '../../src/import/autoload-free.ts'
import type { ImportMessage } from '../../src/import/log.ts'

let project = ''
afterEach(() => {
  rmSync(project, { recursive: true, force: true })
})

it('drops the autoload section alone, naming each autoload', () => {
  project = mkdtempSync(join(tmpdir(), 'autoload-free-'))
  const path = join(project, 'project.godot')
  writeFileSync(
    path,
    '[application]\n\nrun/main_scene="res://main.tscn"\n\n[autoload]\n\nGameManager="*res://game/manager.gd"\nSteam="*res://steam.gd"\n\n[rendering]\n\nrenderer/rendering_method="mobile"\n',
  )
  expect(dropAutoloads(project).toSorted()).toEqual(['GameManager', 'Steam'])
  const settings = readFileSync(path, 'utf8')
  expect(settings).not.toContain('manager.gd')
  expect(settings).toContain('run/main_scene')
  expect(settings).toContain('renderer/rendering_method')
})

it('finds an indented header, and not a line inside a multiline string that reads like one', () => {
  project = mkdtempSync(join(tmpdir(), 'autoload-free-'))
  const path = join(project, 'project.godot')
  const description = 'config/description="A game.\n[autoload]\nGhost=\\"*res://ghost.gd\\"\n"'
  writeFileSync(
    path,
    `[application]\n${description}\n\n  [autoload]\nGameManager="*res://game/manager.gd" ; the game\n\n[rendering]\nrenderer/rendering_method="mobile"\n`,
  )
  expect(dropAutoloads(project)).toEqual(['GameManager'])
  const settings = readFileSync(path, 'utf8')
  expect(settings).toContain(description)
  expect(settings).not.toContain('manager.gd')
  expect(settings).toContain('renderer/rendering_method')
})

it('names an autoload only from the parse error a script naming it raises', () => {
  const error = (line: string) => [{ line } as ImportMessage]
  const parse =
    'SCRIPT ERROR: Parse Error: Identifier "GameManager" not declared in the current scope.'
  expect(namedAutoload(error(parse), ['GameManager'])).toBe('GameManager')
  const logged = 'ERROR: Identifier "GameManager" not declared in registry'
  expect(namedAutoload(error(logged), ['GameManager'])).toBeUndefined()
})
