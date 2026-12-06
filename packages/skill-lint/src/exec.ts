/** Runs a command to completion, returning its exit code and its stdout and stderr together. */
export type Exec = (
  command: readonly string[],
) => Promise<{ readonly exitCode: number; readonly output: string }>
