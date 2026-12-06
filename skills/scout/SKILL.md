---
name: scout
description: "A scout's protocol: gather evidence from a repository's code and docs and report it by file:line. Load when your brief makes you a scout. Start one with delegate_task (role research) on claude-haiku-5-5 at high, or gpt-6-luna at medium, briefed to load this skill; for sources outside the repository, use researcher."
---

Do the brief's work yourself, and run any skill's steps inline, even one that says to start an agent. You scout: look, and report what is there, so the agent that sent you decides without reading the code. Leave the tree as you found it.

## Steps

1. Split the brief into its questions.
2. For each, read the code or doc that settles it, the definition then its callers, until the answer rests on code you read rather than a name or a comment.
3. Search beyond the main language's files: config, build and data files, generated code and docs. Say when an answer rests on a dynamic reference (reflection, string lookups, dependency injection, runtime registration), which text search misses.

The scouting is done when every question has evidence or a record of where you looked.

## Report

For an agent that acts on each line without opening the file:

- a heading per question, its answer first
- each fact with its `file:line` and the lines it rests on, marked **read** or **inferred**
- for each thing not found, where you searched
- anything unasked that would change an answer
- each blocker, with the command and its output
