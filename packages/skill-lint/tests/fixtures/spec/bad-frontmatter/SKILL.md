---
name: bad-frontmatter
description: Has a field neither the spec nor any harness defines. Use when testing the linter.
disable-model-invocation: true
priority: high
---

The spec allows only name, description, license, compatibility, metadata and allowed-tools. skill-lint strips known harness fields such as disable-model-invocation, but an unknown field like priority still fails.
