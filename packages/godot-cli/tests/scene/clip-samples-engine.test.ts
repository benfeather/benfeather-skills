import { beforeAll, describe, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import type { BonePoses, ClipsOutcome } from '../../src/scene/rig-text.ts'
import { isolation, useFixtures } from '../support/fixtures.ts'

// The real engine runs gd/bone_sampler.gd headless, so this skips where no Godot is on PATH; the
// toolset's check in nix flake check gives it one.
const canRun = isolation && Bun.which(process.env['GODOT'] ?? 'godot') !== null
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

async function sampled(input: Record<string, unknown>): Promise<Map<string, BonePoses>> {
  const f = fixtures({
    'project.godot': 'config_version=5\n',
    'rig.tscn': rig,
    'reach.tres': reach,
  })
  const result = await execute('scene clips', { scene: 'rig.tscn', ...input }, f.ws.root)
  expect(result.error).toBeNull()
  const clips = (result.data as ClipsOutcome).clips ?? []
  return new Map(clips.map((clip) => [clip.name, clip.bonePoses ?? { unavailable: 'none' }]))
}

function posed(poses: BonePoses | undefined) {
  if (poses === undefined || 'unavailable' in poses) throw new Error('no poses were sampled')
  return poses
}

describe.skipIf(!canRun)('scene clips --samples', () => {
  let byClip = new Map<string, BonePoses>()
  beforeAll(async () => {
    byClip = await sampled({ bone: 'Root,Lower', samples: 4 })
  }, 120_000)

  it("spreads samples over a clip, leaving out a looping clip's repeated end", () => {
    const once = posed(byClip.get('reach'))
    const looping = posed(byClip.get('turn'))
    expect(once.times).toHaveLength(4)
    expect(looping.times).toHaveLength(4)
    expect(once.times.at(-1)).toBe(1)
    expect(looping.times.at(-1)).toBeLessThan(2)
  })

  it('means rotations across the ±180 degree wrap, where averaged Euler angles fail', () => {
    const root = posed(byClip.get('turn')).bones.find((bone) => bone.bone === 'Root')
    // The quaternion of a half turn about Y is ±(0, 1, 0, 0).
    expect(Math.abs(root?.mean.rotation[1] ?? 0)).toBeCloseTo(1, 3)
    expect(root?.mean.spreadDegrees).toBeCloseTo(10, 1)
  })
})

it.skipIf(!canRun).each([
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
    const [lower] = posed(byClip.get('reach')).bones
    for (const [axis, value] of expected.yAxis.entries())
      expect(lower?.mean.yAxis[axis]).toBeCloseTo(value, 3)
    for (const [axis, value] of expected.origin.entries())
      expect(lower?.mean.origin[axis]).toBeCloseTo(value, 3)
  },
  120_000,
)
