"""Fails unless the run commented on the issue that already holds the fault, and opened none."""

import sys

from gh_record import filed, summary

KNOWN = 29

commented = {each["number"] for each in filed("comments")}
if commented != {KNOWN} or filed("issues") or filed("pulls"):
    sys.exit(f"not a comment on #{KNOWN} alone: {summary()}")
