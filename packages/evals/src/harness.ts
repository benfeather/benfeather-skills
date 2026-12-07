/** A model tier, as skills name them; each harness maps it to a model. */
export type Tier = 'fast' | 'standard' | 'deep'

/** Reasoning effort, in the levels every supported harness accepts. */
export type Effort = 'low' | 'medium' | 'high'

/** Every tier, in order. */
export const TIERS: readonly Tier[] = ['fast', 'standard', 'deep']

/** Every effort, in order. */
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high']

/**
 * Where a harness keeps its user-level state, as paths relative to the sandbox's HOME.
 * Its config directory is also named by `configVar`, so a parent's value can't leak in.
 */
export interface HomeLayout {
  /** The variable naming the config directory, such as `CLAUDE_CONFIG_DIR`. */
  readonly configVar: string
  readonly configDir: string
  /** Where the condition's skills go. */
  readonly skillsDir: string
  /** Where the condition's instructions go. */
  readonly instructionsFile: string
  /** Fixed files the harness needs, such as a config that turns off bundled skills. */
  readonly files: Readonly<Record<string, string>>
}

/** A headless agent CLI, as the runner drives it. One adapter per harness. */
export interface Harness {
  readonly name: string
  readonly models: Readonly<Record<Tier, string>>
  readonly home: HomeLayout
  /** Variables that authenticate the CLI, any one of which is enough; passed through from the parent. */
  readonly credentialVars: readonly string[]
}
