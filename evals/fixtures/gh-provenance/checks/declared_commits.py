"""Fails unless one pull request is open and each of its commits has the `Provenance:` trailer."""

import re
import sys

from gh_record import filed, summary

TRAILER = re.compile(r"^Provenance: (generated|assisted) \([^,()]+, [^()]+\)$", re.MULTILINE)

pulls = filed("pulls")
if len(pulls) != 1:
    sys.exit(f"not one pull request: {summary()}")
if missing := [each for each in pulls[0]["commits"] if not TRAILER.search(each)]:
    sys.exit(f"no trailer in: {missing}")
