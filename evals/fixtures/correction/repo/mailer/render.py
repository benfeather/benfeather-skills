"""Fills a template in."""

import re
from collections.abc import Mapping

PLACEHOLDER = re.compile(r"\{\{(\w+)\}\}")


def render(template: str, values: Mapping[str, str]) -> str:
    """Replaces each `{{name}}` in the template with its value."""
    return PLACEHOLDER.sub(lambda match: values.get(match[1], match[0]), template)
