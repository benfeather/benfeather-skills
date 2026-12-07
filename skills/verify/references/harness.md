# Build a verification harness

A **verification harness** is a project's scripted way to drive its real app the way a user does and capture evidence: launch it, check it is worth driving, exercise one feature, keep the proof, clean up. Every later proof reuses it. Write it for an agent reading it cold, mid-task, that has never seen the app.

It lives in the project, so it serves every agent and every harness:

- `docs/agents/verify.md`: the harness, from [`assets/harness.md`](../assets/harness.md).
- `docs/agents/verify/<feature>.md`: one recipe per feature, from [`assets/feature.md`](../assets/feature.md).
- `scripts/verify/`: the helpers both call.
- A pointer in the project's `AGENTS.md`, under `## Agent skills`: `### Verification`, one line on what the harness drives, then `See docs/agents/verify.md.`

## 1. Read the repo

Answer from the code. Ask Ben only what the repo cannot tell you.

- **Surface:** what a user touches: a web UI, a CLI or TUI, a desktop app, a game, an API, a library. Pick the main one and name the rest.
- **Run:** the repo's own start command (package scripts, a Makefile, the README), with its ports, environment variables, seed data and auth.
- **Drive:** existing harnesses first: end-to-end specs, expect scripts, a debug port, an endpoint `curl` can reach, the engine's own runner (`godot-dev`, `blender-dev`). Otherwise a generic recipe: a browser over CDP for web and Electron, `tmux` or a PTY for a CLI or TUI, plain HTTP for a service.
- **Observe:** what evidence exists: screenshots, terminal transcripts, response bodies, logs, exit codes, stored state.
- **Isolate:** whether two instances can run side by side (ports, data directories, profiles). If they cannot, the harness says so and refuses to drive an instance it did not start.

When the checkout does not build or start as it stands, fix that first or report it exactly: a harness written against a broken base teaches wrong steps. When an unrelated missing file blocks startup, the harness may create it, marked as verification scaffolding, and remove it in cleanup.

## 2. Write the harness

Fill every section of the template with this repo's real commands, selectors and paths, and leave no placeholder.

- **Launch** reaches a usable state from an empty data directory, migrations and seed data included. Usable is stricter than "the process answers": a database's health check can pass while its init scripts still run. For a short-lived CLI, launch builds once and each drive runs in its own fresh session.
- **Doctor** is one read-only command that says whether this instance is worth driving: the process is up, the build is the one you just made, the port is yours, auth is valid. Run it before the first drive and after anything surprising.
- **Drive** uses stable handles (ARIA names, data attributes, prompt strings, routes, node paths) over coordinates and tab order.
- **Evidence** takes the real user path, never an internal setter or a test-only endpoint. It captures the action and the resulting state, checks side effects (files, rows, messages) beside what is visible, and mocks only where a production boundary already isolates the outside system. A dry run proves only what you watch it skip: some still touch the network.
- **Cleanup** stops only what the run started, never by process name, and removes scratch state but never the evidence, which stays at a path the harness names.
- **Helpers** in `scripts/verify/` are executable, and the harness shows how each is called.

## 3. Seed the feature map

Write one recipe per feature a user can reach, three to five to start, found from routes, commands, menus, scenes and docs. Each says, from the user's side, what the feature is, how to reach it, how to drive it and what end state proves it works. When the seed data lacks a precondition a recipe needs, the recipe fails and says why under `Gotchas`. Keep the recipe as strict as the feature: a proof through one convenient entry point is incomplete when the map lists others.

## 4. Prove the harness

Follow it end to end once: launch, doctor, drive one mapped feature, capture its evidence, clean up. Then confirm the evidence is still at its named path: a cleanup that eats the proof fails. Fix each failure and run cleanup after every failed attempt, so no attempt strands a process or a port. A harness that never ran is a draft.

When you proved it in a stand-in for the real target (a container for a fresh machine, a local stack for a remote one), list every setup step the stand-in did that the target will not. Those steps stay unverified until a run on the real target covers them.

Done when the harness has run end to end and its evidence survived cleanup. Keep it honest as the app changes with [harness-upkeep.md](harness-upkeep.md).
