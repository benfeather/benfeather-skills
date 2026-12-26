---
name: to-spec
description: 'Turn the current conversation into a spec and publish it to the issue tracker, without a new interview. Use when grilling has settled a plan and it needs writing down.'
---

Write the spec for what this conversation settled, with no new interview, and publish it as one issue on the project's tracker, labelled `ready-for-agent`. The conversation or `docs/agents/` names the tracker and its labels; with neither, it is GitHub issues through `gh`.

Write it exactly as you would with no skill loaded: what goes in, its order and its length are your judgement. **to-tickets** cuts tickets from it, and a builder starts from it without the conversation and with nobody to ask.

This skill adds one thing, **fog**: a question the conversation itself raised and ended without settling. Keep each one open in the spec, with what waits on it and what would settle it. A conversation that settled everything leaves no fog, and the spec then has no list of it. A doubt or a finding of your own is never fog: settle it, among the choices you mark as yours and keep apart from what the user agreed.
