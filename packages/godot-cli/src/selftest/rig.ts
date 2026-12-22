// The selftest's rig checks: scene rig and scene clips on a two-bone figure whose walk moves its
// hips 2 m and turns them 90 degrees, and a library whose walk moves them 3 m.
import { git } from '@benfeather-skills/engine-runtime'

import { write } from './fixture.ts'
import type { Checker } from './tally.ts'
import { figureRig, hipsWalk, walkDiff } from './verdicts.ts'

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

export async function rigChecks(tally: Checker): Promise<void> {
  write(tally.root, rigFiles)
  git(tally.root, ['add', 'rig'])
  git(tally.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Rig'])
  await tally.expect(
    'scene rig reads the skeleton, mesh, attachment and clips',
    ['scene', 'rig', 'rig/figure.tscn'],
    {
      ok: true,
      has: ['"name":"walk"'],
      data: figureRig,
    },
  )
  await tally.expect(
    "scene clips measures the root bone's travel and lists its tracks",
    ['scene', 'clips', 'rig/figure.tscn', '--bone', 'Hips'],
    {
      ok: true,
      has: ['Skeleton3D:Hips', '"type":"rotation"'],
      data: hipsWalk,
    },
  )
  await tally.expect(
    'scene clips --diff finds the track only one side has and the one that differs',
    ['scene', 'clips', 'rig/figure.tscn', '--diff', 'rig/walk_fast.tres'],
    {
      ok: true,
      data: walkDiff,
    },
  )
}
