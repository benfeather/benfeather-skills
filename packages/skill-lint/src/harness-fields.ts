/**
 * Frontmatter fields a harness reads beyond the agentskills.io spec, each with the harness that
 * reads it. skill-lint strips these before `skills-ref validate`; any other unknown field still
 * fails.
 */
export const HARNESS_FIELDS = {
  'disable-model-invocation': 'Claude Code: only the user invokes the skill, as a slash command.',
  'argument-hint': 'Claude Code: the argument placeholder its slash-command menu shows.',
  icon: 'Cursor: the icon its skill picker shows.',
  color: 'Cursor: the colour of that icon.',
} as const satisfies Record<string, string>
