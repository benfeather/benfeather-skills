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

## Skills

| Group         | Skills                                                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry         | `start`                                                                                                                                                     |
| Workflow      | `grilling`, `prototype`, `to-spec`, `to-tickets`, `implement-spec`, `verify`, `code-review`, `triage`, `diagnosing-bugs`, `tdd`, `correct`, `wrap-up`, `pr` |
| Design        | `domain-modeling`, `codebase-design`, `improve-codebase-architecture`                                                                                       |
| Delegation    | `orchestrator`, `worker`, `scout`, `researcher`                                                                                                             |
| Repo and meta | `setup`, `writing-for-agents`, `writing-for-humans`, `no-prose`, `no-comments`, `upstream-bug`                                                              |
| Domain        | `game-dev`, `godot`, `blender`, `asset-pipeline`, `image`, `coding-standards`                                                                               |

Each skill is still the verbatim text of its source (see [Credits](#credits)), moved into the `scripts/`, `references/` and `assets/` layout. Rewrites follow, each one measured against this baseline.

## Layout

| Path                       | Holds                                                     |
| -------------------------- | --------------------------------------------------------- |
| `skills/<name>/SKILL.md`   | One skill per folder                                      |
| `packages/skill-lint/`     | The skill checks `bun run skills` runs                    |
| `packages/evals/`          | skill-evals, the eval harness                             |
| `packages/blender-cli/`    | Headless Blender under the machine's engine controls      |
| `packages/godot-cli/`      | godot-cli: Godot 4 projects' workflows, on engine-runtime |
| `packages/engine-runtime/` | The engine controls godot-cli and blender-cli share       |
| `packages/vitest-setup/`   | The test setup the engine packages share                  |
| `LICENSES/`                | Licence texts and notices for the sources absorbed here   |
| `plugin.json`              | Portable plugin manifest                                  |
| `.claude-plugin/`          | Claude Code manifest and marketplace                      |
| `.codex-plugin/`           | Codex manifest                                            |
| `.agents/plugins/`         | Codex marketplace                                         |

## Development

```sh
bun install
bun run check     # the gate
bun run fmt:fix   # format in place
```

`bun run check` runs each step in order and stops at the first failure:

1. `fmt`: oxfmt, in check mode.
2. `lint`: oxlint.
3. `typecheck`: tsc in every workspace package.
4. `python`: ruff and basedpyright on blender-cli's Python, through `packages/blender-cli/scripts/check-python.sh`. A missing tool fails it with the command that installs it.
5. `gdscript`: gdformat and gdlint on godot-cli's GDScript, through `packages/godot-cli/scripts/check-gdscript.sh`. A missing tool fails it with the command that gives it.
6. `test`: Vitest in every workspace package, with coverage held at each package's thresholds. For the packages on [vitest-setup](packages/vitest-setup/README.md), coverage counts what their tests' Bun child processes run.
7. `fallow`: dead code, complexity, duplication, and the import boundaries: engine-runtime imports none of this repo's packages, and blender-cli and godot-cli only engine-runtime's entry.
8. `skills`: skill-lint, which runs `skills-ref validate` and the house rules on every skill, held to the ratchet allowlist. See [packages/skill-lint/README.md](packages/skill-lint/README.md).
9. `release`: `scripts/release_test.sh`, which runs the release scripts against throwaway repositories.
10. `tarball`: `scripts/pack-release.sh`, which packs every public package and runs its tarball test on the tarball it packed.

### Releasing

`scripts/release.sh <version>`, on an up-to-date and clean `master`, adds the commits since the previous tag to `CHANGELOG.md`, commits that, tags it `v<version>` and pushes both. The tag starts [`.github/workflows/release.yml`](.github/workflows/release.yml), which packs every package not marked `private` at that version, runs each one's tarball test, and publishes them to npm through trusted publishing, with provenance and no token. A version can be released once: a second run for it fails. Pull requests that change the release path, and manual runs of the workflow, dry-run the publish.

## Credits

Thanks to Matt Pocock and Lauren Tan (poteto), whose skills and method this set is built from.

| Source                                                                                         | Revision  | Licence                                                                                                     | Became                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| My Dotfiles skills                                                                             | `397378e` | MIT ([LICENSE](LICENSE))                                                                                    | `asset-pipeline`, `blender`, `coding-standards`, `game-dev`, `godot`, `image`, `orchestrator`, `researcher`, `scout`, `upstream-bug`, `worker`, `wrap-up`                                                                                                                                                                                                                                                     |
| [mattpocock/skills](https://github.com/mattpocock/skills)                                      | `f72828b` | MIT ([notice](LICENSES/MIT-Matt-Pocock.txt))                                                                | `grilling`, `prototype`, `to-spec`, `to-tickets`, `implement-spec`, `code-review`, `diagnosing-bugs`, `tdd`, `pr`, `domain-modeling`, `codebase-design`, `improve-codebase-architecture`, `writing-for-agents`, `triage`, and `setup` (from `setup-matt-pocock-skills`)                                                                                                                                       |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack), in cursor/plugins                | `ab87fbc` | MIT ([notice](LICENSES/MIT-Lauren-Tan.txt))                                                                 | `start` (rewritten from `poteto-mode` and five `principle-*` skills), `verify` (rewritten from `principle-prove-it-works`, `principle-build-the-lever`, `create-verification-skill` and `maintain-verification-skill`), `correct`, `no-prose`, `no-comments` (its `comment-sicko` agent rewritten as the comment auditor role), `writing-for-humans` (from `technical-writing`, with `unslop` as a reference) |
| [awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) | per skill | Apache-2.0 ([licence](LICENSES/Apache-2.0.txt), [notice](LICENSES/NOTICE-awesome-gamedev-agent-skills.txt)) | References under `game-dev` (`router`, `procedural-gen`, `level-design`, `game-ai`, `ai-behavior-trees-utility-ai`, `puzzle`, `game-feel`, `create-game-assets`) and `godot` (`godot-multiplayer`, `godot-3d-essentials`), each listed with its revision and changes in the `NOTICE` beside it                                                                                                                |

### Not imported

| Source                                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [Tripo-Studio-MCP](https://github.com/Tripo-Developer/Tripo-Studio-MCP)'s `tripo-studio-mcp` skill (`338300b`)                                                                                                                                                                                                                                                                                          | It has no licence, so it can't be redistributed. Install it from Tripo alongside this plugin. |
| `asset-cleanup`                                                                                                                                                                                                                                                                                                                                                                                         | No skill of that name exists in any source.                                                   |
| awesome-gamedev-agent-skills: `audio-design`, `camera-systems`, `fps-shooter`, `game-ui-ux`, `godot-animation`, `godot-audio`, `godot-export`, `godot-gdscript`, `godot-nodes-scenes`, `godot-physics`, `godot-resources`, `godot-shaders`, `godot-signals-groups`, `godot-ui-control`, `input-systems`, `performance-optimization`, `physics-tuning`, `save-systems`, `steam-publish`, `tower-defense` | `game-dev`, `godot` and `blender` already cover them, and none earned a reference.            |

## License

MIT for my own work ([LICENSE](LICENSE)). Text absorbed from other sources keeps its licence, as listed in [Credits](#credits).
