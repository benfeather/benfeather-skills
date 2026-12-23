---
name: coding-standards
description: Coding standards for TypeScript, JavaScript and GDScript, and where scripts and tools live. Load before writing, refactoring or reviewing any `.ts`, `.js` or `.gd` code, writing a script or tool, or creating a repo or changing its tooling.
---

# Coding standards

The global baseline for small, maintainable, testable code. A repo's `CODING_STANDARDS.md` and its gate's config are the project's own rules, and they win wherever they differ from this one.

Load the rules for each language you touch, and apply every one:

- GDScript: [references/godot-rules.md](references/godot-rules.md)
- TypeScript and JavaScript: [references/ts-rules.md](references/ts-rules.md)

Creating a repo, or changing its lint, format, typecheck, test or coverage setup: follow [Setup](#setup), then the language's setup file ([references/godot-setup.md](references/godot-setup.md) for GDScript).

## Scripts and tools

A **script** is one bash or Python file using only the standard library: glue, a wrapper, a one-off check. It passes shellcheck, or ruff and basedpyright, and lives in a `scripts/` folder beside the code that runs it. A skill's script lives in that skill's `scripts/`, so it ships with the skill.

Anything bigger is a **tool**: several modules, third-party packages, subcommands, a server (MCP included), or state kept between runs. A tool is a package in benfeather-skills' Bun workspace (`packages/<name>`), held to that repo's strict TypeScript setup and published to npm under `@benfeather`. A project adds it as a devDependency (`bun add -d @benfeather/<name>`) and runs it with `bunx --no-install <bin>` or a `package.json` script. Plain `bunx` would fetch whatever npm package holds that name when the project's install is missing.

A script that outgrows these bounds is ported to a package in benfeather-skills, and its callers switch to the package's command in the same change.

## Design

Design in the `codebase-design` skill's vocabulary: deep modules, small interfaces, seams, the deletion test. On top of it:

- Build the **simplest complete** version: no option, abstraction or generality until a second caller needs it, and no compatibility shims for code you are replacing.
- One concern per file, readable whole. A file that mixes concerns is split, along a seam, in its own commit.
- One name per concept, across code, docs and the repo's `GLOSSARY.md`, so a search finds every use.
- Logic is pure and I/O sits at the edge: a module accepts its collaborators (clock, store, network, engine nodes) rather than reaching for them, which is what makes it testable.
- Each constant has one owner; everywhere else refers to it by name, never a copied literal.

## Limits

Where the repo sets no limit of its own, a unit stays within:

| Unit                                  | Limit                                       |
| ------------------------------------- | ------------------------------------------- |
| File (blank lines and comments aside) | 300 lines                                   |
| Function                              | 60 lines                                    |
| Parameters                            | 4; past that, pass one object or data class |
| Nesting depth                         | 3                                           |
| Cognitive complexity                  | 12                                          |
| Imports or preloads per file          | 10                                          |

A unit near a limit is a design signal: find the second concern and split it out. Fix the design to pass a limit, never the threshold.

## Comments

- Every exported or public symbol carries a doc comment of 1–3 sentences stating its intent.
- An inline comment states the one reason the code cannot say for itself.
- Both describe the code as it stands. History lives in git.

## Tests

Code the language's rules put in test scope is built test-first by the `tdd` skill: behaviour through the public interface, mocks only at system boundaries. Each test earns its place by passing two checks:

- **Red check**: name the bug a caller would notice that turns it red. No such bug, no test.
- **Edit check**: a harmless edit (a reworded string, a new list item, a reordered field, a retuned constant) leaves it green.

A test that fails the edit check is a **change-detector**: delete it. So assert:

- relations between values (`slower < faster`), not tuned numbers;
- that a list's items have the right shape, not which items or how many;
- the outcome a caller sees, not a mock's call log or a constant compared to its own literal.

Fakes are real in-memory implementations of the seam (an in-memory store, a stepped clock), shared from one place. Tests run offline and deterministic: the clock and randomness are injected, and time is stepped, never waited on.

### Speed

An agent waiting on a test run is an idle agent, so tests stay **tight**:

- A test runs in milliseconds. A slow one (over ~100 ms) has a slow dependency on its path (I/O, a real clock, a process, a full scene): put that behind a seam and fake it, rather than accept the time.
- Expensive setup (a server, a database, a subprocess, a big fixture) runs once per suite, never per test.
- While working, run only the narrowest check that covers the change: one test file, or the tests affected by the changed files. Run the gate once, at the end.
- A test's wall time is part of the change: a change that slows the suite fixes the slowness before it is done.

## Suppressions

Each suppression (lint, type or warning) names its rule and carries a reason, and is used only where the code cannot satisfy the rule. Where the design could satisfy it, change the design.

## Setup

- TypeScript: [references/ts-setup.md](references/ts-setup.md) names the tooling, and `assets/ts/` holds its configs.
- One **gate** command runs every check in order (format, lint, typecheck, test, dead code), stops at the first failure, and exits non-zero. A pre-commit hook runs its fast part.
- The gate's test step runs only the tests affected by the change; the full suite runs in CI or before merge. Test runs use every core, and the runner reports slow tests and fails any test over a time budget.
- Mechanical rules live in tool config. `CODING_STANDARDS.md` holds only the judgement calls tools cannot check, and opens with: "Baseline: the `coding-standards` skill. These rules are this project's own, and win where they differ."
- A suppression that is unused, or lacks its rule or its reason, fails the gate. The reason follows `--` (`// oxlint-disable-next-line eslint/no-console -- the CLI's output`). For TypeScript with oxlint and fallow, turn on:
  - oxlint's `reportUnusedDisableDirectives` and `unicorn/no-abusive-eslint-disable`;
  - `typescript/ban-ts-comment`, allowing `@ts-expect-error` with a description and banning `@ts-ignore` and `@ts-nocheck`;
  - `require-description` from `@eslint-community/eslint-plugin-eslint-comments`, loaded through `jsPlugins` as `{ "name": "eslint-comments", "specifier": "@eslint-community/eslint-plugin-eslint-comments" }`, with `oxlint-disable`, `oxlint-disable-line`, `oxlint-disable-next-line` and `oxlint-enable` in its `additionalDirectives`;
  - fallow's `stale-suppressions` and `require-suppression-reason`.
- Check output is short and structured, so an agent reads a failure without scrolling a log.
- Use the standard tool; build tooling only for what no standard tool does.

## Done

The change is done when every rule here and in each loaded language file has been checked against the diff, and the repo's gate is green.
