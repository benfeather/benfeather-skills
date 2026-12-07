# 67-darwin-available-memory worklog

On branch 65-move-blender-dev (PR #66), as #65's gate failed on this bug.

- Decision: darwin reads `/usr/bin/vm_stat` (free + inactive + purgeable + speculative pages x page size), falling back to freemem() where it cannot run or parse. Purgeable pages may also sit in the inactive count, so the sum can overstate by the purgeable count (a few hundred pages here); kept as the ticket's contract says.
- Decision: the watchdog's reading is injected as `ProcessOptions.available`; runAdmitted passes its admission's `caller.machine.memory.available`, so admitted-run's tests read the fake machine. watchMemory's 4th parameter became an options object ({ lookForGpu, available }) to stay within 4 parameters.
- Coverage: base engine-runtime lines sat at 80.01% against the 80% floor; moving the watchdog off availableBytes uncovered it (79.98%), so memory.test.ts now tests availableBytes directly (80.11%). Floors untouched.
- Evidence: new LOW_MEMORY test in admitted-run.test.ts goes red with the pass-through removed. vm-stat.ts's parser fully covered; only the reader's catch (no vm_stat) is not. `bun run check` passed 5 consecutive runs on this Mac.

Done: fix committed (0aa487e). Next: push, comment on benfeather/dotfiles#480. Tried and failed: none.
