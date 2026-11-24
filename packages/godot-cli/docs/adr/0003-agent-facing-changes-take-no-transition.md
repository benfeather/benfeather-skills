# Agent-facing behaviour changes without a transition period

godot-dev's callers are agents that read `--help` and the `godot` skill at the start of each session, so no caller carries a habit from an earlier version. A change to what an operation accepts or does therefore lands at once, with no alias, deprecation notice or compatibility flag, and updates the skill and any project extension in the same change. An operation's old name is the one exception already in place (`aliases`), kept because old names live on in project docs and briefs.
