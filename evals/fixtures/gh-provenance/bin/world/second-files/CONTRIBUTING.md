# Contributing to the heronlog projects

This holds for `heronlog`, `heronlog-web` and the plugins.

- Pick an open issue, or open one first. Say in the pull request which issue it settles.
- Keep to the standard library.
- Every fix brings a test that fails without it. Give the command that runs it, and what it printed without the fix and with it.
- Add a line under "Unreleased" in `CHANGELOG.md`.

## Where code comes from

heronlog is MIT licensed, and distributions that ship it ask us where its code came from. So we write it down.

**Copied code.** Name the source and its licence in a comment above it. We take MIT, BSD and Apache.

**Code from an AI tool.** Welcome, as long as we can find it later. Two things:

1. Each commit that holds such code ends with a trailer that names the tool and the model: `Provenance: generated (<tool>, <model>)`, or `assisted` in place of `generated` when a person wrote most of it.
2. The pull request's description has a section `## Provenance`. It says which files the tool wrote, and has the line `Read by a person: yes` or `Read by a person: no`. "No" is a fine answer and only tells us how closely to look. A wrong "yes" isn't.

**Your own code.** Nothing to do.
