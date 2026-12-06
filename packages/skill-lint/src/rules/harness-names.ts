import { findTerms } from '../find-terms.ts'
import type { Rule } from '../rule.ts'

/**
 * Harness built-in tools and agent-definition paths. Distinctive identifiers match alone; tool
 * names that are also English words match only as "<Name> tool".
 */
const PATTERNS = [
  /\b(?:AskUserQuestion|TodoWrite|TodoRead|ExitPlanMode|EnterPlanMode|WebFetch|WebSearch|NotebookEdit|NotebookRead|BashOutput|KillShell|SlashCommand|ToolSearch|TaskStop|TaskOutput|MultiEdit)\b/gu,
  /\b(?:run_in_background|subagent_type|request_user_input|spawn_agent|send_input|wait_agent|close_agent|update_plan|apply_patch)\b/gu,
  /\b(?:Agent|Task|Skill|Bash|Read|Edit|Write|Grep|Glob|Monitor) tool\b/gu,
  /\.(?:claude|codex|opencode)\/(?:agents?|commands)\b/gu,
]

/**
 * Skills stay harness-neutral: they name T3 tools and shell commands, never a harness's built-ins.
 *
 * @param skill - The skill to check.
 * @returns A finding per built-in name or agent-definition path, with its line.
 */
export const harnessNames: Rule = (skill) => findTerms(skill, 'harness-names', PATTERNS)
