# Attack the premise

A premise is what a ticket, a spec or a run of fixes takes for granted. When evidence contradicts it, or two fixes that share it fail the same gate, the premise is the suspect, not the fixes.

1. **Name it.** Write the one sentence the ticket, or every failed fix, assumed.
2. **Test it.** Find an observation that comes out differently if the premise is false, and make it. Read how the failures are distributed as well as how large they are.
3. **Follow the evidence.** When the premise falls, report the sentence and the observation to the step that wrote it. For failed fixes, look for what the failures share that the premise didn't predict: when one part always lands on the losing side, change what puts it there rather than adding a mechanism that cleans up after it.

The next fix waits until the premise is written down and tested.
