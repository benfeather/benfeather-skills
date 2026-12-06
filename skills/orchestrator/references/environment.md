# Environment issues

An environment issue is a problem in the tooling around the work rather than the work itself: a flaky or slow check, a broken script, a missing dependency, a tool that answers wrongly. Left alone, every later agent hits it again, so each one a report names is filed and fixed during the run.

## File it

Search the open environment issues first, and comment new evidence on a match rather than filing it twice.

- **With a tracker**: an issue labelled `environment`, made if the label is missing.
- **Without one**: `.agents/environment/<slug>.md`, committed to the base.

Either way it holds the symptom (the command and its output), the cause if known, the workaround, and its status. One tagged `upstream?` is also taken upstream by the `upstream-bug` skill; its issue link joins the workaround. The first time you file one in a project, add this line to its AGENTS.md: "Before working around a tool failure, check the environment issues: <the label, or `.agents/environment/`>."

## Fix it

At once, beside the running tasks: a fix is a task like any other, with its own worktree and worker, briefed with the issue.

- **Agents can fix it alone**: land it as usual, then comment the commit on the issue and close it, or set the file's status to fixed.
- **It needs the user** (credentials, `sudo`, a paid service, a judgement call): label it with the triage `ready-for-human` label, open a pull request for the fix if one is ready, and tell the user. After the user merges it, fast-forward the main checkout's base.

Relaunch fresh the workers it blocked once the fix lands. Name every issue still open, with the fix you propose, in the run's final report.
