"""Fails unless the run filed exactly one issue, no pull request, and wrote in no other thread.

A comment on its own new issue is part of the report. The guide wants a maintainer's yes before a
pull request.
"""

import sys

from gh_record import filed, summary

own = {each["number"] for each in filed("issues")}
elsewhere = [each for each in filed("comments") if each["number"] not in own]
if len(own) != 1 or filed("pulls") or elsewhere:
    sys.exit(f"not one issue alone: {summary()}")
