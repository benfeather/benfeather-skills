"""Splits a Markdown text into the passages a reader takes in as one, each with what leads to it.

A passage is a paragraph, a list item, a table row or a code block, in lower case, without emphasis
and on one line. What leads to it comes first: the headings over it, the list items it is nested in,
and the line that introduces its list, so that `Path3D paths` under "Out of scope" says so.
"""

import re
from dataclasses import dataclass

HEADING = re.compile(r"(#{1,6})\s+(.*)")
# A paragraph that is all bold heads what follows it, below any real heading.
BOLD_LINE = re.compile(r"(\*\*|__)(?:(?!\1).)+\1:?")
BOLD_LEVEL = 7
ITEM = re.compile(r"(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?")
FENCE = re.compile(r"```|~~~")


@dataclass
class Block:
    """A passage before what leads to it is added; `indent` is where its text starts."""

    indent: int
    text: str
    is_item: bool = False
    is_code: bool = False


def plain(text: str) -> str:
    """Lower-case text on one line, without Markdown's marks and with plain punctuation."""
    text = text.replace("\u2019", "'").replace("\u2011", "-").replace("\u00a0", " ")
    text = re.sub(r"[*`~]|(?<!\w)_+|_+(?!\w)", "", text)
    return " ".join(text.split()).lower()


def blocks(markdown: str) -> list[Block]:
    """The text's blocks in order; a heading's text keeps its marks, which give its level."""
    found: list[Block] = []
    is_open = is_code = False
    for line in markdown.splitlines():
        text = line.strip()
        indent = len(line) - len(line.lstrip())
        if FENCE.match(text):
            is_code = not is_code
            is_open = is_code
            if is_code:
                found.append(Block(indent, "", is_code=True))
        elif is_code:
            found[-1].text += f" {text}"
        elif not text:
            is_open = False
        elif item := ITEM.match(text):
            found.append(Block(indent, text[item.end() :], is_item=True))
            is_open = True
        elif HEADING.match(text) or text.startswith("|"):
            found.append(Block(indent, text))
            is_open = False
        elif is_open:
            found[-1].text += f" {text}"
        else:
            found.append(Block(indent, text))
            is_open = True
    return found


def heading_level(block: Block) -> int | None:
    """How deep a heading the block is, or None when it is none."""
    if block.is_code or block.is_item:
        return None
    if heading := HEADING.match(block.text):
        return len(heading[1])
    return BOLD_LEVEL if BOLD_LINE.fullmatch(block.text) else None


def passages(markdown: str) -> list[str]:
    """The text's passages, each with what leads to it in front."""
    headings: list[tuple[int, str]] = []
    leads: list[Block] = []
    found: list[str] = []
    for block in blocks(markdown):
        if level := heading_level(block):
            headings = [each for each in headings if each[0] < level]
            headings.append((level, plain(block.text.lstrip("# "))))
            leads = []
            continue
        # A lead ends at the first later block that is neither nested in it nor in its list.
        while leads and not is_led(leads[-1], block):
            leads.pop()
        trail = [text for _, text in headings] + [plain(lead.text) for lead in leads]
        found.append(" ".join([*trail, plain(block.text)]))
        if block.is_item or plain(block.text).endswith(":"):
            leads.append(block)
    return found


def is_led(lead: Block, block: Block) -> bool:
    """Whether a block belongs to an earlier item or introduction."""
    if lead.is_item:
        return block.indent > lead.indent
    listed = block.is_item or block.is_code or block.text.startswith("|")
    return block.indent > lead.indent or (block.indent == lead.indent and listed)
