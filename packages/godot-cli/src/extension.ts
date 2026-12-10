// What a project extension imports from 'godot-cli': its operations' and gate steps' definitions, the checkout's
// paths and the process runner (engine-runtime's). godot-cli links node_modules/godot-cli in the project to itself.
export { z, type Context } from './core/operations.ts'
export { defineProjectOperation as define } from './core/project-operation.ts'
export { localPath, readablePath } from './core/context.ts'
// An extension's file outputs resolve, and take --overwrite, as the toolkit's own do.
export { outputPath, overwriteField, type OutputRequest } from './output/output-path.ts'
export { defineVerifyStep, type VerifyStep } from './verify/verify-steps.ts'
export {
  atomicJson,
  requireSuccess,
  run,
  ToolError,
  type ProcessResult,
  type Workspace,
} from '@benfeather-skills/engine-runtime'
export { changeSet, type ChangeSet, type ChangeSource } from './change/change-set.ts'
export type { PathChange } from './change/path-change.ts'
// What a change reaches, and selection by it: an extension's own Targets select as test does.
export type { ChangeFlags } from './change/flags.ts'
export { reachOf, type Reach } from './change/reach.ts'
export { selectByChange, type Scope, type Selection, type Targets } from './change/select.ts'
export { targets } from './change/targets.ts'
export { contactSheet } from './engine/visuals.ts'
// A run's verdict from its cases: the supported way for an extension's sweep to report them.
export {
  requireVerdict,
  verdictData,
  verdictOf,
  type Case,
  type Failure,
  type Run,
  type Verdict,
  type VerdictData,
} from './verdict/verdict.ts'
