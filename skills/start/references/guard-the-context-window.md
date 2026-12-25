# Guard the context window

The main thread's context is the run's working memory: when it fills, reasoning degrades and compaction loses detail. Spend it on decisions, not payloads.

- **Delegate bulk.** A broad survey of the repo or a question for outside sources goes to a lookup delegate (the **orchestrator** skill briefs one), and a large artifact (a log, a trace, a profile, a long diff) to a delegate that reduces it. The main thread keeps their `file:line` findings and summaries.
- **Size each phase.** Cap the files and turns a phase may take before it starts, and split work that won't fit into tickets.
- **Write it down.** Decisions, findings and the next step go in a committed record (a ticket comment, a checkpoint), so a compaction or a fresh agent loses nothing.
