# Formal checks

A test checks the cases someone wrote. A formal check covers every case in a stated scope: every order of steps in a model, every input up to a bound, or every input. Use one where a broken promise hurts users and tests rarely reach the case that breaks it: event order, retries, state machines, parsers, unsafe code. A formal check is recorded in the project's harness (`docs/agents/verify.md`, `## Formal checks`) so the next agent can recheck a change against it.

## Add a check

1. **Choose the target from the code.** Start where Ben pointed, if he did. Otherwise pick the strongest promise in the repo whose break harms users and that tests reach least, not the easiest to verify.
2. **Let the question choose the tool**, at the lowest cost that answers it. Whether events can happen in a bad order suits a model checker over a small model of the design (TLA+ by default, in any language). Whether the code behaves for every input (memory safety, overflow, a data-structure invariant) suits a verifier that runs on the code itself. When no verifier runs on the language, test the real code with generated inputs, not a hand model of it. A property that must hold at every size, where a bound is not enough, may need a proof. Prefer a tool the repo's developers can install, and say why you chose it.
3. **Write it true to the code.** Each part of the model points to code a reviewer can open, and one indivisible step in the code is one step in the model. Names come from the repo.
4. **See it fail.** Break the code the way the property guards against (drop a check, reorder two steps) and watch the check go red. Then drop the break and confirm it returns to green, or fails only on the findings you report.
5. **Keep findings as findings.** When the current code breaks the property, report the counterexample as steps in the code's own words. Keep the property and the model as strong as the code's promise, and change product code only when Ben asks.
6. **Record it** under `## Formal checks`: the property and the harm in one plain sentence each, the files and functions it covers, its bounds and assumptions, one command that reruns it with a pinned tool version, and the **sync commit**, the commit at which you confirmed the check describes the code.

Report what you verified, the tool and why, the bounds, what it found, how to rerun it and what it leaves out. A pass covers the model or the bound, never the whole system.

## Bring a check back in line

When covered code changed without a recheck (a merge, a refactor), the check can keep passing on code that no longer exists, and that pass looks like a proof. Give each check one outcome: **in sync**, **updated**, **bug**, or **blocked** (with why). A check can be both updated and bug.

Edit only the verification: models, harnesses, properties, the harness entry.

1. **Run it as it stands** and record the result. A pass says only that the old description still holds.
2. **Read every change to covered code** from the sync commit, with its messages. Follow renamed, split and moved functions, and new code that writes the guarded state. Sort each change:
   - No effect on what the check describes: confirm against the model, not the commit message.
   - The check no longer describes the code (a step became two, a branch or path appeared, a range changed): the model must change.
   - The promise changed on purpose, with evidence in docs, tests or the commit message: the property changes, and you cite the evidence.
   - The promise may be broken, with no such evidence: a failure that follows is a bug candidate.
3. **Update from the code, not from the result.** Write the new model before rerunning. Keep the bounds unless the change makes them wrong, and report any bound you lowered.
4. **Rerun and judge.** A pass may come from a description that can no longer fail: break the new code the way the property guards against and confirm it goes red. On a failure, replay the counterexample against the real code. A step the code cannot take means the model is wrong: fix it. When every step can happen, it is a bug: name the commit that introduced it and the harm.
5. **Move the sync commit** to the commit you checked, except for a blocked check. Commit verification updates apart from any product fix.

Report each check's outcome, the commits you read, each change and its reason, the break that proved the check can still fail, each bug in plain words, and what the check still misses. When a check passed before your update and fails after it, say the old pass was on a stale description.
