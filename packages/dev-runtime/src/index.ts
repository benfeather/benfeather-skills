// dev-runtime: the machine's shared controls for engine runs, which godot-dev and blender-dev both
// run under. One slot pool per repository and one GPU lease for the machine, sized to the card, shared by every tool;
// memory limits backed by a watchdog and a systemd scope; processes and the jobs that own them.

export { cancelJob } from './job-cancel.ts'
export type { CancelledJob, UnverifiedCancel } from './job-cancel.ts'
export { dedicateToJob, Job, jobSignal, jobVariable, runningJob } from './jobs.ts'
export type { JobOptions } from './jobs.ts'
export {
  inspectJob,
  JOB_POLL_MS,
  jobChildren,
  jobDirectory,
  listJobs,
  sealedHashes,
  settledJob,
  signalChildren,
  unsettled,
} from './job-store.ts'
export type { ChildRecord, JobRecord } from './job-store.ts'
export { announceJob, launchWorker, markerVariable, startedJob } from './job-worker.ts'
export type { Started, WorkerLaunch } from './job-worker.ts'
export { fileHash } from './file-hash.ts'
export type { Result } from './result.ts'

export {
  describeHolders,
  gpuHeldVariable,
  memoryBudgetVariable,
  memoryHeldVariable,
  memoryPool,
  heldVariable,
  poolDirectory,
  poolReport,
  poolsRoot,
  poolSize,
  poolStatus,
  repositoryPool,
} from './slot-pool.ts'
export type { Measure, Pool, PoolStatus, SizeSetting } from './slot-pool.ts'
export { before, readRecord, reap, sum } from './pool-record.ts'
export type { PoolRecord, SlotHolder } from './pool-record.ts'
export { inheritsGrant, sayNote, takeSlots, withSlots } from './slots.ts'
export { prunePools } from './pool-prune.ts'
export { inMemoryClaim } from './slot-holder.ts'
export type { SlotGrant, SlotOptions } from './slots.ts'
export { parseSlotWait, slotWaitVariable } from './slot-wait.ts'
export { heldSlotRefusal, withGpu } from './gpu-lease.ts'
export { withMemory, type MemoryGrant } from './memory-lease.ts'
export type { GpuOptions } from './gpu-lease.ts'
export { holdsGpu } from './gpu-use.ts'
export { gpuPool, gpuSize, gpuSlotsVariable, parseCardMemory, runVramBytes } from './gpu-pool.ts'
export type { GpuSize } from './gpu-pool.ts'
export { describeWait } from './wait-description.ts'
export { admit } from './admission.ts'
export type {
  Admission,
  Caller,
  CheckoutLease,
  Engine,
  GpuCard,
  Holder,
  Machine,
  MemoryClaim,
  Refusal,
  RefusalCode,
  Render,
  Run,
  StartedProcess,
} from './admission.ts'
export { runAdmitted } from './admitted-run.ts'
export { admittedCommand } from './admitted-command.ts'
export type { AdmittedCommand, CommandOptions } from './admitted-command.ts'
export { enclosingAdmission } from './enclosing-admission.ts'
export { ownerOf, refusalError } from './refusal.ts'
export type { Enclosing } from './enclosing-admission.ts'
export type { AdmittedOptions } from './admitted-run.ts'
export { localMachine } from './local-machine.ts'
export { probeCard } from './gpu-card.ts'

export {
  assertFloorReachable,
  assertMemoryRoom,
  awaitMemoryFloor,
  thisMachine,
} from './memory-floor.ts'
export type { FloorWaitOptions, MemoryMachine } from './memory-floor.ts'
export {
  availableBytes,
  gib,
  gigabytes,
  memoryLimit,
  memoryScope,
  scopeCeiling,
  scopeSupport,
  scopeVerdict,
} from './memory.ts'
export type { MemoryFloor, MemoryLimit } from './memory.ts'
export { memoryVerdict, runMemory, watchMemory } from './memory-watch.ts'
export type { MemoryWatch, ProcessMemory, ProcessPeak } from './memory-watch.ts'

export {
  concurrentMap,
  fullOutput,
  requireSuccess,
  run,
  shortCommand,
  waitForLog,
} from './process.ts'
export type { ProcessOptions, ProcessResult, RunUsage } from './process.ts'
export { controlProcess, stopGroup } from './process-stop.ts'
export { captureOutput, outputEnd } from './process-output.ts'
export { runCancellation } from './cancellation.ts'

export { asToolError, ToolError } from './tool-error.ts'
export { errorCode } from './error-code.ts'
export { atomicJson, readJson } from './json-file.ts'
export { holdRecord } from './hold-record.ts'
export { reapRecord } from './reap-record.ts'
export { forgetVanishedWatches } from './forget-vanished-watches.ts'
export { holderGone } from './holder-gone.ts'
export { atomicText } from './atomic-text.ts'
export { cleanEnv, git, inCommitHook } from './git.ts'
export { files } from './workspace.ts'
export { changeSet } from './change-set.ts'
export type { ChangeSet, ChangeSource, State } from './change-set.ts'
export { mark, readMark } from './mark.ts'
export type { Mark } from './mark.ts'
export type { EntryKind, PathChange } from './path-change.ts'
export type { Workspace } from './workspace.ts'
export { alive, processIdentity } from './process-identity.ts'
export { pidNamespace } from './pid-namespace.ts'
export {
  isAbandoned,
  isStale,
  mutex,
  newOwner,
  readOwner,
  recoverLock,
  releaseLock,
  takeLock,
} from './lock-dir.ts'
export type { LockOwner } from './lock-dir.ts'
export { followLog } from './log-follow.ts'
