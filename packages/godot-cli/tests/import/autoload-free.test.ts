// The post-import resolver's project starts none of the game's autoloads, and keeps its other
// settings.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { dropAutoloads } from '../../src/import/autoload-free.ts'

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
