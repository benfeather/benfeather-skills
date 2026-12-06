# benfeather-skills

My agent skills for engineering and game-dev work, packaged as a plugin for Claude Code and Codex. They build on [Matt Pocock's skills](https://github.com/mattpocock/skills) and [pstack](https://github.com/cursor/plugins/tree/main/pstack), adapted to my workflow.

## Install

**Claude Code**

```sh
/plugin marketplace add benfeather/benfeather-skills
/plugin install benfeather-skills@benfeather
```

**Codex**

Codex reads the repo marketplace at `.agents/plugins/marketplace.json`. Run `codex` in a clone of this repo, open `/plugins` and install `benfeather-skills`.

## Layout

| Path                     | Holds                                |
| ------------------------ | ------------------------------------ |
| `skills/<name>/SKILL.md` | One skill per folder                 |
| `plugin.json`            | Portable plugin manifest             |
| `.claude-plugin/`        | Claude Code manifest and marketplace |
| `.codex-plugin/`         | Codex manifest                       |
| `.agents/plugins/`       | Codex marketplace                    |

## Development

```sh
bun install
bun run check     # the gate: format check
bun run fmt:fix   # format in place
```

## License

MIT
