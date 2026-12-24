import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { processTable } from '../../src/core/process-table.ts'

/**
 * A global class cache listing each [class, path].
 * @param classes - The classes.
 * @returns A global class cache listing each [class, path].
 */
export function cache(classes: readonly (readonly [string, string])[]): string {
  return `list=[${classes
    .map(
      ([name, path]) =>
        `{\n"base": &"Node",\n"class": &"${name}",\n"icon": "",\n"is_abstract": false,\n"is_tool": false,\n"language": &"GDScript",\n"path": "res://${path}"\n}`,
    )
    .join(', ')}]\n`
}

// The stand-in for GUT's CLI (addons/gut/gut_cmdln.gd): each test in -gtest as a JUnit suite in
// -gjunit_xml_file, its behaviour picked by its name, under GUT's heading of its path and a line
// as each test function starts. stall_test.gd ignores everything but SIGSEGV before GUT names it,
// hang_test.gd as its script loads,
// slow_test.gd in its test_slow, broken_test.gd doesn't parse (GUT leaves it out), fail_test.gd
// fails an assertion, leak_test.gd leaks at exit, paced_test.gd takes 2.2 s in each of its two
// tests and 0.7 s after its summary, needs_test.gd fails unless the project holds
// game/needed.tres, scratch_test.gd prints a probe line and fails unless it can write
// res://.tmp/probe.txt, gated_test.gd marks its gate (.tmp/gut-gates/<file>.reached beside the
// stand-in) reached and passes once the test marks it open (<file>.open); any other passes two tests.
// Given -gunit_test_name, the report keeps only the test functions whose names contain it, as GUT's.
const gutBranch = `  *gut_cmdln.gd)
    code=0; leaked=; suites=
    IFS=','
    for test in $gut_tests; do
      name=\${test#res://}
      case "$test" in *stall_test.gd) trap 'echo "Dumping the backtrace."; exit 139' SEGV; sleep 600 & wait; exit 0 ;; esac
      printf '\\n\\n%s\\n' "$test"
      case "$test" in
        *slow_test.gd) echo '* test_slow'; trap 'echo "Dumping the backtrace."; exit 139' SEGV; sleep 600 & wait; exit 0 ;;
        *paced_test.gd) echo '* test_one'; sleep 2.2; echo '* test_two'; sleep 2.2; echo '2/2 passed.'; sleep 2.2 ;;
        *gated_test.gd) gate="\${0%/*}/gut-gates/\${name##*/}"; mkdir -p "\${gate%/*}"; : > "$gate.reached"; while [ ! -e "$gate.open" ]; do sleep 0.01; done ;;
        *needs_test.gd) [ -e "$project/game/needed.tres" ] || { echo "ERROR: Failed loading resource: res://game/needed.tres."; code=1; } ;;
        *scratch_test.gd) echo 'PROBE: printed by the test'; echo probe > "$project/.tmp/probe.txt" || code=1 ;;
      esac
      case "$test" in
        *hang_test.gd) trap 'echo "Dumping the backtrace."; exit 139' SEGV; sleep 600 & wait; exit 0 ;;
        *broken_test.gd) echo "SCRIPT ERROR: Parse Error: broken"; echo "          at: GDScript::reload ($test:5)"; code=1 ;;
        *fail_test.gd) case test_breaks in *"$gut_only"*) code=1 ;; esac; suites="$suites<testsuite name=\\"$name\\" tests=\\"2\\" failures=\\"1\\" skipped=\\"0\\" time=\\"0.25\\" >
<testcase name=\\"test_holds\\" assertions=\\"1\\" status=\\"pass\\" classname=\\"$name\\" time=\\"0.05\\" >
</testcase>
<testcase name=\\"test_breaks\\" assertions=\\"1\\" status=\\"fail\\" classname=\\"$name\\" time=\\"0.2\\" >
<failure message=\\"failed\\"><![CDATA[[2] expected to equal [3]:  on purpose
      at line 9]]></failure></testcase>
</testsuite>
" ;;
        *)
          case "$test" in *leak_test.gd) leaked=1 ;; *paced_test.gd) ;; *) echo '* test_one'; echo '* test_two'; echo '2/2 passed.' ;; esac
          suites="$suites<testsuite name=\\"$name\\" tests=\\"2\\" failures=\\"0\\" skipped=\\"0\\" time=\\"0.5\\" >
<testcase name=\\"test_one\\" assertions=\\"1\\" status=\\"pass\\" classname=\\"$name\\" time=\\"0.25\\" >
</testcase>
<testcase name=\\"test_two\\" assertions=\\"1\\" status=\\"pass\\" classname=\\"$name\\" time=\\"0.25\\" >
</testcase>
</testsuite>
" ;;
      esac
    done
    if [ -n "$gut_only" ]; then
      suites=$(printf '%s' "$suites" | awk -v only="$gut_only" '/<testcase /{ split($0, a, "name=\\""); split(a[2], b, "\\""); inside = 1; keep = index(b[1], only) > 0 } !inside || keep { print } /<\\/testcase>/{ inside = 0 }')
    fi
    printf '<?xml version="1.0" encoding="UTF-8"?>\\n<testsuites name="GutTests" >\\n%s</testsuites>' "$suites" > "$gut_xml"
    if [ -n "$leaked" ]; then echo "ERROR: 1 resources still in use at exit."; fi
    exit $code ;;
`

