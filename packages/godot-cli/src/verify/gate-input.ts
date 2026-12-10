/** The verify options that pick and shape the gate's steps. */
export type GateInput = Readonly<{
  files: readonly string[]
  changed: boolean
  since?: string | undefined
  noGodot: boolean
  staged: boolean
  scenarios: readonly string[]
  fresh: boolean
}>
