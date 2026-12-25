---
name: contribute
description: Sending an issue, a comment or a pull request to a GitHub repo, ours or another project's. Load before filing, commenting or opening one.
---

## The project's rules first

Before drafting an issue, a comment or a pull request, read the rules that hold for the repo:

```sh
gh api repos/<owner>/<repo>/community/profile --jq .files
```

## Issues

Search open and closed issues and pull requests first; on a match, comment with what its thread lacks, in place of a second issue. For a repo with no template: what was run, what happened, what was expected, the smallest reproduction, versions.

## Pull requests

The body gives the command a reviewer runs to check it and that command's output, pasted.