/**
 * A Bun script taking `mb` MB resident 32 MB at a time, `everyMs` apart, then holding it for 1 s.
 * @param mb - The megabytes.
 * @param everyMs - The every ms.
 * @returns A Bun script taking `mb` MB resident 32 MB at a time, `everyMs` apart, then holding it
 *   for 1 s.
 */
const holdMemory = (mb: number, everyMs: number) =>
  `const held = []; for (let i = 0; i < ${mb / 32}; i++) { held.push(Buffer.alloc(32 * 2 ** 20, 1)); await Bun.sleep(${everyMs}) } await Bun.sleep(1000); console.log('held', held.length * 32, 'MB')`

// steady.gd holds 64 MB, grows.gd grows towards 2 GB at a quarter of the watchdog's poll a step.
const memoryBranch = `  *steady.gd) exec "${process.execPath}" -e "${holdMemory(64, 20)}" ;;
  *grows.gd) exec "${process.execPath}" -e "${holdMemory(2048, 100)}" ;;
`

// sweep_error.gd, as a seed sweep's script, logs a SCRIPT ERROR and its location in the shard from
// seed 0, then never exits, as Godot doesn't; the shard from seed 2 passes seeds 2 and 3.
// sweep_quiet.gd reports seeds 0 and 1 in the shard from seed 0, and none in any other, exiting 0.
const sweepBranch = `  *sweep_error.gd)
    case "$all" in
      *" -- 0 "*) echo 'Seed 0: ok'; echo 'SCRIPT ERROR: Invalid call. Nonexistent function "spawn" in base "Nil".'; echo '          at: run_seed (res://sweep_error.gd:12)'; sleep 600 & wait; exit 0 ;;
      *) echo 'Seed 2: ok'; echo 'Seed 3: ok'; echo 'Sweep: 2 seeds, 0 failed'; exit 0 ;;
    esac ;;
  *sweep_quiet.gd)
    case "$all" in
      *" -- 0 "*) echo 'Seed 0: ok'; echo 'Seed 1: ok'; echo 'Sweep: done' ;;
    esac
    exit 0 ;;
`

// The import's reimport, as Godot's: each source whose .md5 entry is missing (as the import
// invalidates it) gets its imported files rewritten, none when its post-import script returns null,
// as Godot keeps the old output then, or calls missing.call, where Godot logs the SCRIPT ERROR it
// throws, and its .md5 entry written for its current bytes; a source the
// project's import_skips lists is left as it was, as one Godot fails to import.
const reimportBranch = `    (cd "$project" && find -L . -name '*.import' -not -path './.godot/*' -not -path './.tmp/*' -not -path './godot_cli_tools/*' 2>/dev/null) | while IFS= read -r imp; do
      src=\${imp#./}; src=\${src%.import}
      base="$project/.godot/imported/\${src##*/}-$(printf 'res://%s' "$src" | md5sum | cut -d' ' -f1)"
      [ -e "$base.md5" ] && continue
      grep -qxF "$src" "$project/import_skips" 2>/dev/null && continue
      post=$(sed -n 's|^import_script/path="res://\\(.*\\)"$|\\1|p' "$project/$imp")
      if grep -q 'missing.call' "$project/$post" 2>/dev/null; then
        echo "SCRIPT ERROR: Invalid call. Nonexistent function 'nope (via call)' in base 'Nil'."; echo "          at: _post_import (res://$post:8)"
      elif [ -z "$post" ] || ! grep -q 'return null' "$project/$post" 2>/dev/null; then
        sed -n 's|^dest_files=\\[\\(.*\\)\\]$|\\1|p' "$project/$imp" | tr ',' '\\n' | sed 's|^ *"res://||; s|"$||' | while IFS= read -r dest; do
          [ -n "$dest" ] || continue
          if [ -e "$project/$dest" ]; then cp "$project/$dest" "$project/$dest.new"; else : > "$project/$dest.new"; fi
          mv "$project/$dest.new" "$project/$dest"
        done
      fi
      printf 'source_md5="%s"\\ndest_md5="0"\\n\\n' "$(md5sum < "$project/$src" | cut -d' ' -f1)" > "$base.md5"
    done
`

