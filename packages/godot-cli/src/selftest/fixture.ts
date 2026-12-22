// The fixture project godot-cli's selftest builds: its files, GUT's tests and the broken scripts.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'

/** The fixture project: an autoload, a class reaching it, scenes, and -s scripts that misbehave. */
const projectFiles: Readonly<Record<string, string>> = {
  '.gitignore': '.tmp/\n.godot/\n',
  'godot-cli.json': `${JSON.stringify({ version: 1, devShell: 'none' }, null, 2)}\n`,
  'project.godot': `config_version=5

[application]

config/name="godot-cli selftest"
config/features=PackedStringArray("{version}")
run/main_scene="res://main.tscn"

[autoload]

Bus="*res://bus.gd"
`,
  'bus.gd': 'extends Node\n\nvar value := 7\n',
  'uses_bus.gd':
    'class_name UsesBus\nextends RefCounted\n\n\nstatic func get_value() -> int:\n\treturn Bus.value\n',
  'main.gd': 'extends Node\n\n\nfunc _ready() -> void:\n\tprint("main ready")\n',
  'main.tscn':
    '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node"]\nscript = ExtResource("1")\n',
  'tools/boom.gd':
    'extends SceneTree\n\n\nfunc _initialize() -> void:\n\tpush_error("boom")\n\tquit()\n',
  'tools/reach.gd':
    'extends SceneTree\n\n\nfunc _initialize() -> void:\n\tprint("value=", UsesBus.get_value())\n\tquit()\n',
  'tools/hang.gd': 'extends SceneTree\n',
  'tools/exit3.gd':
    'extends SceneTree\n\n\nfunc _initialize() -> void:\n\tprint("bye")\n\tquit(3)\n',
  // A lit 3D scene with a camera, an instanced prop, a signal connection and a box that moves
  // smoothly but jumps once (its 45th frame); a 2D scene; a setup script.
  'spinner.gd':
    'extends MeshInstance3D\n\nvar ticks := 0\n\n\nfunc _process(delta: float) -> void:\n\tticks += 1\n\trotate_y(delta)\n\tposition.x += delta * 0.5\n\tif ticks == 45:\n\t\tposition.x += 1.0\n\n\nfunc _on_tick() -> void:\n\tpass\n',
  'prop.tscn':
    '[gd_scene format=3]\n\n[sub_resource type="SphereMesh" id="ball"]\n\n[node name="Prop" type="MeshInstance3D"]\nmesh = SubResource("ball")\n',
  'world.tscn': `[gd_scene format=3]

[ext_resource type="Script" path="res://spinner.gd" id="1"]
[ext_resource type="PackedScene" path="res://prop.tscn" id="2"]

[sub_resource type="BoxMesh" id="box"]

[sub_resource type="PlaneMesh" id="plane"]
size = Vector2(10, 10)

[node name="World" type="Node3D"]

[node name="Camera" type="Camera3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 0.894, 0.447, 0, -0.447, 0.894, 0, 3, 6)
current = true

[node name="Sun" type="DirectionalLight3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 0.5, 0.866, 0, -0.866, 0.5, 0, 5, 0)

[node name="Floor" type="MeshInstance3D" parent="."]
mesh = SubResource("plane")

[node name="Spinner" type="MeshInstance3D" parent="." groups=["movers"]]
unique_name_in_owner = true
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -1, 0.5, 0)
mesh = SubResource("box")
script = ExtResource("1")

[node name="Prop" parent="." instance=ExtResource("2")]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0.5, 0)

[node name="Timer" type="Timer" parent="."]
autostart = true

[connection signal="timeout" from="Timer" to="Spinner" method="_on_tick"]
`,
  'flat.tscn': `[gd_scene format=3]

[node name="Flat" type="Node2D"]

[node name="Back" type="ColorRect" parent="."]
offset_right = 400.0
offset_bottom = 300.0
color = Color(0.1, 0.3, 0.6, 1)

[node name="Shape" type="Polygon2D" parent="."]
color = Color(1, 0.8, 0.2, 1)
polygon = PackedVector2Array(100, 100, 300, 120, 200, 260)

[node name="Camera" type="Camera2D" parent="."]
position = Vector2(200, 150)
`,
  'tools/raise.gd':
    'extends RefCounted\n\n\nfunc setup(root: Node) -> void:\n\tawait root.get_tree().process_frame\n\troot.get_node("Spinner").position.y = 3.0\n',
}

const gutTests: Readonly<Record<string, string>> = {
  'tests/pass_test.gd':
    'extends GutTest\n\n\nfunc test_passes() -> void:\n\tassert_eq(UsesBus.get_value(), 7)\n\n\nfunc test_prints_and_writes_scratch() -> void:\n\tprint("selftest: printed by a test")\n\tassert_not_null(FileAccess.open("res://.tmp/probe.txt", FileAccess.WRITE))\n',
  'tests/fail_test.gd':
    'extends GutTest\n\n\nfunc test_fails() -> void:\n\tassert_eq(1, 2, "one is not two")\n',
}

export const negatives: Readonly<Record<string, string>> = {
  'negative/broken.gd': 'extends Node\n\n\nfunc broken() -> int:\n\treturn undefined_name\n',
  'negative/warned.gd': 'extends Node\n\n\nfunc warned() -> void:\n\tvar unused := 1\n',
}

export function write(root: string, files: Readonly<Record<string, string>>, version = ''): void {
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text.replaceAll('{version}', version))
  }
}

/**
 * The engine's major.minor, as project.godot's features name it.
 * @param env - The environment it runs under.
 * @returns The engine's major.minor, as project.godot's features name it.
 */
export function engineVersion(env: Readonly<NodeJS.ProcessEnv>): string {
  const godot = env['GODOT'] ?? 'godot'
  const found = Bun.spawnSync([godot, '--version'], { env, stdin: 'ignore' }).stdout.toString()
  return /^(\d+\.\d+)/u.exec(found)?.[1] ?? '4.0'
}

/**
 * Writes and commits the fixture project, with GUT and its tests when given GUT's folder.
 * @param root - The root folder.
 * @param gut - GUT's run.
 * @param version - The version.
 */
export function build(root: string, gut: string | null, version: string): void {
  Bun.spawnSync(['git', 'init', '--quiet', root])
  git(root, ['config', 'user.name', 'godot-cli selftest'])
  git(root, ['config', 'user.email', 'selftest@example.test'])
  write(root, projectFiles, version)
  if (gut !== null) {
    cpSync(gut, join(root, 'addons/gut'), { recursive: true })
    write(root, gutTests)
  }
  git(root, ['add', '.'])
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Fixture'])
}

/**
 * A worktree of the fixture with its import cache, for checks that run beside others: godot-cli
 * runs most commands one at a time in a checkout.
 * @param root - The fixture, imported and committed.
 * @param name - The worktree's name.
 * @returns The worktree's folder, in the fixture's ignored .tmp/.
 */
export function worktree(root: string, name: string): string {
  const path = join(root, '.tmp', 'checks', name)
  git(root, ['-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--quiet', '--detach', path])
  const cache = join(root, '.godot')
  if (existsSync(cache)) cpSync(cache, join(path, '.godot'), { recursive: true })
  return path
}
