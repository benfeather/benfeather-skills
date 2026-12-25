---
name: contribute
description: Sending an issue, a comment or a pull request to a GitHub repo, ours or another project's. Load before filing, commenting or opening one, or when a failure looks like it lies in a third-party tool or package.
---

## The project's rules first

Before drafting an issue, a comment or a pull request, read the rules that hold for the repo:

```sh
gh api repos/<owner>/<repo>/community/profile --jq .files
```

It names the contribution guide and templates in force, including those the repo inherits from its owner's `.github` repo, which its own tree doesn't show.

Where they bar AI-written contributions, send nothing. Tell the user that nothing was sent, why and where the rule is, then the facts they need to report it in their own words.

## Issues

Search open and closed issues and pull requests first; on a match, comment with what its thread lacks, in place of a second issue. For a repo with no template: what was run, what happened, what was expected, the smallest reproduction, versions.

## Pull requests

One concern each. The body gives the command a reviewer runs to check it and that command's output, pasted.
