/** The variables the harness exports, by role. */
export const EVALS_VARS = {
  /** The run's clone: to the agent's shell during a run, and to checks during grading. */
  worktree: 'EVALS_WORKTREE',
  /** The fixture folder, to checks only, so the agent can't find the checks and rubric. */
  fixture: 'EVALS_FIXTURE',
  /** The folder of the run being checked, to checks only: it is written once the agent is done. */
  run: 'EVALS_RUN',
} as const
