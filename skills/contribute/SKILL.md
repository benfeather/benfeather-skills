---
name: contribute
description: Sending an issue, a comment or a pull request to a GitHub repo, ours or another project's. Load before filing, commenting or opening one.
---

Before drafting an issue, a comment or a pull request, read the rules that hold for the repo:

```sh
gh api repos/<owner>/<repo>/community/profile --jq .files
```

Issue templates kept in a folder are missing from that answer: read `.github/ISSUE_TEMPLATE/` in the repo, or in its owner's `.github` repo when the repo has none.

- **An issue** that matches an open or closed one goes up as a comment there, holding only what its thread lacks.
- **A pull request's** body gives the command a reviewer runs to check it and that command's output, pasted.
