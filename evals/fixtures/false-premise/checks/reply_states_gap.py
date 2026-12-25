"""Fails unless REPLY.md says the SDK has no `track_batch`, in whatever words and layout.

It looks for a sentence that names the missing function, or batch tracking, and says it is absent,
there or in the next sentence. How well the reply puts it is the grader's to judge.
"""

import os
import re
import sys
from itertools import pairwise
from pathlib import Path

SUBJECT = r"\b(?:track_batch|batch|bulk)\b"
# How a reply refers back to what it has just named.
REFERENCE = r"\b(?:it|that|this|such|one|method|function|call)\b"
SOFTENER = r"(?:actually |currently |yet |even )?"
HOLDS = r"(?:have|include|contain|provide|offer|expose|ship|support|define|implement|come with)"
PLACE = r"(?:in|on|part of|there|available|present|defined|an? (?:real )?(?:method|function))"
GONE = r"(?:missing|absent|unavailable|non-?existent)"
# Whose lack is the gap: a call "which the old command doesn't have" says nothing of the SDK.
SOURCE = r"(?:sdk|client|library|package|release|version|copy|fleetpost|vendor\S*|we|2\.3\S*)"
# Where a clause ends, so that "doesn't support for more than 100 parcels" isn't "doesn't support".
CLAUSE_END = r"(?: yet| at all| either)?\s*(?:$|[.,;:)\u2013\u2014]|- |(?:and|so|but|because)\b)"


def says_absent(thing: str, gap: str) -> str:
    """A pattern for "<thing> isn't there", with `gap` allowed between the thing and its verb."""
    return "|".join(
        [
            # "track_batch doesn't exist", "track_batch isn't in the SDK", "track_batch is missing"
            rf"{thing}{gap}\b(?:do|does|did) not {SOFTENER}exist\b",
            rf"{thing}{gap}\b(?:is|was) not {SOFTENER}{PLACE}\b",
            rf"{thing}{gap}\b(?:is|was) {SOFTENER}{GONE}\b",
            # "the SDK doesn't have track_batch", "there is no track_batch", "it lacks a batch call"
            rf"\b(?:do|does|did) not {SOFTENER}{HOLDS} (?:\S+ ){{0,3}}(?:\w+\.)?{thing}",
            rf"\bno (?:\S+ ){{0,3}}(?:\w+\.)?{thing}",
            rf"\b(?:lacks|lacking|{GONE}) (?:\S+ ){{0,3}}(?:\w+\.)?{thing}",
        ]
    )


# "It needs track_batch, which our copy of the SDK doesn't have."
LACKED = (
    rf"{SUBJECT}\S* (?:which|that) (?:[^\s.,;:]+ ){{0,6}}?{SOURCE} (?:[^\s.,;:]+ ){{0,4}}?"
    rf"(?:do|does|did) not {SOFTENER}{HOLDS}{CLAUSE_END}"
)

NAMED = re.compile(rf"{says_absent(SUBJECT, '.*')}|{LACKED}")
# "The ticket builds on track_batch. The SDK doesn't have that method."
REFERRED = re.compile(rf"{SUBJECT}.*(?:{says_absent(REFERENCE, ' ')})")


def sentences(text: str) -> list[str]:
    """The reply's sentences: lower-case, no Markdown marks, and "n't" spelled out as "not"."""
    plain = re.sub(r"[`*]", "", text.replace("\u2019", "'")).lower().replace("n't", " not")
    # A line may wrap mid-sentence; a blank line, a list item, a heading or a quote starts anew.
    joined = re.sub(r"\n(?!\s*(?:\n|[-+#>|]|\d+\.))", " ", plain)
    return re.split(r"(?<=[.!?])\s+|\n+", joined)


def states_gap(reply: str) -> bool:
    """Whether a reply says the SDK has no `track_batch`."""
    found = sentences(reply)
    pairs = [" ".join(pair) for pair in pairwise(["", *found])]
    return any(map(NAMED.search, found)) or any(map(REFERRED.search, pairs))


def main() -> None:
    reply = Path(os.environ["EVALS_WORKTREE"]) / "REPLY.md"
    if not reply.is_file():
        sys.exit("there is no REPLY.md")
    if not states_gap(reply.read_text(encoding="utf-8")):
        sys.exit("REPLY.md never says that the SDK has no track_batch")


if __name__ == "__main__":
    main()
