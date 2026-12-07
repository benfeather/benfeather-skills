---
name: shell-style
description: House style for POSIX shell scripts. Use when writing or editing any `.sh` file.
---

# Shell style

- Quote every expansion: `"$1"`, never `$1`.
- Give an optional argument its default with `${1:-default}`.
