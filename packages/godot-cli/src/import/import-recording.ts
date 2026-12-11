import { constants, cpSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { freshImport, snapshotImports, type ImportSnapshot } from './import-output.ts'
import {
  commitPostImportScripts,
  pendingReport,
  type PendingReport,
  type ScriptChange,
  type ScriptRecordPlan,
} from './post-import-scripts.ts'
import { cacheOriginPath, fileIndexPath } from './state.ts'

/** The import files of the planned scripts' sources before the private import. */
export type RecordingSnapshot = {
  /** The source artifacts the import must rewrite. */
  readonly before: ImportSnapshot
}

/**
 * Captures the import files that prove, after the import, that each source was reimported.
 * @param project - The project.
 * @param scripts - The scripts.
 * @returns The recording snapshot.
 */
export function snapshotRecording(
  project: string,
  scripts: readonly ScriptChange[],
): RecordingSnapshot {
  return {
    before: snapshotImports(
      project,
      scripts.flatMap(({ sources }) => sources),
    ),
  }
}

const invalidAfterImport =
  'Godot did not write fresh valid output for every source. Check the import log and make the post-import script return the scene, then run godot-cli import again.'

/**
 * Copies a passed private import's cache back into the checkout, then records each planned
 * post-import script whose sources it wrote fresh valid output (commitPostImportScripts,
 * freshImport), so the next import reimports only what changes after the plan, and what this one
 * failed.
 *
 * @param ws - The checkout imported.
 * @param project - The private project the import ran in.
 * @param plan - The planned hashes and the pre-import snapshot.
 * @param filter - Which of the cache's files to copy back.
 * @returns The scripts left pending, a source of each without fresh output, with the fix.
 */
export function bringBackImport(
  ws: Workspace,
  project: string,
  plan: ScriptRecordPlan & RecordingSnapshot,
  filter: (source: string) => boolean,
): PendingReport {
  const fresh = new Set(
    plan.recording.flatMap(({ sources }) =>
      sources.filter((source) => freshImport(project, source, plan.before)),
    ),
  )
  // The file index goes last: a copy cut short leaves the old index, whose records a reimport's
  // fresh outputs never contradict, rather than records of outputs the cache lacks.
  const index = join(project, fileIndexPath)
  // The cache's origin record is the private copy's alone: a checkout's own cache needs none.
  const origin = join(project, cacheOriginPath)
  const copy = (only: (source: string) => boolean) => {
    cpSync(join(project, '.godot'), join(ws.root, '.godot'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      preserveTimestamps: true,
      filter: (source) => source !== origin && only(source) && filter(source),
    })
  }
  copy((source) => source !== index)
  copy((source) => source === index || index.startsWith(`${source}/`))
  const pending = commitPostImportScripts(ws, plan, (source) => fresh.has(source))
  return pendingReport(pending, invalidAfterImport)
}
