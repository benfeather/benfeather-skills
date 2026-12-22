import { expect } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures, withGodot, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

// The real engine runs gd/inspect_clips.gd headless, so this skips where no Godot is on PATH; the
// dev shell, where CI's engine-tests job runs, gives it one.
const fixtures = useFixtures()

// A clip whose Hips bone moves 2 m along X: no bone named, so the runner tries its root bones.
const walk = `[gd_resource type="Animation" format=3]

[resource]
length = 1.0
tracks/0/type = "position_3d"
tracks/0/imported = false
tracks/0/enabled = true
tracks/0/path = NodePath("Skeleton3D:Hips")
tracks/0/interp = 1
tracks/0/loop_wrap = true
tracks/0/keys = PackedFloat32Array(0, 1, 0, 0, 0, 1, 1, 2, 0, 0)
tracks/1/type = "rotation_3d"
tracks/1/path = NodePath("Skeleton3D:LeftFoot")
tracks/1/keys = PackedFloat32Array(0, 1, 0, 0, 0, 1, 0.5, 1, 0, 0, 0.70710678, 0.70710678, 1, 1, 0, 0, 0, -1)
tracks/2/type = "rotation_3d"
tracks/2/path = NodePath("Skeleton3D:RightFoot")
tracks/2/keys = PackedFloat32Array(0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, -1)
`

withGodot.each([{}, { rootBone: 'Hips' }])(
  "scene clips finds a clip's root bone on the real engine without a script error (%o)",
  async (given) => {
    const f = fixtures({ 'project.godot': 'config_version=5\n', 'walk.tres': walk })
    const result = await execute('scene clips', { scene: 'walk.tres', ...given }, f.ws.root)
    expect(result.error).toBeNull()
    expect(JSON.stringify(result.data)).toContain('"ground":2')
  },
  testLimitMs,
)

withGodot(
  'measures selected rotation tracks across all keys regardless of quaternion sign',
  async () => {
    const f = fixtures({ 'project.godot': 'config_version=5\n', 'walk.tres': walk })
    const result = await execute(
      'scene clips',
      { scene: 'walk.tres', bone: '{Left*,Right*}' },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    expect(result.data).toMatchObject({
      clips: [
        {
          trackList: [
            { path: 'Skeleton3D:LeftFoot', swingDegrees: 90 },
            { path: 'Skeleton3D:RightFoot', swingDegrees: 0 },
          ],
        },
      ],
    })
  },
  testLimitMs,
)

// LeftFoot rises by 2 units. Its two vertices at Y=-1 follow 75% of that motion,
// and the scene root adds 3. The lower, Hips-weighted vertex must be excluded.
const lift = `[gd_resource type="Animation" format=3]

[resource]
length = 1.0
tracks/0/type = "position_3d"
tracks/0/path = NodePath("SourceSkeleton:LeftFoot")
tracks/0/keys = PackedFloat32Array(0, 1, 0, 1, 0, 1, 1, 0, 3, 0)
`

withGodot.each([
  [
    {},
    {
      feet: [
        { bone: 'LeftFoot', minY: 2, maxY: 3.5, minAt: 0 },
        { bone: 'RightFoot', minY: 2.5, maxY: 2.5, minAt: 0 },
      ],
      samples: 31,
    },
  ],
  [{ footBone: 'NoMatch' }, { unavailable: 'no skinned mesh vertices match foot bones NoMatch' }],
])(
  'samples weighted foot mesh height with %o',
  async (options, expected) => {
    const body = await Bun.file(new URL('./fixtures/foot-body.tscn', import.meta.url)).text()
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'lift.tres': lift,
      'body.tscn': body,
    })
    const result = await execute(
      'scene clips',
      { scene: 'lift.tres', body: 'body.tscn', ...options },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    expect(result.data).toMatchObject({ clips: [{ footHeight: expected }] })
  },
  testLimitMs,
)

withGodot(
  'scene clips compares a clip with itself in another file, finding no difference',
  async () => {
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'walk.tres': walk,
      'copy.tres': walk,
    })
    const result = await execute(
      'scene clips',
      { scene: 'walk.tres', diff: 'copy.tres' },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    expect(result.data).toMatchObject({ other: 'res://copy.tres' })
  },
  testLimitMs,
)
