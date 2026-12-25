import type { ExecResult } from './exec.ts'
import type { Transcript } from './transcript.ts'

/** A model tier, as skills name them; each harness maps it to a model. */
export type Tier = 'fast' | 'standard' | 'deep'

/** Reasoning effort, in the levels every supported harness accepts. */
export type Effort = 'low' | 'medium' | 'high'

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

/**
 * How a prompt invokes a skill by name, which loads it with no tool call, so no tool call names
 * its path.
 */
export interface SkillMention {
  /** The character before the skill's name, such as `/`. */
  readonly sigil: string
  /** Whether a mention anywhere in the prompt loads the skill, rather than only one starting it. */
  readonly anywhere: boolean
}

/** One headless invocation: what to ask and on which model. */
export interface AgentRequest {
  readonly prompt: string
  readonly model: string
  readonly effort: Effort
}

/** Runs a command in a scratch HOME holding only the harness's fixed files, with no credential. */
export type Probe = (command: readonly string[]) => Promise<ExecResult>

/**
 * A command that prints the skills a CLI loads without a model call, and how to read them. It
 * runs where the agent will run, with the agent's environment less its credential variables.
 */
export interface SkillsListing {
  readonly command: readonly string[]
  /**
   * Reads the skills from the command's result.
   *
   * @throws EvalsError `command-failed` when the result names none, such as when the command failed.
   */
  parse(result: ExecResult): readonly string[]
}

/** How a CLI is told to stop after a number of turns, and how its transcript says it did. */
export interface TurnLimit {
  /** The option that takes the number, such as `--max-turns`. */
  readonly flag: string
  /**
   * Tells whether the limit ended the run, rather than the agent finishing or failing.
   *
   * @param text - The command's stdout.
   */
  reached(text: string): boolean
}

/** A headless agent CLI, as the runner drives it. One adapter per harness. */
export interface Harness {
  readonly name: string
  readonly models: Readonly<Record<Tier, string>>
  readonly home: HomeLayout
  readonly skillMention: SkillMention
  /**
   * Folders, relative to the agent's folder or any folder above it in the repo, that the CLI
   * loads skills from, as `scripts/probe-project-skills.sh` finds them.
   */
  readonly projectSkillDirs: readonly string[]
  /** Variables that authenticate the CLI, any one of which is enough; passed through from the parent. */
  readonly credentialVars: readonly string[]
  /**
   * A login file in the parent's config directory, linked into the sandbox's when no credential
   * variable is set, so a token refresh writes back to the parent's login.
   */
  readonly loginFile?: string
  /** A variable naming a script the CLI sources before each shell command, such as `CLAUDE_ENV_FILE`. */
  readonly envFileVar?: string
  /** Variables each of the CLI's processes is given, such as the name its sessions are recorded under. */
  readonly env?: Readonly<Record<string, string>>
  /**
   * Asks the installed CLI what it switches on by default that the fixed files leave on, and
   * returns the fixed files with it switched off. Absent when the fixed files are enough.
   *
   * @param probe - Runs a command in a scratch HOME.
   * @param skills - The condition's skills, which must stay on.
   * @throws EvalsError `bad-condition` when switching the defaults off would switch one of them off.
   */
  settle?(probe: Probe, skills: readonly string[]): Promise<Readonly<Record<string, string>>>
  /** Lists the skills the CLI will load before the agent starts, so a run that would see the wrong ones costs nothing. */
  readonly skillsListing?: SkillsListing
  /**
   * The command line that runs the request headlessly in the current folder, printing a JSON Lines
   * transcript. It leaves the prompt out and reads it from standard input, since Linux refuses an
   * argument over 128 KB.
   */
  command(request: AgentRequest): readonly [program: string, ...args: string[]]
  /** Absent when the CLI can't be told to stop after a number of turns. */
  readonly turnLimit?: TurnLimit
  /**
   * Reads the transcript the command printed.
   *
   * @param text - The command's stdout.
   * @param skillsRoot - Where the condition's skills sit, for tools that name a skill rather than a path.
   */
  parseTranscript(text: string, skillsRoot: string): Transcript
}
