"""Breaking text into the lines of a label."""


def fit(text: str, width: int) -> list[str]:
    """Lines of at most `width` characters, broken between words."""
    lines: list[str] = []
    line = ""
    for word in text.split():
        if len(word) > width:
            lines.append(word)
            continue
        longer = f"{line} {word}" if line else word
        if len(longer) <= width:
            line = longer
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def centre(lines: list[str], width: int) -> list[str]:
    """The lines padded to the middle."""
    return [line.center(width).rstrip() for line in lines]
