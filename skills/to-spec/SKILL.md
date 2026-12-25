---
name: to-spec
description: 'Turn the current conversation into a spec and publish it to the issue tracker, without a new interview. Use when grilling has settled a plan and it needs writing down.'
---

Write the spec for what the conversation settled, from the conversation and the code it touches, and publish it as one issue on the project's tracker, labelled `ready-for-agent`. The conversation or `docs/agents/` names the tracker and its labels; with neither, run **setup** first.

**to-tickets** cuts tickets from the spec and a builder works from it without the conversation, so it holds every decided fact and every item still in fog. Everything else about it is yours: what more goes in, its shape, its order and its depth. Two things it must make plain:

- **Fog** is what the conversation raised and left unsettled. Each item stays open in the spec, with what was said, what waits on it and what would settle it, so that a builder settles it that way before building on it.
- **Your own choices** are what the spec settles that the conversation never reached. Mark each as yours, so the user can overturn it and never reads it as something they agreed to.
