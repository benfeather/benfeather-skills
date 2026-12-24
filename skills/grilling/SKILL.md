---
name: grilling
description: Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases.
---

Interview the user relentlessly until you reach a shared understanding: a **destination** and its **claims**, confirmed by the user. Map the way there as a **design tree**: every decision branches into the decisions that hang off it.

Finding _facts_ is your job, never the user's. Before the first round, survey the code, docs and earlier specs the idea touches, so no round asks what is already written down. When a frontier question needs a fact from the environment (filesystem, tools, etc.), find it before you ask, through a delegate when it takes a broad survey or outside sources. The _decisions_ are the user's: put each to them and wait.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question, give your recommended answer, and word the question so "yes" accepts it. Then wait for the user's answers before the next round.

Format a round like so:

```
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>

---

❓ **Q2** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>
```

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. A question whose answer depends on another still open in this round belongs to a _later_ round.

When the frontier is empty (every branch visited, every fact looked up, nothing left silently assumed) or holds only questions the user has deferred, the last round puts the destination and claims to the user, worded so "yes" confirms them, and lists those questions as **fog**: raised and not settled. The destination is what is true when the work is done, in a sentence or two. A claim is a sentence the user would recognise, with how it will be observed.

The session is done on that yes: act on nothing before it. Then hand what is decided and what is in fog to the skill that called this one, or else to **to-spec**.
