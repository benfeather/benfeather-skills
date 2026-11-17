// godot-dev selftest: builds a small Godot project in a temporary folder and runs godot-dev's own
// commands on it against the real Godot on PATH, one Godot at a time, checking each verdict. It
// needs no project of its own, so the command line runs it before looking for one.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { git } from './core/context.ts'
import type { Result } from './core/operations.ts'

const cli = join(import.meta.dirname, 'cli.ts')
const childTimeoutMs = 900_000

/** The fixture project: an autoload, a class reaching it, scenes, and -s scripts that misbehave. */
const projectFiles: Readonly<Record<string, string>> = {
  '.gitignore': '.tmp/\n.godot/\n',
  'godot-dev.json': `${JSON.stringify({ version: 1, devShell: 'none' }, null, 2)}\n`,
  'project.godot': `config_version=5

[application]

config/name="godot-dev selftest"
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
    'extends GutTest\n\n\nfunc test_passes() -> void:\n\tassert_eq(UsesBus.get_value(), 7)\n',
  'tests/fail_test.gd':
    'extends GutTest\n\n\nfunc test_fails() -> void:\n\tassert_eq(1, 2, "one is not two")\n',
}

const negatives: Readonly<Record<string, string>> = {
  'negative/broken.gd': 'extends Node\n\n\nfunc broken() -> int:\n\treturn undefined_name\n',
  'negative/warned.gd': 'extends Node\n\n\nfunc warned() -> void:\n\tvar unused := 1\n',
}

type Status = 'PASS' | 'FAIL' | 'SKIP'

/** What a check wants of a command's result. */
interface Expectation {
  readonly ok: boolean
  readonly code?: string
  /** Text the result's JSON must hold. */
  readonly has?: readonly string[]
  /** Further checks on the result's data, each returning what is wrong or null. */
  readonly data?: (data: unknown) => string | null
}

class Tally {
  readonly lines: string[] = []
  readonly counts: Record<Status, number> = { PASS: 0, FAIL: 0, SKIP: 0 }

  readonly root: string

  constructor(root: string) {
    this.root = root
  }

  record(status: Status, name: string, detail = ''): void {
    this.counts[status] += 1
    this.lines.push(`${status} ${name}${detail === '' ? '' : `: ${detail}`}`)
  }

  /** Runs godot-dev ARGS --json in the fixture and checks its result against `want`. */
  expect(name: string, args: readonly string[], want: Expectation): Result | null {
    const child = Bun.spawnSync([process.execPath, cli, '--json', ...args], {
      cwd: this.root,
      env: { ...process.env, GODOT_DEV_SELF: undefined },
      stdin: 'ignore',
      timeout: childTimeoutMs,
    })
    const output = child.stdout.toString()
    let result: Result | null = null
    try {
      result = JSON.parse(output.trim().split('\n').at(-1) ?? '') as Result
    } catch {
      result = null
    }
    const wrong = problems(result, want)
    this.record(wrong.length > 0 ? 'FAIL' : 'PASS', name, wrong.join('; '))
    if (wrong.length > 0) {
      this.lines.push(`  $ godot-dev ${args.join(' ')}`)
      const shown = result?.error ? `${result.error.code}: ${result.error.message}` : output
      for (const line of `${shown}\n${child.stderr.toString()}`.trim().split('\n').slice(0, 14))
        this.lines.push(`  | ${line}`)
    }
    return result
  }
}

function problems(result: Result | null, want: Expectation): string[] {
  if (result === null) return ['no JSON result']
  const wrong: string[] = []
  if (result.ok !== want.ok) wrong.push(`ok ${result.ok}, wanted ${want.ok}`)
  if (want.code !== undefined && result.error?.code !== want.code)
    wrong.push(`error ${result.error?.code ?? 'none'}, wanted ${want.code}`)
  const text = JSON.stringify(result)
  for (const part of want.has ?? [])
    if (!text.includes(part)) wrong.push(`no ${JSON.stringify(part)}`)
  const more = result.ok && want.data ? want.data(result.data) : null
  if (more !== null) wrong.push(more)
  return wrong
}

function write(root: string, files: Readonly<Record<string, string>>, version = ''): void {
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text.replaceAll('{version}', version))
  }
}

/** The engine's major.minor, as project.godot's features name it. */
function engineVersion(): string {
  const godot = process.env['GODOT'] ?? 'godot'
  const found = Bun.spawnSync([godot, '--version'], { stdin: 'ignore' }).stdout.toString()
  return /^(\d+\.\d+)/u.exec(found)?.[1] ?? '4.0'
}

/** Writes and commits the fixture project, with GUT and its tests when given GUT's folder. */
function build(root: string, gut: string | null): void {
  Bun.spawnSync(['git', 'init', '--quiet', root])
  git(root, ['config', 'user.name', 'godot-dev selftest'])
  git(root, ['config', 'user.email', 'selftest@example.test'])
  write(root, projectFiles, engineVersion())
  if (gut !== null) {
    cpSync(gut, join(root, 'addons/gut'), { recursive: true })
    write(root, gutTests)
  }
  git(root, ['add', '.'])
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Fixture'])
}

/** Shots each with a size and a luminance spread showing it is no blank image. */
function drawnShots(count: number) {
  return (data: unknown): string | null => {
    const shots = (data as { shots?: string[] }).shots ?? []
    if (shots.length !== count) return `${shots.length} shots, wanted ${count}`
    const blank = shots.filter((shot) => {
      const spread = /std ([\d.]+)/u.exec(shot)?.[1]
      return spread === undefined || Number(spread) < 1
    })
    return blank.length > 0 ? `blank: ${blank.join(' | ')}` : null
  }
}

const hasGpu = () =>
  ['/run/opengl-driver/share/vulkan/icd.d', '/usr/share/vulkan/icd.d', '/etc/vulkan/icd.d'].some(
    (dir) => existsSync(dir) && readdirSync(dir).some((file) => /nvidia.*json$/u.test(file)),
  ) || (process.env['GODOT_DEV_VULKAN_GPU'] ?? '') !== ''

function engineChecks(tally: Tally): void {
  tally.expect('import builds the import cache', ['import'], { ok: true })
  // The import gives each script its .uid, which a project commits.
  git(tally.root, ['add', '.'])
  git(tally.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Import'])
  tally.expect('doctor reports', ['doctor'], { ok: true })
  tally.expect(
    'engine run fails a script error despite exit 0',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/boom.gd'],
    { ok: false, code: 'ENGINE_ERROR', has: ['boom'] },
  )
  tally.expect(
    'engine run fails a nonzero exit',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/exit3.gd'],
    { ok: false, code: 'PROCESS_FAILED' },
  )
  tally.expect(
    'engine run stops a hung run at its timeout',
    ['engine', 'run', '--timeout', '8', '--', '--headless', '-s', 'res://tools/hang.gd'],
    { ok: false, code: 'PROCESS_TIMEOUT' },
  )
  tally.expect(
    'engine run loads a -s script once the autoloads are up',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/reach.gd'],
    { ok: true, has: ['value=7'] },
  )
}

function checkChecks(tally: Tally): void {
  write(tally.root, negatives)
  tally.expect(
    'check types fails a script that does not compile',
    ['check', 'types', 'negative/broken.gd'],
    {
      ok: false,
      has: ['undefined_name'],
    },
  )
  tally.expect(
    'check types fails a warning, as the gate does',
    ['check', 'types', 'negative/warned.gd'],
    {
      ok: false,
      has: ['unused'],
    },
  )
  rmSync(join(tally.root, 'negative'), { recursive: true, force: true })
  tally.expect(
    'check types passes clean scripts',
    ['check', 'types', 'uses_bus.gd', 'spinner.gd'],
    {
      ok: true,
    },
  )
}

function gutChecks(tally: Tally, gut: boolean): void {
  if (!gut) {
    tally.record(
      'SKIP',
      'test (GUT)',
      'pass --gut DIR or set GODOT_DEV_GUT to an addons/gut folder',
    )
    return
  }
  tally.expect('test passes a passing GUT test', ['test', 'pass'], { ok: true })
  tally.expect('test fails a failing GUT test', ['test', 'fail'], {
    ok: false,
    has: ['one is not two'],
  })
}

function sceneChecks(tally: Tally): void {
  tally.expect(
    'scene inspect reads the tree and connections',
    ['scene', 'inspect', 'world.tscn', '--props'],
    {
      ok: true,
      has: [
        '%Spinner (MeshInstance3D) res://spinner.gd [movers]',
        '<- res://prop.tscn',
        'Timer.timeout -> Spinner._on_tick',
        'mesh = ',
      ],
    },
  )
  tally.expect(
    'scene shot draws non-blank PNGs in software, with a sheet',
    [
      'scene',
      'shot',
      'world.tscn',
      '--camera',
      'Camera',
      '--at',
      '0,4,8',
      '--look',
      '0,0,0',
      '--resolution',
      '640x360',
      '--sheet',
    ],
    { ok: true, has: ['sheet.png', 'llvmpipe'], data: drawnShots(2) },
  )
  tally.expect(
    'scene shot draws a 2D scene',
    ['scene', 'shot', 'flat.tscn', '--camera', 'Camera', '--resolution', '400x300'],
    {
      ok: true,
      data: drawnShots(1),
    },
  )
  tally.expect(
    'scene shot runs a setup script first',
    ['scene', 'shot', 'world.tscn', '--setup', 'tools/raise.gd', '--resolution', '320x180'],
    {
      ok: true,
      data: drawnShots(1),
    },
  )
  tally.expect(
    'scene shot fails a camera the scene lacks',
    ['scene', 'shot', 'world.tscn', '--camera', 'Nowhere'],
    {
      ok: false,
      code: 'SCENE_SHOT_FAILED',
      has: ['no Camera3D or Camera2D at Nowhere'],
    },
  )
  if (hasGpu())
    tally.expect(
      'scene shot draws on the GPU',
      ['scene', 'shot', 'world.tscn', '--render', 'gpu', '--resolution', '640x360'],
      {
        ok: true,
        data: (data) =>
          String((data as { renderer?: string }).renderer).includes('llvmpipe')
            ? 'drew on llvmpipe, not the GPU'
            : drawnShots(1)(data),
      },
    )
  else
    tally.record(
      'SKIP',
      'scene shot on the GPU',
      'no NVIDIA Vulkan driver (set GODOT_DEV_VULKAN_GPU)',
    )
  tally.expect(
    'scene movie writes an mp4 and a frame strip',
    [
      'scene',
      'movie',
      'world.tscn',
      '--seconds',
      '2',
      '--fps',
      '20',
      '--strip',
      '0.5:1',
      '--resolution',
      '320x180',
    ],
    { ok: true, has: ['movie.mp4', 'strip.png', 'frames 10-19, 8 per row, 2 rows'] },
  )
  tally.expect(
    "scene trace catches the box's one-frame jump",
    [
      'scene',
      'trace',
      'world.tscn',
      '--channel',
      'Spinner:position,rotation',
      '--frames',
      '90',
      '--fixed-fps',
      '60',
    ],
    { ok: true, has: ['Spinner.position.x', 'Spinner.rotation.y'], data: oneJump },
  )
}

/** The trace's spikes: exactly one, position.x's, at the box's jump. */
function oneJump(data: unknown): string | null {
  const { spikes, shown } = data as { spikes: number; shown: string[] }
  const jump = shown.find((line) => line.includes('Spinner.position.x'))
  if (jump === undefined || !/^frame 4[45] /u.test(jump))
    return `no jump at frame 44 or 45: ${shown.join(' | ')}`
  return spikes === 1 ? null : `${spikes} spikes, wanted 1: ${shown.join(' | ')}`
}

/** No command changed a tracked file or left an untracked one outside the ignored .godot and .tmp. */
function leftNothing(tally: Tally): void {
  const changed = git(tally.root, ['status', '--porcelain', '--untracked-files=all'])
    .split('\n')
    .filter((line) => line !== '')
  tally.record(
    changed.length > 0 ? 'FAIL' : 'PASS',
    'no command leaves files outside .godot/ and .tmp/',
    changed.slice(0, 6).join(', '),
  )
}

function gutSource(given: string | undefined): string | null {
  const source = given ?? process.env['GODOT_DEV_GUT']
  if (source === undefined || source === '') return null
  const path = resolve(source)
  if (!existsSync(join(path, 'gut_cmdln.gd')))
    throw new Error(`${path} has no gut_cmdln.gd: pass an addons/gut folder`)
  return path
}

export const selftestUsage = `godot-dev selftest [--keep DIR] [--gut DIR]

Builds a small Godot project in a temporary folder and runs godot-dev's own commands on it against
the Godot on PATH (or $GODOT), one Godot at a time: import and doctor run; engine run fails a script
error despite exit 0, a nonzero exit and a hung run, and loads a -s script after the autoloads;
check types fails a broken and a warning-only script and passes clean ones; scene inspect reads the
tree; scene shot draws non-blank PNGs (software, 2D, a setup script, the GPU when there is one);
scene movie writes an mp4 and a strip; scene trace catches the fixture's one-frame jump; and no
command leaves files outside .godot/ and .tmp/. The test checks need GUT, copied from --gut or
$GODOT_DEV_GUT (an addons/gut folder); without it they SKIP. Prints the verdict first, then each
check; exits 1 on any FAIL. --keep builds the fixture in DIR (new or empty) and keeps it.`

/** Runs every check and prints the verdict, then each check; returns the exit status. */
export function selftest(args: readonly string[], json: boolean): number {
  if (args.includes('--help')) {
    console.log(selftestUsage)
    return 0
  }
  const option = (name: string) => {
    const index = args.indexOf(name)
    return index < 0 ? undefined : args[index + 1]
  }
  const keep = option('--keep')
  const gut = gutSource(option('--gut'))
  const root =
    keep === undefined ? mkdtempSync(join(tmpdir(), 'godot-dev-selftest-')) : resolve(keep)
  if (keep !== undefined) {
    if (existsSync(root) && readdirSync(root).length > 0)
      throw new Error(`--keep ${root} is not empty`)
    mkdirSync(root, { recursive: true })
  }
  const tally = new Tally(root)
  try {
    build(root, gut)
    engineChecks(tally)
    checkChecks(tally)
    gutChecks(tally, gut !== null)
    sceneChecks(tally)
    leftNothing(tally)
  } finally {
    if (keep === undefined) rmSync(root, { recursive: true, force: true })
  }
  const { PASS: passed, FAIL: failed, SKIP: skipped } = tally.counts
  if (json)
    console.log(
      JSON.stringify({
        version: 1,
        ok: failed === 0,
        passed,
        failed,
        skipped,
        checks: tally.lines,
      }),
    )
  else {
    console.log(
      `${failed > 0 ? 'FAIL' : 'PASS'} selftest: ${passed} passed, ${failed} failed, ${skipped} skipped`,
    )
    console.log(
      `fixture: ${root}${keep === undefined ? ' (removed)' : ''} (Godot ${engineVersion()}${gut === null ? '' : ', GUT'})`,
    )
    console.log(tally.lines.join('\n'))
  }
  return failed > 0 ? 1 : 0
}
