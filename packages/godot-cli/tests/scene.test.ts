import { describe, expect, it } from 'vitest'

import { describeSpike, readTrace, spikes, steps, summary } from '../src/operations/motion.ts'
import { stripFilter, stripWindow } from '../src/operations/scene-movie.ts'
import { traceChannels } from '../src/operations/scene-trace.ts'
import { describeConnection, nodeDepth, sceneTree, shotCameras } from '../src/operations/scene.ts'
import { defined } from './fixtures.ts'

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

/** A trace row: x runs smoothly but for a jump at frame 5, and `still` blips at frame 7. */
function traceRow(frame: number): string {
  const x = frame * 0.1 + (frame >= 5 ? 1 : 0)
  return `${frame},${frame / 60},${x},${frame === 7 ? 1 : 0}`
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
})

describe('scene movie', () => {
  it('reads a strip window inside the recording', () => {
    expect(stripWindow('0.5:1', 2)).toEqual([0.5, 1])
    for (const bad of ['1', '1:0.5', '0:3', 'a:b'])
      expect(() => stripWindow(bad, 2)).toThrow(
        expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
      )
  })

  it('tiles every frame of the window, 8 to a row, capped at 240', () => {
    expect(stripFilter([0.5, 1], 20).note).toBe('frames 10-19, 8 per row, 2 rows')
    expect(stripFilter([0, 10], 60).note).toBe('frames 0-239, 8 per row, 30 rows, capped at 240')
  })
})

describe('scene trace', () => {
  it('splits each channel into its node and every comma-separated property', () => {
    expect(traceChannels(['Enemy/Body:position:y', '.:rotation, scale'])).toEqual([
      { node: 'Enemy/Body', prop: 'position:y' },
      { node: '.', prop: 'rotation' },
      { node: '.', prop: 'scale' },
    ])
    expect(() => traceChannels(['position'])).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
  })

  it('steps an angle the short way round its wrap', () => {
    expect(steps({ name: 'r', values: [179, -179, 179], wrap: 360 })).toEqual([2, -2])
  })

  it('finds the one jump in smooth motion, and any step in a still channel', () => {
    const csv = [
      'frame,time,x,still',
      ...Array.from({ length: 10 }, (_, frame) => traceRow(frame)),
    ].join('\n')
    const { frames, channels } = readTrace(csv, {})
    const found = spikes(frames, channels, 6)
    expect(found.map((spike) => [spike.frame, spike.channel])).toEqual([
      [5, 'x'],
      [7, 'still'],
      [8, 'still'],
    ])
    expect(describeSpike(defined(found[0]))).toBe('frame 5  x  step +1.1 (11x median |step| 0.1)')
    expect(describeSpike(defined(found[1]))).toContain('from still')
    expect(summary(defined(channels[0]))).toBe('x  min 0  max 1.9  mean 0.95  median |step| 0.1')
  })
})
