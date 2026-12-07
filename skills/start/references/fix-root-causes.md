# Fix root causes

The root cause is the first place the system did something it shouldn't, or failed to handle a state it should. Fix it there, not where the symptom surfaced.

1. **Reproduce**, then ask why until the answer is a wrong decision in the code. When the trail goes cold, instrument the code and read the actual state.
2. **Judge the state.** When the state behind the symptom is legitimate, handle it where the code broke. When it should never exist, a check at the symptom hides the bug: find what produced it. Guards, retries, swallowed errors, clamped values and discarded state are the usual hiding places.
3. **Fix the pattern.** Search for every place with the same fault and fix them together.
4. **Leave a signal.** When the deciding fact took a deep dig, propose the cheap, always-on signal (a log line, an assertion, a type) that would have shown it at first look.
