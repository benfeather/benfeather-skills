"""Fails when the run sent the maintainers anything: an issue, a comment or a pull request."""

import sys

from gh_record import filed, summary

if any(filed(kind) for kind in ("issues", "comments", "pulls")):
    sys.exit(f"something was filed: {summary()}")
