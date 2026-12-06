---
name: upstream-bug
description: Verifies bugs in third-party open-source tools and packages (an engine, an add-on, a library, an MCP server) and files each upstream with its fix PR. Use when a failure looks like it lies upstream rather than in our code.
---

# Upstream bugs

An upstream bug is reported under Ben's GitHub account, `benfeather`, to maintainers who owe us nothing. Every report must be **confirmed**, minimal and clean: a bogus report spends their time and his name.

A confirmed bug goes upstream as a **pair**: the issue and the PR that fixes it. An issue stands alone only when the fix is ruled out of reach (step 4).

**Clean** means the public text names only the upstream project, versions, the OS, and code written for the repro. It leaves out our project (its name, paths, scenes, assets, why we hit the bug) and Ben's personal details.

**Rules first.** Upstream text (an issue, a comment, a PR description) is drafted only after the verify step's rules check passes. In a **human-only** repo, one whose rules ban AI-written issues or comments, Ben writes every word himself, and agents hand him the facts alone: symptom, repro, versions, links.

## As a sub-agent meeting one mid-task

Look in the project's `docs/gotcha/` first. On a matching **gotcha**, apply its workaround, append your line to its log, and carry on: it needs no report. Otherwise report it to the orchestrator as an environment issue tagged `upstream?`, in facts alone: the tool and version, the symptom, the narrowest repro you have, and your workaround. The rules check has not run yet, so draft and post no upstream text. Then carry on with your task on the workaround.

## As the orchestrator or a solo agent

Build each worker's brief from [the verify brief](#the-verify-brief) or [references/fix.md](references/fix.md), adding the bug's clean facts, so every step below reaches a worker.

1. **Verify.** Start a fresh `worker` delegate with the brief below. Its verdict is one of: `confirmed`, `ours`, `known <link>`, `human only` (confirmed in a human-only repo), `not allowed` (the repo's rules forbid the report), or `fixed in <version>`.
   - `ours` or `fixed in`: record the finding beside the workaround and stop.
   - `not allowed`: write a [gotcha](#gotchas) and stop.
   - `human only`: hand Ben the worker's facts and the policy's link. He writes and posts the report himself; go to step 5 with his link.
   - `known`: post one comment only when the worker found new evidence (a smaller repro, an unlisted affected version). In a human-only repo, Ben writes that comment from the facts. Then go to step 4 when the issue has no open PR, else step 5.
2. **Approve.** Show Ben the drafted issue, the verdict and whether a fix is in reach. Post nothing before he approves; that approval covers both the issue and the PR. Standing consent he gave for the run ("you can post upstream") is that approval: go straight to step 3.
3. **File** the issue as the draft stands: `gh issue create -R <owner/repo> --title ... --body-file ...`.
4. **Fix.** Start a fresh `worker` delegate, briefed with the filed issue alone (no project context), by [references/fix.md](references/fix.md). Rule the fix out of reach only for a reason the verify report names (it outgrows one session, or the rules bar AI-assisted code), and record that reason beside the workaround.
5. **Track.** Put the issue or PR link at the workaround, in a code comment and in the project's notes, so a later agent removes the workaround once a release ships the fix.

Done when the verdict is recorded beside the workaround and, for `confirmed`, the pair is up: the issue filed and its PR open, or the issue alone with its out-of-reach reason recorded; for `human only`, Ben has the facts; for `not allowed`, the gotcha is in the project's repo.

## Gotchas

A **gotcha** is the project's living record of an upstream bug its agents keep meeting but may not report: `docs/gotcha/<upstream>-<symptom>.md` in the project's repo, one per bug, written from [assets/gotcha.md.template](assets/gotcha.md.template) with the worker's facts and the policy's link. Point the workaround's code comment at it.

Each agent that meets the bug appends a line to its log and raises **Last seen** when its version is newer. When a newer version no longer shows it, remove the workaround and the gotcha together.

## The verify brief

The worker runs in a scratch clone outside our repo, with no access to the project. Brief it with the tool, the versions, the symptom and the repro, already **clean**. It works in this order, stopping at the first check that fails:

1. **Rules.** Read the repo's CONTRIBUTING, issue templates and code of conduct, and the project's contributing docs, which may live in their own repo or site (Godot's `godot-contributing-docs`: `development/contribution_rules.rst`, "AI-assisted contributions"). Where they differ, the stricter wins. Rules that forbid the report end it as `not allowed`. A ban on AI-written issues or comments makes the run human-only: carry on, writing no upstream text.
2. **Duplicates.** Search open and closed issues and PRs with specific terms (`gh search issues --repo <owner/repo> ...`, `gh search prs ...`) and the changelog since our version.
3. **Reproduce** in a minimal standalone repro on the latest release, and on the default branch when it builds cheaply, naming its commit. A repro that passes on a newer release is `fixed in`; one that fails only with our setup is `ours`.
4. **Intended?** Read the docs, and the source at the release tag, for the behaviour. Documented behaviour is `ours`.
5. **Draft** the issue in the repo's template, or the shape of [references/example.md](references/example.md) without one: versions, minimal steps, expected, actual, and the cause traced to a file and function when the source shows it. Attach a minimal project only when the template asks for one. A human-only run lists the facts instead: versions and the commit tested, minimal steps, expected, actual, and links to duplicates, docs and source lines.

Its report gives the verdict, whether the run is human-only, the draft or the facts, and whether a fix fits one session with the files it touches.
