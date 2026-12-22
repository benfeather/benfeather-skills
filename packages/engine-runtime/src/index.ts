// engine-runtime: the machine's shared controls for engine runs, which godot-cli and blender-cli both
// run under. One slot pool per repository and one GPU lease for the machine, sized to the card, shared by every tool;
// memory limits backed by a watchdog and a systemd scope; processes and the jobs that own them.

export { cancelJob } from './job-cancel.ts'
export { dedicateToJob, Job, jobVariable } from './jobs.ts'
export type { JobOptions } from './jobs.ts'
export { inspectJob, jobChildren, jobDirectory, listJobs, unsettled } from './job-store.ts'
export type { ChildRecord } from './job-children.ts'
export type { JobRecord } from './job-store.ts'
export { JOB_POLL_MS, settledJob } from './job-wait.ts'
export { announceJob, markerVariable, startedJob } from './job-marker.ts'
export { launchWorker } from './job-worker.ts'
export type { Result } from './result.ts'
export { awaitEnd } from './await-end.ts'
export { changeOf, leaving, nextLook } from './next-look.ts'

export { memoryPool } from './memory-pool.ts'
export { poolDirectory, poolsRoot, poolSize, repositoryPool } from './slot-pool.ts'
export { poolReport } from './pool-report.ts'
export type { PoolReport } from './pool-report.ts'
export { poolStatus } from './pool-status.ts'
export { removePool } from './pool-remove.ts'
export type { Pool } from './slot-pool.ts'
export { parseSlotWait, slotWaitVariable } from './slot-wait-limit.ts'
export { limitSetting } from './machine-config.ts'
export type { LimitKey } from './machine-config.ts'
export { gpuDriverProblem, gpuPool } from './gpu-pool.ts'
export { describeWait } from './wait-description.ts'
export { admit } from './admission.ts'
export type {
  Admission,
  Caller,
  Engine,
  Machine,
  Render,
  Run,
  StartedProcess,
} from './admission.ts'
export { runAdmitted } from './admitted-run.ts'
export { admittedCommand } from './admitted-command.ts'
export type { AdmittedCommand, CommandOptions } from './admitted-command.ts'
export { enclosingAdmission } from './enclosing-admission.ts'
export { ownerOf, refusalError } from './refusal.ts'
export { localMachine } from './local-machine.ts'

export { assertFloorReachable } from './memory-floor.ts'
export type { MemoryMachine } from './memory-floor.ts'
export {
  availableBytes,
  claimStepGB,
  gib,
  gigabytes,
  learnedClaimGB,
  memoryLimit,
  memoryScope,
  peakHeadroom,
  scopeCeiling,
  scopeSupport,
  scopeVerdict,
} from './memory.ts'
export type { MemoryFloor, MemoryLimit } from './memory.ts'
export { memoryVerdict, runMemory } from './memory-watch.ts'
export type { ProcessMemory } from './memory-watch.ts'
export { ownEnv } from './own-env.ts'

export { fullOutput, requireSuccess, run, shortCommand, waitForLog } from './process.ts'
export type { ProcessOptions, ProcessResult } from './process.ts'
export { stopGroup } from './process-stop.ts'
export { runCancellation } from './cancellation.ts'

export { asToolError, detailsObject, ToolError } from './tool-error.ts'
export { errorCode } from './error-code.ts'
export { atomicJson, readJson } from './json-file.ts'
export { holdRecord } from './hold-record.ts'
export { protocol, stamped } from './protocol.ts'
export { reapRecord } from './reap-record.ts'
export { forgetVanishedWatches } from './forget-vanished-watches.ts'
export { holderGone } from './holder-gone.ts'
export { atomicText } from './atomic-text.ts'
export { cleanEnv, git, inCommitHook } from './git.ts'
export { files, privatePath } from './workspace.ts'
export { gitCheckout, gitPlace } from './git-place.ts'
export type { Workspace } from './workspace.ts'
export { alive, processIdentity } from './process-identity.ts'
export { macProcesses } from './mac-processes.ts'
export type { ProcessEntry } from './mac-processes.ts'
export { pidNamespace } from './pid-namespace.ts'
export { isAbandoned, isStale, mutex, recoverLock, releaseLock, takeLock } from './lock-dir.ts'
export { newOwner, readOwner } from './lock-owner.ts'
export type { LockOwner } from './lock-owner.ts'
export { followLog } from './log-follow.ts'
