# Verifying <app>

How an agent drives <app> the way a user does and keeps the proof. Read this before driving the app, then follow the matching recipe in `docs/agents/verify/`.

## Launch

<The exact command that starts a disposable instance from an empty data directory, with migrations and seed data. The log line or prompt that means it is usable, not just running. Whether two instances can run side by side.>

## Doctor

<One read-only command that says whether this instance is worth driving: process up, the expected build, our port, valid auth. Run it before the first drive and after anything surprising.>

## Drive

<How to act on the app: the helper in `scripts/verify/` and its call, with the stable handles it uses (ARIA names, data attributes, prompts, routes, node paths).>

## Evidence

<What a proof captures (the action and the resulting state, side effects beside the visible change) and the path it is written to. That path survives cleanup.>

## Cleanup

<How to stop what this run started, by recorded process or session, never by process name. What scratch state to remove. The evidence stays.>

## Formal checks

<Only when the project has any, from the `verify` skill's `references/formal.md`: per check, the property, the code it covers, its bounds, its command, and its sync commit.>

## Features

<One line per recipe: `- [<feature>](verify/<feature>.md): <the entry points and states it covers>.`>
