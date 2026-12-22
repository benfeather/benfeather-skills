// What one play leaves the next in user://: its compiled shaders, and nothing else.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { godotDataRoot } from '../../src/core/godot-data.ts'
import { keepShaders, userData } from '../../src/scenario/user-data.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()
const save = 'godot/app_userdata/Game/save.dat'
const shader = 'godot/app_userdata/Game/shader_cache/BlitShaderRD/ab12.cache'

it('a drawn play starts with the shaders an earlier one compiled, but none of its saves', () => {
  const ctx = { ws: fixture().ws }
  const play = (name: string, draws = true) => {
    const data = userData(ctx, join(ctx.ws.state, name), draws)
    return { data, path: (file: string) => join(godotDataRoot(data), file) }
  }
  const first = play('first')
  // A play that never started Godot has no folder to keep any from.
  keepShaders(ctx, first.data)
  for (const file of [save, shader]) {
    mkdirSync(join(first.path(file), '..'), { recursive: true })
    writeFileSync(first.path(file), 'compiled')
  }
  keepShaders(ctx, first.data)
  keepShaders(ctx, first.data)
  const second = play('second')
  expect(readFileSync(second.path(shader), 'utf8')).toBe('compiled')
  expect(existsSync(second.path(save))).toBe(false)
  expect(existsSync(play('headless', false).path(shader))).toBe(false)
})
