// The scene placement-audit command: builds a scene and finds the props that float and the pairs
// that clip, through gd/placement_audit.gd.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { define, jobOf, type Context } from '../core/operations.ts'
import { outputPath } from '../output/output-path.ts'
import { readCaptureFile } from '../scene/capture-file.ts'
import { outcomeOf, requireStage, runStage, scenePath } from '../scene/stage.ts'
import { auditFile } from './audit-file.ts'
import { auditSchema, type AuditInput } from './audit-input.ts'
import { auditOutcome, describeCounts, findingLines, reportOf } from './report.ts'

/** What scene placement-audit reports. */
interface AuditData {
  readonly result: string
  readonly report: string
  readonly areas: readonly string[]
  readonly findings: readonly string[]
}

/**
 * Audits the scene and writes report.json.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns The counts, the first findings and where the report is.
 */
async function audit(ctx: Context, input: AuditInput): Promise<AuditData> {
  const file = readCaptureFile(ctx, input.audit, auditFile)
  const out = outputPath(ctx, {
    asked: input.out,
    name: 'placement-audit',
    kind: 'folder',
    overwrite: input.overwrite,
  })
  const job = { mode: 'placement', seed: input.seed, tolerance: file.tolerance }
  const staged = await runStage(ctx, file, job, {
    runner: 'placement_audit.gd',
    render: input.render,
    timeout: input.timeout,
    allowErrors: input.allowErrors,
    // A fixed step gives every run of a seed the same frames, and its falling bodies the same fall.
    extra: ['--resolution', '320x180', '--fixed-fps', '60'],
  })
  requireStage(staged, 'SCENE_PLACEMENT_AUDIT_FAILED', 'scene placement-audit')
  const outcome = outcomeOf(staged, auditOutcome, 'placement_audit.gd')
  const report = reportOf(file, { scene: scenePath(ctx, file.scene), seed: input.seed }, outcome)
  mkdirSync(out, { recursive: true })
  const path = join(out, 'report.json')
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
  jobOf(ctx).artifact(path)
  return {
    result: `${describeCounts(report.counts)}, of ${report.pieces} pieces with seed ${report.seed}`,
    report: path,
    areas: Object.entries(report.areas).map(([name, count]) => `${name}: ${describeCounts(count)}`),
    findings: findingLines(report.findings),
  }
}

define({
  name: 'scene placement-audit',
  description:
    "Build a scene and find each prop that floats over what is under it, and each pair of props that clip into each other. The audit file (JSON) names the scene, an optional setup hook (scene views' mount, prepare and setup; it reads the seed from the GODOT_CLI_SEED environment variable, and Godot's global random functions start from it), optional areas to count findings by (each a name with a node, by its path, or a box of two corners), an optional goto line for the game's debug teleport ({x} {y} {z}), and an optional tolerance (gap 0.05, depth 0.03, touch 0.03, wide 12, in metres). A piece is an authored mesh, a MultiMesh copy, or an island of a mesh that code built; one wider than tolerance.wide holds others up and is not audited. A node group says how a piece is meant to sit, and the node's descendants inherit it: placement:hung, placement:contact, placement:structure, placement:ground, placement:water, placement:attached or placement:unseen; the godot skill's placement doc says what each does. Writes report.json, the same bytes for the same seed: the counts, and each finding's kind, path, mount, position (at), gap or depth, other piece and area. Findings are a result, not a failure. The audit sees the scene as the setup hook leaves it, so let falling bodies land there.",
  schema: auditSchema,
  positional: ['audit'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: audit,
})
