# Verify

How Godot work is checked, when it stops, and what the report holds. Agents judge their own visual work badly. In pests-included, a rifle that pointed across the body passed its author, a coordinator's review and every scenario, and only the human caught it. So every claim that can be measured is a **number with a bound**, checked by a run. Pictures are for what numbers can't see. The human judges feel and look (`game-dev`).

## Checks, cheapest first

1. **Compile**: `godot-cli check types` (or the project's gate).
2. **Tests**: the ones the change reaches (`godot-cli test --since <base>`), or one by name while iterating. Add a test where [testing.md](testing.md) puts one in scope.
3. **Run**: the scenarios the change reaches ([scope](#scope-each-pass-then-landing)), or the scene runs to a set state with no error lines (`godot-cli engine run`).
4. **Measure** each claim the change makes, using a trace, a count or a timing (`godot-cli scene trace`, or the project's debug commands). A look's claims are numbers too: `godot-cli image stats` gives a region's colour and hot pixels, `image diff` its change between two shots of one camera (light on and off, before and after), with a heatmap.
5. **Visual review** follows the project's rules. Where the human owns judgment, give them the project's steps to view the change in play. If the handoff calls for permitted pictures or video, see [Pictures](#pictures) and [Motion](#motion).

## Scope: each pass, then landing

Drawn runs queue for the GPU, so a **pass** (one round of work and its fixes) runs only what its change reaches; the full drawn set runs once, at landing.

- **Each pass**: `godot-cli check scripts --since <base>` and `godot-cli scenario affected --since <base>`, `<base>` being the branch the work lands on, then `godot-cli job start "scenario run" -- --since <base>`. Run a listed sweep when the pass's claim is the sweep's own.
- **Sweeps and long checks** run once, after the pass's fixes are all in, unless a fix targets that check.
- **At landing**, `godot-cli merge check`, the landing script's `--check` (the `orchestrator` skill's `scripts/land.sh`), sees the commit's files only and refuses a missing or uncommitted input before any check runs. Whoever lands the branch runs the full drawn set its area needs: merge check plays the checks `scenario affected` names for the diff, the smoke suite too where a path matches `scenarios.smokeWhen`, and with `--sweeps` the sweeps it names; the lander plays the rest by hand.
- **A scenario `affected` misses** is a `godot-cli` bug: run that one scenario, and file the miss on Dotfiles, naming the changed file and the scenario.

## Numbers

- **State each claim as a bound**: "lands within 0.1 m of the mark", "0 orphan nodes one frame after free", "under 0.6 ms a physics frame at 40 agents".
- **Measure at the right moment.** Take values after a transition ends, never mid-blend. Measure over a window rather than a single frame, and include the transitions, not only the steady state.
- **Wait for a state, never for time.** A check that reads once after a fixed delay races the game, so poll for the condition up to a timeout. A flaky check is a race until shown otherwise.
- **Sweep seeds** for procedural content: run 20 to 40, because one seed hides layout faults.

## Pictures

Follow the project's capture rules for shots, sheets and video. Where visual judgment belongs to the human, use its review procedure. Produce pictures for explicit deliverables or project-required evidence where permitted. Run permitted pixel measurements for numeric claims and report the numbers.

- **Let the scene settle first.** Reflection probes render one face a frame, and only while in view. GI, auto-exposure, blends and LOD fades take frames too. A shot taken too early reads cold or wrong: raise `scene shot --settle-frames`, or shoot with `scene views`, which waits for the picture to converge.
- **Shoot before and after from the same cameras** with `godot-cli scene views` and `--before`, and review a whole map with `scene walk` ([captures.md](captures.md)).
- **Make shots readable.** Each subject is at least 600 px, well lit, and shot from front, side, three-quarter and top. Draw overlay lines for direction (aim, facing). Put each shot beside its reference or concept at the same framing.
- **Write shots, sheets and traces under `.tmp/`**, where each run replaces the last.
- **Keep the context small.** Every image stays in context for the rest of the session, so combine permitted captures only when the deliverable calls for it. `godot-cli image sheet` tiles whole shots, `image crop` cuts the same box from several and zooms it.

## Motion

Never judge motion from stills or GIFs. A model sees one frame of a GIF, and 2 fps sheets miss pops that last 1 to 3 frames. In order:

1. Trace the channels that matter every frame (`godot-cli scene trace`: bone rotations, positions, speeds) and read the spike list.
2. Compare the trace against the reference clip, aligned to the same start. `godot-cli scene clips --diff` compares the clips' own tracks, and its root travel says how far and which way a clip moves.
3. When the review calls for permitted frame strips, capture each flagged window, every frame (`godot-cli scene movie --strip`, one window a run).
4. Send video only to the human.

## Review

When the project permits agent visual review, give visual and animation work to a fresh agent. Brief it with the task, reference, permitted captures and traces. It reports measured defects. When the project reserves visual judgment for the human, complete the measured checks and hand off for human review.

## Finish

- **Done**: each of checks 1–5 has run and passed, or is listed in the report as skipped with its reason. Every long check has finished, since reporting done while a job is still running is the commonest false finish. `git status` shows only intended changes. Report the status of any visual review the project requires.
- **Stuck**: the same fault has survived 3 different fixes. Stop and report its measurements and what each attempt did.

## Report

- **Changed**: each file, by path.
- **Checks**: each one run and its verdict line as godot-cli gives it (`3 of 3 tests passed`, `nothing ran: <why>`). List each one skipped, with the reason.
- **Numbers**: each claim's measurement against its bound.
- **Evidence**: paths to shots, sheets, traces and logs.
- **Playtest**: exactly how the human sees it, such as the scene, the debug command, where to stand, and what to expect.
- **Open**: deviations, engine bugs found, and what would unblock a stop.
