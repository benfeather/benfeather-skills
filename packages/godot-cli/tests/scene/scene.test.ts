import { describe, expect, it } from 'vitest'

import { describeConnection, nodeDepth, sceneTree, shotData } from '../../src/scene/scene.ts'
import { shotCameras } from '../../src/scene/shot-cameras.ts'
import { staged } from '../support/scene-staged.ts'

const node = {
  path: '.',
  name: 'World',
  type: 'Node3D',
  groups: [],
  instance: '',
  script: '',
  unique: false,
  placeholder: false,
  props: [],
}

describe('scene inspect', () => {
  it('indents each node by its depth and marks unique names, scripts, instances and groups', () => {
    const nodes = [
      node,
      {
        ...node,
        path: './Spinner',
        name: 'Spinner',
        type: 'MeshInstance3D',
        unique: true,
        script: 'res://spinner.gd',
        groups: ['movers'],
        props: [['mesh', '<built-in BoxMesh>'] as const],
      },
      { ...node, path: './Prop', name: 'Prop', type: '', instance: 'res://prop.tscn' },
      { ...node, path: './Prop/Deep', name: 'Deep', type: 'Node' },
    ]
    expect(sceneTree(nodes, undefined, true)).toEqual([
      'World (Node3D)',
      '  %Spinner (MeshInstance3D) res://spinner.gd [movers]',
      '      mesh = <built-in BoxMesh>',
      '  Prop (override) <- res://prop.tscn',
      '    Deep (Node)',
    ])
    expect(sceneTree(nodes, 1, false)).toHaveLength(3)
  })

  it('marks a placeholder instance', () => {
    const prop = { ...node, path: './Prop', name: 'Prop', instance: 'res://prop.tscn' }
    const [, placeholder] = sceneTree([node, { ...prop, placeholder: true }], undefined, false)
    const [, loaded] = sceneTree([node, prop], undefined, false)
    expect(placeholder).toContain('placeholder')
    expect(loaded).not.toContain('placeholder')
  })

  it('cuts a long tree, pointing at --depth', () => {
    const many = Array.from({ length: 1000 }, (_, index) => ({ ...node, path: `./N${index}` }))
    const tree = sceneTree(many, undefined, false)
    expect(tree.length).toBeLessThan(many.length)
    expect(tree.at(-1)).toContain('--depth')
  })

  it('counts the root as depth 0', () => {
    expect([nodeDepth('.'), nodeDepth('./A'), nodeDepth('A/B')]).toEqual([0, 1, 2])
  })

  it('names binds, unbinds and flags beyond CONNECT_PERSIST', () => {
    const found = { source: 'Timer', signal: 'timeout', target: 'Spinner', method: 'tick' }
    expect(describeConnection({ ...found, flags: 2, binds: 0, unbinds: 0 })).toBe(
      'Timer.timeout -> Spinner.tick',
    )
    expect(describeConnection({ ...found, flags: 3, binds: 1, unbinds: 2 })).toBe(
      'Timer.timeout -> Spinner.tick  (binds 1, unbinds 2, flags 1)',
    )
  })
})

describe('scene shot', () => {
  it('shoots from named cameras, then a temporary one per at and look pair', () => {
    expect(shotCameras(['Camera'], ['0,4,8'], ['0,0,0'])).toEqual([
      { label: 'Camera', path: 'Camera' },
      { label: 'at 0,4,8 look 0,0,0', at: [0, 4, 8], look: [0, 0, 0] },
    ])
  })

  it('refuses an at without its look', () => {
    expect(() => shotCameras([], ['0,4,8'], [])).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
  })

  it("gives each shot's PNG, size and luminance, or its error, and warns of blank ones", () => {
    const sky = { label: 'Sky', path: '/out/Sky.png', size: [640, 360] as const, mean: 0, std: 0 }
    const data = shotData(staged({}), {
      out: '/out',
      shots: [
        { label: 'Camera', path: '/out/Camera.png', size: [640, 360], mean: 120.25, std: 30 },
        sky,
        { label: 'Gone', error: 'no such camera' },
      ],
      sheet: undefined,
    })
    const [camera, , gone] = data.shots
    expect(camera).toContain('/out/Camera.png')
    expect(camera).toContain('640x360')
    expect(gone).toContain('Gone')
    expect(gone).toContain('no such camera')
    expect(data.warning).toBeDefined()
    expect(data).not.toHaveProperty('sheet')
    const lit = shotData(staged({}), {
      out: '/out',
      shots: [{ ...sky, std: 30 }],
      sheet: '/out/sheet.png',
    })
    expect(lit.warning).toBeUndefined()
    expect(lit.sheet).toBe('/out/sheet.png')
  })
})
