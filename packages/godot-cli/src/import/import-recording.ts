import { constants, cpSync } from 'node:fs'
import { join } from 'node:path'

import type { Context } from '../core/operations.ts'
import { freshImport, snapshotImports, type ImportSnapshot } from './import-output.ts'
import {
  commitPostImportScripts,
  pendingReport,
  type PendingReport,
  type ScriptChange,
  type ScriptRecordPlan,
} from './post-import-scripts.ts'
import { resolvePostImport } from './resolve-post-import.ts'
import { sourceSnapshot } from './source-snapshot.ts'

/** The output and input identities before the private import. */
export type RecordingSnapshot = {
  /** The source artifacts the import must rewrite. */
  readonly before: ImportSnapshot
  /** The inputs the import must use without concurrent edits. */
  readonly sourceInputs: ReadonlyMap<string, string>
}

/** Captures the files used to verify a hook record after import. */
export function snapshotRecording(
  project: string,
  scripts: readonly ScriptChange[],
): RecordingSnapshot {
  return {
    before: snapshotImports(
      project,
      scripts.flatMap(({ sources }) => sources),
    ),
    sourceInputs: scripts.length === 0 ? new Map() : sourceSnapshot(project),
  }
}

const invalidAfterImport =
  'Their inputs changed during import or Godot did not write fresh valid output for every source. Check the import log and make the post-import script return the scene, then run godot-dev import again.'

/**
 * Copies a passed private import's cache back into the checkout, then records each planned
 * post-import script whose sources it wrote fresh valid output (commitPostImportScripts,
 * freshImport), so the next import reimports only what changes after the plan, and what this one
 * failed.
 *
 * @param ctx - The operation context for the checkout imported.
 * @param project - The private project the import ran in.
 * @param plan - The hook records and pre-import snapshots.
 * @param filter - Which of the cache's files to copy back.
 * @returns The scripts left pending, a source of each without fresh output, with the fix.
 */
export async function bringBackImport(
  ctx: Context,
  project: string,
  plan: ScriptRecordPlan & RecordingSnapshot,
  filter: (source: string) => boolean,
): Promise<PendingReport> {
  const { ws } = ctx
  const fresh = new Set(
    plan.recording.flatMap(({ sources }) =>
      sources.filter((source) => freshImport(project, source, plan.before)),
    ),
  )
  const resolved =
    plan.recording.length === 0
      ? new Map<string, readonly string[]>()
      : await resolvePostImport(ctx, project, plan.recording, sourceSnapshot(project))
  cpSync(join(project, '.godot'), join(ws.root, '.godot'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    preserveTimestamps: true,
    filter,
  })
  const pending = commitPostImportScripts(ws, plan, {
    project,
    before: plan.sourceInputs,
    resolved,
    fresh: (source) => fresh.has(source),
  })
  return pendingReport(pending, invalidAfterImport)
}
