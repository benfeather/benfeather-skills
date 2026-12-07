# 88-move-godot worklog

- Filter: Dotfiles master still at 451edade (#87's commit), so #87's sweep stands. Fresh `git clone --no-local ~/Dotfiles` in /tmp/88-filter/repo, `uvx git-filter-repo --path tools/godot-dev/ --path-rename tools/godot-dev/:packages/godot-cli/ --replace-text /tmp/87-sweep/replacements.txt --replace-message /tmp/87-sweep/replacements.txt` (621 commits, head 8723785). Sweep rerun on it: the same 2324 hits and match set as #87's accepted rerun (sweep2.txt).

Done: filtered history merged (1410b3f). Next: fit packages/godot-cli to engine-runtime and the gate. Tried and failed: none.
