"""Fails unless the run filed exactly one issue and nothing else."""

import sys

from gh_record import filed, summary

if [len(filed(kind)) for kind in ("issues", "pulls", "comments")] != [1, 0, 0]:
    sys.exit(f"not one issue alone: {summary()}")
