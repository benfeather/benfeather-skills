/**
 * Why a run stopped when `role`, drawn in software, stalled before its first step.
 * @param role - The role.
 * @returns Why a run stopped when `role`, drawn in software, stalled before its first step.
 */
export function stallMessage(role: string): string {
  return `${role} stalled drawing in software before its first step, so the run was stopped rather than left to time out. Software rendering suits small scenes only: play a large level with --render gpu (with --wait <s> long enough for the GPU queue).`
}
