// scene placement-audit on the real engine: a yard of props known to float, clip, stand, touch,
// hang or lie buried, under both physics engines, and a scattered yard built from a seed.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { reportSchema, type Report } from '../../src/placement/report.ts'
import { loadOperations } from '../../src/registry.ts'
import {
  drawnRender,
  packageRoot,
  useFixtures,
  withDrawing,
  withGodot,
} from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()
const fixture = (name: string) =>
  readFileSync(join(packageRoot, 'tests', 'placement', 'fixtures', name), 'utf8')

const sceneOf = (script: string) =>
  `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://${script}" id="1"]\n\n[node name="Yard" type="Node3D"]\nscript = ExtResource("1")\n`

const project = (audit: Readonly<Record<string, unknown>>, engine = 'Jolt Physics') =>
  fixtures({
    'project.godot': `config_version=5\n\n[physics]\n\n3d/physics_engine="${engine}"\n`,
    'crate.tres': '[gd_resource type="BoxMesh" format=3]\n\n[resource]\n',
    'yard.gd': fixture('yard.gd'),
    'yard.tscn': sceneOf('yard.gd'),
    'scatter.gd': fixture('scatter.gd'),
    'empty.tscn': '[gd_scene format=3]\n\n[node name="Yard" type="Node3D"]\n',
    'audit.json': JSON.stringify(audit),
  })

const auditData = z.object({ report: z.string(), findings: z.array(z.string()) })

/**
 * Audits a project's audit.json.
 * @param root - The project.
 * @param given - The command's other input.
 * @returns The report's text, and the report.
 */
async function audited(
  root: string,
  given: Readonly<Record<string, unknown>> = {},
): Promise<{ text: string; report: Report }> {
  const result = await execute('scene placement-audit', { audit: 'audit.json', ...given }, root)
  expect(result.error).toBeNull()
  const text = readFileSync(auditData.parse(result.data).report, 'utf8')
  return { text, report: reportSchema.parse(JSON.parse(text)) }
}

const paths = (report: Report, kind: string) =>
  report.findings
    .filter((each) => each.kind === kind)
    .map((each) => each.path)
    .toSorted()

withGodot.each(['GodotPhysics3D', 'Jolt Physics'])(
  'the audit finds exactly the props that float and clip, under %s',
  async (engine) => {
    const f = project({ scene: 'yard.tscn' }, engine)
    const { report } = await audited(f.ws.root)
    expect(paths(report, 'floating')).toEqual([
      'Copies:copy 1',
      'FloatsBeside',
      'FloatsBesideOther',
      'FloatsHigh',
      'FloatsOverGhost',
      'FloatsOverWater',
      'FloatsUnderSheet',
      'FloatsWithOwnBody',
      'Merged:island 2',
      'Pile/FloatsInPile',
      'Slab/FloatsBySlab',
    ])
    const clips = report.findings.filter((each) => each.kind === 'clipping')
    expect(clips.map((each) => [each.path, each.other])).toEqual(
      ['ClipsHung', 'ClipsInRow', 'ClipsMirrored', 'ClipsAcross', 'Level/ClipsInLevel'].map(
        (path) => [path, `${path}Other`],
      ),
    )
    expect(clips.find((each) => each.path === 'ClipsInRow')?.depth).toBeCloseTo(0.2, 2)
    expect(report.findings.find((each) => each.path === 'FloatsHigh')).toMatchObject({
      gap: 0.5,
      other: 'Floor',
      mount: 'none',
    })
  },
  120_000,
)

withGodot(
  'two audits of one seed write the same bytes, and another seed builds another scene',
  async () => {
    const f = project({ scene: 'empty.tscn', setup: 'scatter.gd', goto: 'tp {x} {y} {z}' })
    const runs = []
    for (const seed of [7, 7, 8])
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: runs of a checkout take turns
      runs.push(await audited(f.ws.root, { seed, out: `.tmp/${runs.length}` }))
    const [first, second, other] = runs
    expect(second?.text).toBe(first?.text)
    expect(first?.report.counts.floating).toBeGreaterThan(0)
    expect(first?.report.counts.clipping).toBeGreaterThan(0)
    expect(other?.report.findings).not.toEqual(first?.report.findings)
    const compared = await execute(
      'scene placement-audit compare',
      { before: '.tmp/0/report.json', after: '.tmp/1/report.json' },
      f.ws.root,
    )
    expect(compared.data).toMatchObject({ new: [], fixed: [] })
  },
  120_000,
)

const refused = {
  'a misspelt mark': [
    'Crate.add_to_group(&"placement:hugn")',
    'Crate has the placement marks hugn',
  ],
  'a scene that draws nothing': ['Crate.free()', 'draws no mesh'],
  'copies set one at a time, headless': [
    [
      'var copies := MultiMeshInstance3D.new()',
      'copies.multimesh = MultiMesh.new()',
      'copies.multimesh.transform_format = MultiMesh.TRANSFORM_3D',
      'copies.multimesh.mesh = BoxMesh.new()',
      'copies.multimesh.instance_count = 1',
      'copies.multimesh.set_instance_transform(0, Transform3D(Basis.IDENTITY, Vector3(9, 9, 9)))',
      'copies.name = "Copies"',
      'add_child(copies)',
    ].join('\n\t'),
    'run the audit with --render gpu',
  ],
} as const
const oneCrate = (script: string) => ({
  'crate.gd': `extends Node3D\n@onready var Crate: Node = $Crate\nfunc _ready() -> void:\n\t${script}\n`,
  'crate.tscn': `${sceneOf('crate.gd')}\n[node name="Crate" type="CSGBox3D" parent="."]\n`,
  'project.godot': 'config_version=5\n',
  'audit.json': '{ "scene": "crate.tscn" }',
})

withGodot.each(Object.entries(refused))(
  'the audit refuses %s, saying why',
  async (_name, [script, why]) => {
    const f = fixtures(oneCrate(script))
    const result = await execute('scene placement-audit', { audit: 'audit.json' }, f.ws.root)
    expect(result.error).toMatchObject({ code: 'SCENE_PLACEMENT_AUDIT_FAILED' })
    expect(result.error?.message).toContain(why)
  },
  120_000,
)

withDrawing(
  'a drawn audit sees copies set one at a time',
  async () => {
    const f = fixtures(oneCrate(refused['copies set one at a time, headless'][0]))
    const { report } = await audited(f.ws.root, { render: drawnRender })
    expect(paths(report, 'floating')).toEqual(['Copies:copy 0'])
  },
  180_000,
)
