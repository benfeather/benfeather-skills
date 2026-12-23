---
name: coding-standards
description: Coding standards for TypeScript, JavaScript and GDScript, and where scripts and tools live. Load before writing, refactoring or reviewing any `.ts`, `.js` or `.gd` code, writing a script or tool, or creating a repo or changing its tooling.
---

# Coding standards

The baseline for small, maintainable, testable, waste-free code. A repo's `CODING_STANDARDS.md` and its gate's config win wherever they differ from it.

Load the rules for each language you touch, and apply every one:

- GDScript: [references/godot-rules.md](references/godot-rules.md)

## Scripts and tools

A **script** is one bash or Python file using only the standard library: glue, a wrapper, a one-off check. It passes shellcheck, or ruff and basedpyright, and lives in a `scripts/` folder beside the code that runs it, or in its skill's `scripts/` so it ships with the skill.

Anything bigger is a **tool**: several modules, third-party packages, subcommands, a server (MCP included), or state kept between runs. A tool is a package in benfeather-skills' Bun workspace (`packages/<name>`), held to that repo's strict TypeScript setup and published to npm under `@benfeather`. A project adds it as a devDependency (`bun add -d @benfeather/<name>`) and runs it with `bunx --no-install <bin>` or a `package.json` script: plain `bunx` fetches whatever npm package holds that name when the project's install is missing.

A script that outgrows these bounds becomes a tool, and its callers switch to the tool's command in the same change.

## Design

Design in the `codebase-design` skill's vocabulary (deep modules, small interfaces, seams, the deletion test), and on top of it:

- Build the **simplest complete** version: no option, abstraction or generality until a second caller needs it, and no compatibility shims for code you are replacing.
- One concern per file, readable whole. A file that mixes concerns is split, along a seam, in its own commit.
- A unit near one of the linter's size caps is a design signal: find the second concern and split it out, and leave the threshold alone.
- One name per concept, across code, docs and the repo's `GLOSSARY.md`, so a search finds every use.
- Logic is pure and I/O sits at the edge: a module accepts its collaborators (clock, store, network, engine nodes) rather than reaching for them, so a test can fake them.
- Each constant has one owner; everywhere else refers to it by name, so a retune is one edit.

## Performance

Code is **waste-free** everywhere, and tuned only on a **hot path**.

- **Waste-free**, checked from the diff:
  - work whose result holds across frames, calls or iterations runs once;
  - a hot path makes no allocation it could reuse or skip;
  - the complexity class fits the data: a map or set lookup, not a scan nested in a loop;
  - I/O is batched: one query, read, write or spawned process for the set, not one per item.
- **Hot paths** are the ones the project's `docs/agents/performance.md` names, each with a budget and a benchmark command (the `setup` skill creates the file). A task that asks for speed names one too: add its row.
- **A change on a hot path** reports its committed benchmark's number before and after, measured as the `verify` skill's `references/benchmark.md` says, and the gate fails a result past the budget.
- **Off the hot paths, clarity wins**: a fix that costs readability (a cache to invalidate, a pool, hand-inlined code) waits until a number makes the path hot.

## Comments

- Every exported or public symbol carries a short doc comment stating its intent.
- An inline comment states the one reason the code cannot say for itself.
- Both describe the code as it stands. History lives in git.

## Tests

Code the language's rules put in test scope is built test-first by the `tdd` skill: behaviour through the public interface, mocks only at system boundaries. Each test earns its place by passing two checks:

- **Red check**: name the bug a caller would notice that turns it red. No such bug, no test.
- **Edit check**: a harmless edit (a reworded string, a new list item, a retuned constant) leaves it green.

A test that fails the edit check is a **change-detector**: delete it. So assert:

- relations between values (`slower < faster`), not tuned numbers;
- that a list's items have the right shape, not which items or how many;
- the outcome a caller sees, not a mock's call log or a constant compared to its own literal.

Fakes are real in-memory implementations of the seam (an in-memory store, a stepped clock), shared from one place. Tests run offline and deterministic: the clock and randomness are injected, and time is stepped rather than waited on.

### Speed

An agent waits on every test run, so tests stay **tight**:

- A test the runner reports as slow has a slow dependency on its path (I/O, a real clock, a process, a full scene): fake it behind a seam rather than accept the time.
- While working, run only the narrowest check that covers the change (one test file, or the tests the changed files affect), and the gate once, at the end.
- A change that slows the suite fixes the slowness before it is done.

## Suppressions

A suppression (lint, type or warning) carries its reason, and is for where the code cannot satisfy the rule. Where the design could, change the design.

## Setup

When creating a repo or changing its tooling:

- One **gate** command runs every check in order (format, lint, typecheck, test, dead code), stops at the first failure, and exits non-zero. A pre-commit hook runs its fast part.
- The gate's test step runs only the tests affected by the change; the full suite runs in CI or before merge. Test runs use every core, and the runner reports a test over 100 ms as slow and fails one over its time budget.
- Mechanical rules, the size caps among them, live in tool config. `CODING_STANDARDS.md` holds only the judgement calls tools cannot check, and opens with: "Baseline: the `coding-standards` skill. These rules are this project's own, and win where they differ."
- A suppression that is unused, or lacks its rule or its reason, fails the gate. The reason follows `--`: `// oxlint-disable-next-line eslint/no-console -- the CLI's output`.
- Check output is short and structured, so an agent reads a failure without scrolling a log.
- Use the standard tool; build tooling only for what no standard tool does.

Then the language's setup file:

- GDScript: [references/godot-setup.md](references/godot-setup.md)

For TypeScript with oxlint and fallow, turn on:

- the size caps: `eslint/max-lines` 300 and `eslint/max-lines-per-function` 60 (both skipping blank lines and comments), `eslint/max-params` 4, `eslint/max-depth` 3, `import/max-dependencies` 10, and fallow's `health.maxCognitive` 12;
- oxlint's `reportUnusedDisableDirectives` and `unicorn/no-abusive-eslint-disable`;
- `typescript/ban-ts-comment`, allowing `@ts-expect-error` with a description and banning `@ts-ignore` and `@ts-nocheck`;
- `require-description` from `@eslint-community/eslint-plugin-eslint-comments`, loaded through `jsPlugins` as `{ "name": "eslint-comments", "specifier": "@eslint-community/eslint-plugin-eslint-comments" }`, with `oxlint-disable`, `oxlint-disable-line`, `oxlint-disable-next-line` and `oxlint-enable` in its `additionalDirectives`;
- fallow's `stale-suppressions` and `require-suppression-reason`.

## Done

The change is done when every rule here and in each loaded language file is checked against the diff, and the repo's gate is green.
