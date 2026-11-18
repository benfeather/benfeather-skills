// The selftest's rig checks: scene rig and scene clips on a two-bone figure whose walk moves its
// hips 2 m and turns them 90 degrees, and a library whose walk moves them 3 m.
import { git } from 'dev-runtime'

import { write } from './selftest-fixture.ts'
import type { Checker } from './selftest-tally.ts'

const rigFiles: Readonly<Record<string, string>> = {
  'rig/figure.tscn': `[gd_scene format=3]

[sub_resource type="Animation" id="walk"]
resource_name = "walk"
length = 1.0
loop_mode = 1
tracks/0/type = "position_3d"
tracks/0/imported = false
tracks/0/enabled = true
tracks/0/path = NodePath("Skeleton3D:Hips")
tracks/0/interp = 1
tracks/0/loop_wrap = true
tracks/0/keys = PackedFloat32Array(0, 1, 0, 1, 0, 1, 1, 0, 1, 2)
tracks/1/type = "rotation_3d"
tracks/1/imported = false
tracks/1/enabled = true
tracks/1/path = NodePath("Skeleton3D:Hips")
tracks/1/interp = 1
tracks/1/loop_wrap = true
tracks/1/keys = PackedFloat32Array(0, 1, 0, 0, 0, 1, 1, 1, 0, 0.7071068, 0, 0.7071068)

[sub_resource type="AnimationLibrary" id="clips"]
_data = {
&"walk": SubResource("walk")
}

[sub_resource type="BoxMesh" id="box"]

[node name="Figure" type="Node3D"]

[node name="Skeleton3D" type="Skeleton3D" parent="."]
bones/0/name = "Hips"
bones/0/parent = -1
bones/0/rest = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0)
bones/0/enabled = true
bones/0/position = Vector3(0, 1, 0)
bones/0/rotation = Quaternion(0, 0, 0, 1)
bones/0/scale = Vector3(1, 1, 1)
bones/1/name = "Hand"
bones/1/parent = 0
bones/1/rest = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0.25, 0)
bones/1/enabled = true
bones/1/position = Vector3(0.5, 0.25, 0)
bones/1/rotation = Quaternion(0, 0, 0, 1)
bones/1/scale = Vector3(1, 1, 1)

[node name="Body" type="MeshInstance3D" parent="Skeleton3D"]
mesh = SubResource("box")
skeleton = NodePath("..")

[node name="Grip" type="BoneAttachment3D" parent="Skeleton3D"]
bone_name = "Hand"
bone_idx = 1

[node name="AnimationPlayer" type="AnimationPlayer" parent="."]
libraries = {
&"": SubResource("clips")
}
`,
  'rig/walk_fast.tres': `[gd_resource type="AnimationLibrary" format=3]

[sub_resource type="Animation" id="walk"]
resource_name = "walk"
length = 1.0
loop_mode = 1
tracks/0/type = "position_3d"
tracks/0/imported = false
tracks/0/enabled = true
tracks/0/path = NodePath("Skeleton3D:Hips")
tracks/0/interp = 1
tracks/0/loop_wrap = true
tracks/0/keys = PackedFloat32Array(0, 1, 0, 1, 0, 1, 1, 0, 1, 3)

[resource]
_data = {
&"walk": SubResource("walk")
}
`,
}

type Rig = {
  skeletons?: { bones: { name: string; parent: string; global: number[] }[] }[]
  attachments?: { bone: string }[]
}
type Diff = { diff?: { onlyOurs?: string[]; largest?: { track: string; max: number }[] }[] }

/** The figure's hand, under its hips 0.5 m out and 1.25 m up, and the grip on it. */
function figureRig(data: unknown): string | null {
  const rig = data as Rig
  const hand = rig.skeletons?.[0]?.bones.find((bone) => bone.name === 'Hand')
  if (hand?.parent !== 'Hips') return `Hand's parent is ${hand?.parent ?? 'missing'}, wanted Hips`
  if (hand.global.join(',') !== '0.5,1.25,0')
    return `Hand at ${hand.global.join(',')}, wanted 0.5,1.25,0`
  return rig.attachments?.[0]?.bone === 'Hand' ? null : 'no attachment on Hand'
}

/** The walks' comparison: the hips' rotation only here, and their position 1 m apart at most. */
function walkDiff(data: unknown): string | null {
  const [pair] = (data as Diff).diff ?? []
  if (pair?.onlyOurs?.join() !== 'Skeleton3D:Hips (rotation)')
    return `only here: ${pair?.onlyOurs?.join() ?? 'none'}, wanted the hips' rotation`
  const [largest] = pair.largest ?? []
  return largest?.track === 'Skeleton3D:Hips (position)' && Math.abs(largest.max - 1) < 0.01
    ? null
    : `largest difference ${JSON.stringify(largest)}, wanted the hips' position by 1 m`
}

/** The clips' first root travel, when it is the hips' 2 m walk turning 90 degrees. */
function hipsWalk(data: unknown): string | null {
  const [clip] =
    (data as { clips?: { root: { bone: string; ground: number; turn: number } | null }[] }).clips ??
    []
  const root = clip?.root
  if (root?.bone !== 'Hips') return `root bone ${root?.bone ?? 'none'}, wanted Hips`
  return Math.abs(root.ground - 2) < 0.01 && Math.abs(Math.abs(root.turn) - 90) < 0.5
    ? null
    : `hips moved ${root.ground} m and turned ${root.turn} deg, wanted 2 m and 90`
}

export function rigChecks(tally: Checker): void {
  write(tally.root, rigFiles)
  git(tally.root, ['add', 'rig'])
  git(tally.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Rig'])
  tally.expect(
    'scene rig reads the skeleton, mesh, attachment and clips',
    ['scene', 'rig', 'rig/figure.tscn'],
    {
      ok: true,
      has: ['"name":"walk"'],
      data: figureRig,
    },
  )
  tally.expect(
    "scene clips measures the root bone's travel and lists its tracks",
    ['scene', 'clips', 'rig/figure.tscn', '--bone', 'Hips'],
    {
      ok: true,
      has: ['Skeleton3D:Hips', '"type":"rotation"'],
      data: hipsWalk,
    },
  )
  tally.expect(
    'scene clips --diff finds the track only one side has and the one that differs',
    ['scene', 'clips', 'rig/figure.tscn', '--diff', 'rig/walk_fast.tres'],
    {
      ok: true,
      data: walkDiff,
    },
  )
}