/**
 * Writes a stand-in engine to .tmp/godot under root and returns its path: a version, an import that
 * writes the class cache and reimports each invalidated source (reimportBranch), warning settings,
 * a type check (failing to compile when the project holds compile_fail, a named script is missing
 * from it, as Godot fails to load it, or a named script holds type_error, naming its line; naming
 * an unknown member under the unsafe-access settings when it holds members_fail), GUT's CLI on the
 * tests in -gtest (see gutBranch) and save_resources.gd, which saves in place, as Godot does
 * headless, the settings, a cache file and resources at the project's root and in data/, and
 * reads_autoload.gd, which reaches a class naming an autoload: Godot loading it as the -s script,
 * before the autoloads, logs the compile error that leaves, and engine run's runner
 * (GODOT_CLI_SCRIPT) doesn't; compile_error.gd logs a compile error and idles, as Godot does on a
 * -s script that doesn't compile; floods.gd and a child it starts, whose pid it writes to
 * flood.pid, print without end; error_then_hang.gd logs a SCRIPT ERROR and no_display.gd Godot's
 * failed display, each then never exiting, as Godot doesn't; sweep_error.gd and sweep_quiet.gd are
 * seed sweeps' scripts (see sweepBranch); shows_display.gd prints its arguments and display;
 * prints_log.gd prints the project's printed.log, exiting 1 when the project holds fail; steady.gd
 * holds 64 MB resident for a second and grows.gd grows to 2 GB, 32 MB each 100 ms: a quarter of the
 * watchdog's poll, so the watchdog, not a systemd scope, stops it past 1 GB; any other of
 * godot-cli's runners (res://godot_cli_tools/) whose job names hangs_on_error logs a SCRIPT ERROR
 * and never exits, as a -s runner whose function it aborted never reaches quit().
 * @param root - The root folder.
 * @returns The text.
 */
