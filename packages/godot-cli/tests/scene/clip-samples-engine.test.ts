import { ownEnv } from '@benfeather-skills/engine-runtime'
import { beforeAll, describe, expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { isolation, useFixtures, withGodot, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

// The real engine runs gd/bone_sampler.gd headless, so this skips where no Godot is on PATH; the
// dev shell, where CI's engine-tests job runs, gives it one.
const canRun = isolation && Bun.which(ownEnv()['GODOT'] ?? 'godot') !== null
const fixtures = useFixtures()

// Root > Upper > Lower, each 1 m up its parent's +Y. reach holds Upper turned 90 degrees about Z
// for its 1 s; turn loops over 2 s, Root about Y from 170 to -170 degrees (through 180) and back.
const rig = await Bun.file(new URL('./fixtures/sample-rig.tscn', import.meta.url)).text()
// reach on its own, to sample on a --body that supplies the skeleton.
const reach = `[gd_resource type="Animation" format=3]

[resource]
length = 1.0
tracks/0/type = "rotation_3d"
tracks/0/path = NodePath("Skeleton3D:Upper")
tracks/0/keys = PackedFloat32Array(0, 1, 0, 0, 0.70710678, 0.70710678)
`

async function sampled(input: Readonly<Record<string, unknown>>): Promise<Map<string, BonePoses>> {
  const f = fixtures({
    'project.godot': 'config_version=5\n',
    'rig.tscn': rig,
    'reach.tres': reach,
  })
  const result = await execute('scene clips', { scene: 'rig.tscn', ...input }, f.ws.root)
  expect(result.error).toBeNull()
  const clips = clipsOutcome.parse(result.data).clips ?? []
  return new Map(clips.map((clip) => [clip.name, clip.bonePoses ?? { unavailable: 'none' }]))
}

// The parts of scene clips' outcome these tests read: each clip's sampled bone poses.
const vector = z.tuple([z.number(), z.number(), z.number()])
const pose = z.object({
  rotation: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  degrees: vector,
  yAxis: vector,
  origin: vector,
})
const bonePoses = z.union([
  z.object({ unavailable: z.string() }),
  z.object({
    frame: z.string(),
    times: z.array(z.number()),
    bones: z.array(
      z.object({
        bone: z.string(),
        samples: z.array(pose),
        mean: pose.extend({ spreadDegrees: z.number() }),
      }),
    ),
  }),
])
type BonePoses = z.infer<typeof bonePoses>
const clipsOutcome = z.looseObject({
  clips: z.array(z.looseObject({ name: z.string(), bonePoses: bonePoses.optional() })).optional(),
})

function posed(poses: BonePoses | undefined) {
  if (poses === undefined || 'unavailable' in poses) throw new Error('no poses were sampled')
  return poses
}

/**
 * The mean pose of a bone sampled through a clip.
 * @param byClip - The by clip.
 * @param clip - The clip.
 * @param bone - The bone.
 * @returns The mean pose of a bone sampled through a clip.
 */
function meanOf(byClip: ReadonlyMap<string, BonePoses>, clip: string, bone: string) {
  const found = posed(byClip.get(clip)).bones.find((entry) => entry.bone === bone)
  if (found === undefined) throw new Error(`${bone} was not sampled in ${clip}`)
  return found.mean
}

/**
 * A vector to 3 decimals, without a negative zero.
 * @param values - The values.
 * @returns A vector to 3 decimals, without a negative zero.
 */
const near = (values: readonly number[]) =>
  values.map((value) => Math.round(value * 1000) / 1000 + 0)

describe('scene clips --samples', () => {
  let byClip = new Map<string, BonePoses>()
  // The engine samples once for the block's tests, each of which skips with a note without one
  beforeAll(async () => {
    if (canRun) byClip = await sampled({ bone: 'Root,Lower', samples: 4 })
  })

  withGodot("spreads samples over a clip, leaving out a looping clip's repeated end", () => {
    const once = posed(byClip.get('reach'))
    const looping = posed(byClip.get('turn'))
    expect(once.times).toHaveLength(4)
    expect(looping.times).toHaveLength(4)
    expect(once.times.at(-1)).toBe(1)
    expect(looping.times.at(-1)).toBeLessThan(2)
  })

  withGodot('means rotations across the ±180 degree wrap, where averaged Euler angles fail', () => {
    const root = meanOf(byClip, 'turn', 'Root')
    // The quaternion of a half turn about Y is ±(0, 1, 0, 0).
    expect(Math.abs(root.rotation[1])).toBeCloseTo(1, 3)
    expect(root.spreadDegrees).toBeCloseTo(10, 1)
  })
})

withGodot.each([
  [{}, { yAxis: [-1, 0, 0], origin: [-1, 1, 0] }],
  [{ frame: 'Upper' }, { yAxis: [0, 1, 0], origin: [0, 1, 0] }],
])(
  "gives a bone's pose in another bone's frame, on a --body's skeleton (%o)",
  async (frame, expected) => {
    const byClip = await sampled({
      scene: 'reach.tres',
      body: 'rig.tscn',
      bone: 'Lower',
      times: '0.5',
      ...frame,
    })
    const lower = meanOf(byClip, 'reach', 'Lower')
    expect({ yAxis: near(lower.yAxis), origin: near(lower.origin) }).toEqual(expected)
  },
  testLimitMs,
)
