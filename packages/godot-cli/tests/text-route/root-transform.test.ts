import { expect, it } from 'vitest'

import { defined } from '../support/fixtures.ts'
import { inherited, original, project, root3D } from '../support/text-project.ts'

const offset = 'Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 7, 4, 2)'
const identity = 'Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0)'

it('pins the old identity transform when the replacement root is moved', async () => {
  const repo = project({ 'new.tscn': root3D + 'transform = ' + offset + '\n' })
  expect((await repo.replace()).error).toBeNull()
  expect(repo.contents()).toContain('transform = ' + identity)
})

it('preserves a transform inherited by the old scene’s root', async () => {
  const repo = project({
    'old.tscn': inherited('res://base.tscn'),
    'base.tscn': root3D + 'transform = ' + offset + '\n',
  })
  expect((await repo.replace()).error).toBeNull()
  expect(repo.contents()).toContain('transform = ' + offset)
})

it('resets changed Node2D defaults while keeping an authored component override', async () => {
  const root2D = root3D.replace('Node3D', 'Node2D')
  const repo = project(
    {
      'old.tscn': root2D,
      'new.tscn': root2D + 'position = Vector2(9, 3)\nrotation = 1.5\nscale = Vector2(2, 2)\n',
    },
    original + 'position = Vector2(5, 7)\n',
  )
  expect((await repo.replace()).error).toBeNull()
  // Gun's own section: from its header to the next one.
  const contents = repo.contents()
  const [gun] = contents.slice(contents.indexOf('[node name="Gun"')).split(/\n(?=\[)/u)
  const lines = defined(gun).split('\n')
  expect(lines).toEqual(
    expect.arrayContaining(['rotation = 0', 'scale = Vector2(1, 1)', 'position = Vector2(5, 7)']),
  )
  expect(lines.filter((line) => line.startsWith('position ='))).toEqual([
    'position = Vector2(5, 7)',
  ])
})

it('reports transform preservation as unknown for roots with different dimensions', async () => {
  const repo = project({ 'new.tscn': root3D.replace('Node3D', 'Node2D') })
  expect((await repo.replace()).data).toMatchObject({ transform: 'unknown' })
})

it('reports a manually authored 3D component transform as unknown', async () => {
  const source = original + 'position = Vector3(1, 2, 3)\n'
  const repo = project({}, source)
  expect((await repo.replace()).data).toMatchObject({ transform: 'unknown' })
  expect(repo.contents()).toContain('position = Vector3(1, 2, 3)')
})