export function fakeEngine(root: string): string {
  const path = join(root, '.tmp/godot')
  mkdirSync(join(root, '.tmp'), { recursive: true })
  writeFileSync(
    path,
    `#!/bin/sh
case "$*" in
  *--version*) echo 4.7.0.stable; exit 0 ;;
esac
all="$*"
project=; script=; last=; gut_tests=; gut_xml=; scripts=; gut_only=
while [ $# -gt 0 ]; do
  case "$1" in --path) project=$2; shift ;; -s|--script) script=$2; shift ;; -gtest=*) gut_tests=\${1#-gtest=} ;; -gjunit_xml_file=*) gut_xml=\${1#-gjunit_xml_file=} ;; -gunit_test_name=*) gut_only=\${1#-gunit_test_name=} ;; res://*.gd) scripts="$scripts \${1#res://}" ;; esac
  last=$1
  shift
done
# engine run's runner loads the script it names once the autoloads are up.
runner=
case "$script" in *script_runner.gd) runner=1; script=$GODOT_CLI_SCRIPT ;; esac
case "$script" in
  "")
    mkdir -p "$project/.godot/imported"; cp "$project/fresh_cache.cfg" "$project/.godot/global_script_class_cache.cfg"
    if [ -d "$project/fresh_imports" ]; then cp -r "$project/fresh_imports/." "$project/.godot/imported/"; fi
${reimportBranch}    exit 0 ;;
  *warnings_as_errors.gd) echo '[debug]' > "$last"; exit 0 ;;
  *type_check.gd)
    if [ -e "$project/compile_fail" ]; then echo 'SCRIPT ERROR: Parse Error: broken'; echo 'WARNING: ObjectDB instances leaked at exit (run with --verbose for details).'; exit 1; fi
    for name in $scripts; do
      if [ ! -e "$project/$name" ]; then echo "ERROR: Error loading resource: 'res://$name'."; echo "Failed to compile: res://$name"; exit 1; fi
      if grep -q type_error "$project/$name"; then echo 'SCRIPT ERROR: Parse Error: Cannot assign a value of type String to variable "n" with specified type int.'; echo "   at: GDScript::reload (res://$name:5)"; exit 1; fi
    done
    if [ -e "$project/members_fail" ] && grep -q unsafe_method_access "$project/override.cfg"; then
      echo 'The method "x()" is not present on the inferred type "Node".'
    fi
    exit 0 ;;
  *script_error.gd) echo 'SCRIPT ERROR: Invalid call. Nonexistent function "x".'; exit 0 ;;
  *compile_error.gd) echo 'SCRIPT ERROR: Compile Error: Identifier not found: port'; echo "   at: GDScript::reload (res://compile_error.gd:5)"; sleep 600 & wait; exit 0 ;;
  *floods.gd) (echo $$ > "$project/flood.pid"; while :; do echo "flood from a child"; done) & while :; do echo "flood"; done ;;
  *error_then_hang.gd) echo 'SCRIPT ERROR: Invalid access to property or key "name" on a base object of type "Nil".'; sleep 600 & wait; exit 0 ;;
  *shows_display.gd) echo "args: $all"; echo "display: \${DISPLAY:-none} \${WAYLAND_DISPLAY:-none}"; exit 0 ;;
  *prints_log.gd) cat "$project/printed.log"; if [ -e "$project/fail" ]; then exit 1; fi; exit 0 ;;
  *no_display.gd) echo 'ERROR: X11 Display is not available'; echo 'ERROR: Could not create window 0: timeout.'; sleep 600 & wait; exit 0 ;;
  *reads_autoload.gd)
    if [ -z "$runner" ]; then echo 'SCRIPT ERROR: Compile Error: Identifier not found: Lobby'; echo "   at: GDScript::reload (res://lobby_reader.gd:3)"; fi
    echo "ran $script with $last"; exit 0 ;;
  *save_resources.gd)
    for path in project.godot .godot/cache.cfg root.tres root_new.tres data/item.tres data/new.tres; do
      echo saved > "$project/$path"
    done
    exit 0 ;;
${memoryBranch}${sweepBranch}${gutBranch}  *godot_cli_tools/*.gd)
    if grep -q hangs_on_error "\${GODOT_CLI_JOB:-/dev/null}"; then echo 'SCRIPT ERROR: Trying to assign an array of type "Array" to a variable of type "Array[String]".'; sleep 600 & wait; fi
    exit 0 ;;
  *) exit 0 ;;
esac
`,
  )
  chmodSync(path, 0o755)
  return path
}

/**
 * A process whose command line reads as an editor open on root; returns its stop.
 * @param root - The root folder.
 * @param args - The editor's further arguments.
 * @returns A process whose command line reads as an editor open on root.
 */
export async function fakeEditor(root: string, args: readonly string[] = []): Promise<() => void> {
  // It waits on a builtin read of the pipe the test holds, so its stop leaves no child behind, and
  // it ends with the test's process however that ends.
  const editor = spawn('sh', ['-c', 'read -r _', 'godot', '--editor', '--path', root, ...args], {
    argv0: 'godot',
    stdio: ['pipe', 'ignore', 'ignore'],
  })
  // Until the shell execs, the child's command line is still this process's own.
  const open = () => processTable()?.find(({ pid }) => pid === editor.pid)
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  while (open()?.command.includes('--editor') !== true) await Bun.sleep(1)
  return () => {
    editor.kill('SIGKILL')
  }
}

/**
 * The stand-in engine behind a wrapper that logs each GUT run's arguments to gut.log beside it;
 * given FAKE_ENGINE_WRITES, a GUT run leaves that file behind, and given FAKE_ENGINE_FAILS, it
 * fails without a verdict. Returns its path and the runs logged so far.
 * @param root - The root folder.
 * @returns The stand-in engine behind a wrapper that logs each GUT run's arguments to gut.log
 *   beside it.
 */
export function loggedEngine(root: string): { path: string; gutRuns: () => string[] } {
  const engine = fakeEngine(root)
  const path = join(root, '.tmp/logged-godot')
  const log = join(root, '.tmp/gut.log')
  writeFileSync(
    path,
    `#!/bin/sh
case "$*" in *-gtest=*)
  echo "$*" >> '${log}'
  if [ -n "$FAKE_ENGINE_WRITES" ]; then echo stray > "$FAKE_ENGINE_WRITES"; fi
  if [ -n "$FAKE_ENGINE_FAILS" ]; then exit 1; fi ;;
esac
exec '${engine}' "$@"
`,
  )
  chmodSync(path, 0o755)
  const gutRuns = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
  return { path, gutRuns }
}
