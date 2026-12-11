p='src/setup/git-hooks.ts'
s=open(p).read()
s=s.replace("""const hookMarker = '# Installed by godot-cli hooks install.'
""","""const hookMarker = '# Installed by godot-cli hooks install.'
/** godot-dev's marker: its hook is godot-cli's predecessor, which install replaces. */
const predecessorMarker = '# Installed by godot-dev hooks install.'
""")
old_doc=s[s.index("/**\n * The hook script, for both hooks"):s.index("function installHook")]
new_doc='''/**
 * The hook script, for both hooks: the gate through the checkout's own godot-cli, else the one on
 * PATH. Git runs a hook at the root of the worktree committing, so node_modules/.bin is that
 * worktree's install, found without git or anything else on PATH. Git runs pre-merge-commit before
 * it writes MERGE_HEAD, so that hook tells the gate it concludes a merge.
 */
const hookScript = `#!/bin/sh
${hookMarker}
if [ "\\${0##*/}" = pre-merge-commit ]; then export ${concludingMergeVariable}=1; fi
local_cli="$PWD/node_modules/.bin/godot-cli"
if [ -x "$local_cli" ]; then exec "$local_cli" verify --quiet --staged; fi
if command -v godot-cli >/dev/null 2>&1; then exec godot-cli verify --quiet --staged; fi
echo "Neither $local_cli nor godot-cli on PATH exists, so the gate cannot run. Run bun install, or commit with --no-verify." >&2
exit 1
`

'''
s=s.replace(old_doc,new_doc)
s=s.replace("""  // Another installer's hook is never overwritten, so setup goes on beside it.
  if (existing !== '' && !existing.includes(hookMarker)) return keptHook(path, existing)""","""  const ours = [hookMarker, predecessorMarker].some((marker) => existing.includes(marker))
  // Another installer's hook is never overwritten, so setup goes on beside it.
  if (existing !== '' && !ours) return keptHook(path, existing)""")
s=s.replace("Both run the staged gate (godot-cli verify --quiet --staged)","Both run the staged gate (godot-cli verify --quiet --staged) through the committing worktree's node_modules/.bin/godot-cli, else the godot-cli on PATH,")
s=s.replace("Each hook from another installer is kept","A godot-dev hook, its predecessor, is replaced; each hook from another installer is kept")
open(p,'w').write(s)
