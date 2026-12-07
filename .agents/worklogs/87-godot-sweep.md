# 87-godot-sweep worklog

Privacy sweep of godot-dev's code and history in Dotfiles, ahead of the move (#88).
No private value appears here: hits are named by kind, count and place. Commit SHAs are the filtered clone's (step 2 below), which `git filter-repo` reproduces from the same Dotfiles history.

## Filter spec (for #88)

Source: Dotfiles master at 451edade (621 commits touch `tools/godot-dev/` once filtered; 567 by `git log -- tools/godot-dev`, which simplifies merges).

1. `git clone --no-local ~/Dotfiles <scratch>/filtered`
2. `uvx git-filter-repo --path tools/godot-dev/ --force` (head 945fd54). godot-dev never lived elsewhere in Dotfiles: no rename into `tools/godot-dev/` exists, and its earlier history is in the game project it was copied from, which is not carried. #88 adds its own `--path-rename` (#65 used `tools/:packages/`).
3. `uvx git-filter-repo --replace-text R --replace-message R --force`, where R is the replace list below (head 96de477).

Replace list R: three literal rules, `old==>new`, all private game-content names from Ben's private game project, so R lives only at `/tmp/87-sweep/replacements.txt` (mode 600). If /tmp is gone, rebuild it from this description:

| Rule | Kind                                            | Where                                                                                                    | New text  |
| ---- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------- |
| 1    | weapon asset name prefix in an FBX texture path | log fixtures and assertions, `tests/import-run.test.ts` (later `tests/import/run.test.ts`), from 9299b44 | `Sidearm` |
| 2    | GDScript file stem in a stack-trace fixture     | same file, from cf1f697                                                                                  | `vehicle` |
| 3    | level scene stem                                | commit message 68ee6a7                                                                                   | `level`   |

Each rule rewrites the fixture and its assertion alike. `tests/import/run.test.ts` skips on macOS (it needs Linux and Godot), before and after the rewrite; Linux CI in #88 runs it.

## Sweep

`.agents/worklogs/87-privacy-sweep.sh <repo> <terms-file>`: every blob, path, commit message, identity (name and email) and ref. It differs from #65's script by grouping each term (so `(?i)` stays local), checking paths, names and refs, and deduplicating blob hits. Terms file: `/tmp/87-sweep/private-terms.txt` (mode 600), rebuilt from Dotfiles: the three hostnames, the tailnet name and suffix, the VPN's name, a former employer's domain, an extra history identity, Ben's handle, first and last name, the Mac's model name, `nixos`, `.dotfiles`, SSH key prefixes, Windows/var/root home paths, and the three replaced names.

Extra greps beyond the script, on `git log -p --all`: `~/` paths, every URL host, Ben's local project names, location and hardware terms, `config/name=` and `res://` paths.

Rerun on the rewritten copy (step 3): exit 1, every hit an accepted kind:

- identity: 3 author/committer pairs, Ben's name with his public email, his GitHub noreply address and GitHub's; all three are already in this repo's history.
- `Dotfiles` (128 blob versions, 3 messages): the repo name, as #65 accepted; one message (9c59446) has `~/Dotfiles`, as #65 accepted.
- Ben's GitHub handle (67 blob versions, 58 messages): links to Dotfiles issues (`benfeather/dotfiles#N`), merge-commit branch names, and identities. Dotfiles is private, so these links are dead to the public, but carry no value; master already has one.
- `token:` (37): TypeScript fields and parameters.
- `127.0.0.1` (26), `0.0.0.0` (2): loopback and bind addresses in code.
- example addresses (27): `example.test`, `example.com` fixtures.
- `noreply@anthropic.com` (15 messages): Co-Authored-By trailers.

Not flagged by the script, accepted:

- The private game project's name (5 commit messages: 68ee6a7 2da7d64 8342e54 08494a0 4b9434f; one has an issue ref `<project>#N`; no blob): this repo already names it 162 times, in skills and engine-runtime.
- GPU model names (2: `tests/support/probe-log.ts`'s Godot log fixture, commit message abe73ce): hardware models, not personal; master already has one.

Done: sweep, replace list, rerun clean of all but accepted kinds. Next: comment on #87; #88 applies steps 1 to 3. Tried and failed: none.
