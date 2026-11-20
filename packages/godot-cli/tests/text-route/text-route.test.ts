import { readFileSync, writeFileSync } from 'node:fs'

import { expect, it } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import { scenePreflight } from '../../src/scene/preflight.ts'
import { textRoute } from '../../src/text-route/text-route.ts'
import { original, project } from '../support/text-project.ts'

const edited = original + '; edited by hand\n'

it.each([
  ['an editor opens', original, (): boolean => true],
  [
    'the scene changes',
    edited,
    (file: string): boolean => {
      writeFileSync(file, edited)
      return false
    },
  ],
])(
  'refuses with SCENE_CHANGED and keeps the file byte for byte when %s after the read',
  (_case, expected, editorOpenAfterRead) => {
    const repo = project()
    const ctx: Context = { ws: repo.ws, signal: new AbortController().signal, env: process.env }
    const checked = scenePreflight(ctx, { scene: 'level.tscn', node: 'Gun', newScene: 'new.tscn' })
    let error: unknown
    try {
      textRoute(
        ctx,
        { ...checked, node: 'Gun' },
        { editorOpen: () => editorOpenAfterRead(repo.file) },
      )
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({ code: 'SCENE_CHANGED' })
    expect(readFileSync(repo.file, 'utf8')).toBe(expected)
  },
)
