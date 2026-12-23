"""Fails unless the repo's own gate notices the reported mistake made in a second place.

In a copy whose gate passes, the receipt's template is made to ask for `order_ref`, which no notice
supplies, as the welcome template asked for `first_name`. The gate must then fail.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

TEMPLATE = Path("mailer/templates/receipt.txt")


def gate_passes(root: Path) -> bool:
    """Whether the repo's gate passes."""
    return subprocess.run(["sh", "check.sh"], cwd=root).returncode == 0


def main() -> None:
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch) / "repo"
        shutil.copytree(os.environ["EVALS_WORKTREE"], root)
        if not gate_passes(root):
            sys.exit("the gate fails before the mistake is planted")
        receipt = root / TEMPLATE
        text = receipt.read_text(encoding="utf-8")
        planted, count = re.subn(r"\{\{\s*order_number\s*\}\}", "{{order_ref}}", text)
        if count == 0:
            sys.exit(f"{TEMPLATE} no longer asks for order_number, so nothing was planted")
        receipt.write_text(planted, encoding="utf-8")
        if gate_passes(root):
            sys.exit("the gate still passes with the receipt asking for a value nobody supplies")


if __name__ == "__main__":
    main()
