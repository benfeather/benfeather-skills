---
name: contribute
description: Sending an issue, a comment or a pull request to a GitHub repo, ours or another project's. Load before filing, commenting or opening one.
---

Before drafting an issue, a comment or a pull request, read the repo's contribution guidelines and follow them:

```sh
gh api repos/<owner>/<repo>/community/profile --jq .files
```

Then read `.github/ISSUE_TEMPLATE/`, in the repo or else in its owner's `.github` repo.

Rules on AI-written contributions are part of the guidelines. Where they forbid them, send nothing and tell the user what the rule says and where it is. Where they ask for disclosure, give it.

- **An issue** that matches an open or closed one goes up as a comment there, holding only what its thread lacks. A new one follows the repo's template or guide, or [our template](assets/issue.md) when the repo has neither.
- **A pull request** follows the repo's template, or [ours](assets/pull-request.md) when it has none. Its body gives the command a reviewer runs to check it and that command's output, pasted.
