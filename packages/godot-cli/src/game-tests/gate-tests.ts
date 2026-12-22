import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { refuseNamedWith } from '../change/flags.ts'
import { selectByChange } from '../change/select.ts'
import { targets } from '../change/targets.ts'
import { config } from '../core/config.ts'
import { define, type Context } from '../core/operations.ts'
import { grepPattern } from '../engine/run-output.ts'
import { mergeTests } from './merge-tests.ts'
import { runTests } from './run-tests.ts'

define({
  name: 'test',
  description:
    "Run the GUT unit tests: every *_test.gd under tests/, the named ones or those under a named folder, or with changed only those the checkout's change reaches; with --test, only the test functions of those whose names contain it. A change to a system's logic gets a GUT test; behaviour across copies is a scenario's (scenario run), and gameplay, look and feel get neither unless the brief asks. The gate runs none. The tests play through GUT's CLI (addons/gut/) in headless Godot processes, each in its own network namespace and private project, taking a slot of the machine's Godot pool and a memory claim: a run of fewer than 20 test files in one process, a wider one split into shards of at least 10 files (at most the profile's tests.shards, default 4, and no more than the pool's slots and engine memory budget hold, whatever is free: a shard that can't start yet queues like any launch; until the first starts, the run's checkout lease is set down, so the checkout's commits and gate still run, and it then picks and plays the tests of the checkout as it is) played at once, balanced by each file's recent seconds (.tmp/godot-cli/gut-times.jsonl in the main checkout; a file with none weighs the median), and merged into one result that names its shard count; a run inside an engine slot or memory claim it inherits (merge-tests inside a held grant) plays in one process. A hang, leak at exit, bad exit or rejected launch in any shard fails the run, the problem naming its shard: it stops the other shards (a queued one leaves its queue) and the run reports the verdicts they gave, naming the shards it stopped; a failed assertion stops none. A failed assertion, an engine error or push_error() inside a test (expect one with assert_engine_error() or assert_push_error()), a test file GUT can't load, a leak at exit or a non-zero exit fails the run; the failure gives the verdict's line, then each failed test file with each failed function as <file>.<function> with its assertion and line (or why GUT ran none of it, such as its SCRIPT ERROR) and the command that replays it (godot-cli test <file>, with --test <function> when one function failed in it), and a hang, leak at exit or bad exit as exit, named beside the count of test files rather than counted as one (1 of 2 tests passed; FAIL exit: <what>); the first 10 failed files in full, --json lists them all. Each test file is a case of the run's verdict: a pass gives the verdict (how many of the test files passed, naming them) and each file's seconds, and a run in which no test ran fails NO_TESTS, unless --changed or --since reached none, which stands as nothing ran, saying why; the run's log (logs/gut.log, which holds GUT's output and the tests' own, print() and all; a sharded run's holds each shard's logs/gut-<n>.log under its name) and GUT's JUnit XML, which has each test function's seconds, stay in the job: grep picks a test's print() lines out of the log for the result. A test's scratch goes under res://.tmp/, a link to the job's scratch/ folder (a shard's to scratch/shard-<n>/ in it, so sibling shards may write the same name), which stays with the job and which the result names when a test wrote to it; user:// is the game's own user data, shared with every run and the player's saves. A test function has 30 s of wall time (the profile's tests.testBudget), from GUT starting it to its next, its before_each and after_each in it: one past it stops the run, which fails naming it as <file>.<function>, so make it faster (call what it tests with the delta it wants rather than waiting) or leave what spans seconds to a scenario. At that cap, or at the whole run's cap (CHECK_TEST_LIMIT seconds; by default 60 for one test file and 10 more for each other, a shard's by its own files), the stacks of all the hung process's threads are appended to its log (gdb, from the dev shell), it is killed with SIGSEGV, and a copy of its log is kept in .tmp/godot-cli/timeouts/: that SIGSEGV and its backtrace are godot-cli's kill, not an engine crash. A run stopped at the whole run's cap names where GUT was, and keeps the verdicts of the files GUT had finished.",
  schema: z
    .object({
      names: z
        .array(z.string())
        .default([])
        .describe(
          'The tests to run, each once: a test by its file name with or without _test.gd (player_movement) or its path under tests/, or a folder under tests/ (tests/net) for every *_test.gd under it. A name matching no test fails with NO_TESTS. Default: every test.',
        ),
      changed: z
        .boolean()
        .default(false)
        .describe(
          "With no names, run only the tests whose loads (res:// paths, uids and class_names, transitively) include a file the checkout changed (uncommitted, staged or untracked); the result's note says how many ran and why the rest did not. It sees no commit: for a branch's committed work, use since. The loads are read from the text: a res:// path a script builds (res://masks/%s.png) stands for every file under the part it spells out, and a bare res:// outside addons/ for every file; a class named in a string or comment, the main scene and the editor plug-ins load nothing, and an add-on loads none of the game's files. A path built with no res:// literal is beyond it: name the tests that load one. A change to GUT (addons/gut/), a root project file or a submodule, an added or removed .gdignore, the deletion, move or change of kind of a file a run could load (a test, or one outside hidden and .gdignore'd folders that Godot imported or loads natively), a modified .uid, a changed class_name, a change to what the autoloads load, or a merge in progress runs them all; a change Godot loads none of (a doc, a file in a .gdignore'd folder) runs none, and passes saying so. Default false.",
        ),
      grep: z
        .string()
        .min(1)
        .refine(
          (pattern) => grepPattern(pattern) !== undefined,
          'not a valid JavaScript regular expression',
        )
        .optional()
        .describe(
          "A JavaScript regular expression (one alternation for several: 'PROBE|measure'): the result gives the run's log lines it matches, in order, up to 80 with a count of the rest, whether the run passes or fails, so a test's print() output comes back without reading the log.",
        ),
      since: z
        .string()
        .optional()
        .describe(
          'A commit, branch or tag: as changed, but for every file changed since HEAD left it (from their merge base, so commits on it since add nothing), committed, staged or not, and every new one: what a branch changed, before it lands. Give names, changed or since, not two.',
        ),
      test: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Run only the test functions whose names contain this text (GUT's -gunit_test_name, which matches part of a name: test_jump runs test_jump_twice too), in those of the tests picked by names, changed or since that have one (a func test_… in the file, inner classes' too, or in a script under the project it extends, by path or class_name, transitively): test player_movement --test test_jump. The result's note says how many files ran. A name no picked file has fails NO_TESTS before any run, naming the functions they have. Not with the profile's tests.command, which runs its own tests.",
        ),
    })
    .strict(),
  positional: ['names'],
  job: true,
  readsMarkdown: false,
  needs: { disk: true, memory: true },
  exclusive: true,
  dev: true,
  handler: (ctx, input) => {
    // --changed beside names, which it never narrows, stays allowed.
    refuseNamedWith(input.names.length > 0, { since: input.since }, 'test names')
    if (input.test !== undefined && config(ctx.ws).tests.command)
      throw new ToolError(
        'INVALID_ARGUMENT',
        "--test picks GUT's test functions, and the profile's tests.command runs its own tests: run them without --test.",
      )
    const select = (now: Context) =>
      input.names.length > 0 ? undefined : selectByChange(now, input, targets.tests)
    return runTests(ctx, input.names, select, {
      grep: input.grep === undefined ? undefined : grepPattern(input.grep),
      testFunction: input.test,
    })
  },
})

define({
  name: 'merge-tests',
  description:
    "merge's own GUT step, which only godot-cli merge starts: pick the tests the commit reaches since it left base, as test --since picks them, and play them as a verdict on that commit, on its tree's files alone (pinned sources: nothing git ignores in the checkout). The checkout must hold the commit at HEAD with nothing uncommitted, before and after (HEAD_MOVED, UNCOMMITTED_CHANGES); a run merge didn't start fails NOT_PINNED. Returns the tests picked and the reason; the pass an earlier run gave the same tests on that tree, by the same engine, toolkit, CHECK_TEST_LIMIT and tests.testBudget, returns at once, reused naming its job. For a run on the checkout as it stands, use test --since.",
  schema: z
    .object({
      commit: z.string().min(1).describe('The commit to judge, which the checkout holds at HEAD.'),
      base: z.string().min(1).describe('The commit of the target the branch was merged with.'),
    })
    .strict(),
  job: true,
  needs: { disk: true, memory: true },
  exclusive: true,
  dev: true,
  handler: mergeTests,
})
