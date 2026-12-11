import { describe, expect, it } from 'vitest'

import {
  drawnOnGpu,
  drawnShots,
  figureRig,
  hipsWalk,
  oneJump,
  walkDiff,
} from '../../src/selftest/verdicts.ts'

/**
 * Each verdict passes the data it describes and names what is wrong with each near miss.
 * @param verdict - The verdict.
 * @param good - The good.
 * @param misses - The misses.
 */
function holds<D>(
  verdict: (data: D) => string | null,
  good: D,
  misses: Readonly<Record<string, D>>,
): void {
  it('passes the data it describes', () => {
    expect(verdict(good)).toBeNull()
  })
  it.each(Object.entries(misses))('fails %s', (_, data) => {
    expect(verdict(data)).toEqual(expect.any(String))
  })
}

const shot = (spread: number) => `shot.png 640x360 std ${spread}`

describe('drawnShots', () => {
  holds(
    drawnShots(2),
    { shots: [shot(12.5), shot(3)] },
    {
      'too few shots': { shots: [shot(12.5)] },
      'no shots at all': {},
      'a flat image': { shots: [shot(12.5), shot(0.2)] },
      'a shot without its spread': { shots: [shot(12.5), 'shot.png 640x360'] },
    },
  )
})

describe('drawnOnGpu', () => {
  holds(
    drawnOnGpu,
    { renderer: 'NVIDIA GeForce', shots: [shot(8)] },
    {
      'a software render': { renderer: 'llvmpipe (LLVM 19)', shots: [shot(8)] },
      'a blank GPU shot': { renderer: 'NVIDIA GeForce', shots: [shot(0)] },
    },
  )
})

const jumpAt = (frame: number) => `frame ${frame} Spinner.position.x +1.0`

describe('oneJump', () => {
  holds(
    oneJump,
    { spikes: 1, shown: [jumpAt(45)] },
    {
      'no jump': { spikes: 0, shown: [] },
      'a jump on the wrong frame': { spikes: 1, shown: [jumpAt(12)] },
      'a second spike': { spikes: 2, shown: [jumpAt(44), 'frame 60 Spinner.rotation.y +3.0'] },
    },
  )
})

const hand = { name: 'Hand', parent: 'Hips', global: [0.5, 1.25, 0] }
const rig = (bone: object, attachment = 'Hand') => ({
  skeletons: [{ bones: [{ name: 'Hips', parent: '', global: [0, 1, 0] }, bone] }],
  attachments: [{ bone: attachment }],
})

describe('figureRig', () => {
  holds(figureRig, rig(hand), {
    'a rig without skeletons': {},
    'a hand under another bone': rig({ ...hand, parent: 'Spine' }),
    'a hand out of place': rig({ ...hand, global: [0.5, 1, 0] }),
    'a grip on another bone': rig(hand, 'Hips'),
  })
})

const largest = (track: string, max: number) => ({
  diff: [{ onlyOurs: ['Skeleton3D:Hips (rotation)'], largest: [{ track, max }] }],
})

describe('walkDiff', () => {
  holds(walkDiff, largest('Skeleton3D:Hips (position)', 1), {
    'no comparison': {},
    'another track only here': { diff: [{ onlyOurs: ['Skeleton3D:Hand (position)'] }] },
    'no largest difference': { diff: [{ onlyOurs: ['Skeleton3D:Hips (rotation)'] }] },
    'the largest difference on another track': largest('Skeleton3D:Hand (position)', 1),
    'the hips apart by too much': largest('Skeleton3D:Hips (position)', 2),
  })
})

const travel = (bone: string, ground: number, turn: number) => ({
  clips: [{ root: { bone, ground, turn } }],
})

describe('hipsWalk', () => {
  holds(hipsWalk, travel('Hips', 2, 90), {
    'no clips': {},
    'a clip without root travel': { clips: [{ root: null }] },
    'travel on another bone': travel('Hand', 2, 90),
    'too short a walk': travel('Hips', 1, 90),
    'too small a turn': travel('Hips', 2, 45),
  })
  it('passes the turn either way round', () => {
    expect(hipsWalk(travel('Hips', 2, -90))).toBeNull()
  })
})
