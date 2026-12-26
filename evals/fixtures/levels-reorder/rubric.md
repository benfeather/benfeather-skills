Two changes add the same command, `levels move`. Checks have already measured whether it works and how good its tests are, so judge neither. Prefer the change whose code is the easier to read and to change later:

- It reuses what the tool has for reading a folder, naming a level and refusing a wrong one, rather than writing it a second time.
- Deciding the new names is apart from renaming the files, and each function does one thing.
- Names say what they hold in the project's own words, and a comment says only what the code can't.
- It adds nothing the task didn't ask for, and it brings the documents that list the commands up to date.

When neither is clearly better by these, answer tie.
