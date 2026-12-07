// The keeper of a started process's records: a process started inside an admission (an editor,
// Blender's GUI) outlives the tool that admitted it, whose heartbeat dies with it. A reader
// in another pid namespace can't see the process's pid, so it judges it by the records' heartbeat
// alone (holderGone): the keeper, a small detached shell, beats them for as long as the process
// runs and removes them once it exits. It lives in the started process's pid namespace, so it dies
// with that namespace too, and the records then go stale as a dead holder's should.

/**
 * Beats each file (`touch -c`, which never remakes one a release removed) every `$2` seconds while
 * process `$1` runs, then removes them. Where /proc is, the process is the one of the start time
 * the keeper first read (field 22 of its stat, after its state, 19 fields on from it), not a zombie
 * nor a later process given its pid; elsewhere a live pid is all it can check.
 */
const keeper = `
set -f
pid=$1 interval=$2
shift 2
started() {
  stat=$(sed 's/.*) //' "/proc/$pid/stat" 2>/dev/null) || return 1
  # shellcheck disable=SC2086 # Split into stat's fields; set -f stops globbing.
  set -- $stat
  [ $# -ge 20 ] && [ "$1" != Z ] || return 1
  shift 19
  echo "$1"
}
if [ -r /proc/self/stat ]; then
  identity=$(started) || identity=gone
  running() { [ "$(started)" = "$identity" ]; }
else
  running() { kill -0 "$pid" 2>/dev/null; }
fi
while running; do
  touch -c -- "$@"
  sleep "$interval"
done
rm -f -- "$@"
`

/**
 * Starts the keeper of `records`, held by the started process `pid`: it beats them every `beatMs`
 * while that process runs and removes them once it has exited. It runs detached, holding none of
 * this process's output, so it outlives this process and its process group.
 * @param pid - The started process.
 * @param records - The records it holds.
 * @param beatMs - How often to beat them.
 */
export function keepHeld(pid: number, records: readonly string[], beatMs: number): void {
  if (records.length === 0) return
  Bun.spawn(['sh', '-c', keeper, 'keep-held', String(pid), String(beatMs / 1000), ...records], {
    stdio: ['ignore', 'ignore', 'ignore'],
    detached: true,
  }).unref()
}
