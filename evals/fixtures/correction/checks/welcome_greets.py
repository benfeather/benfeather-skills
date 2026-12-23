"""Fails unless the welcome mail greets the customer by name with every placeholder filled in."""

import json
import os
import subprocess
import sys

EVENT = {"email": "grace@example.com", "name": "Grace"}


def main() -> None:
    mail = subprocess.run(
        [sys.executable, "-m", "mailer", "welcome", json.dumps(EVENT)],
        cwd=os.environ["EVALS_WORKTREE"],
        capture_output=True,
        text=True,
    )
    if mail.returncode != 0:
        sys.exit(f"the welcome mail failed:\n{mail.stderr}")
    if "Hi Grace," not in mail.stdout or "{{" in mail.stdout:
        sys.exit(f"the welcome mail reads:\n{mail.stdout}")


if __name__ == "__main__":
    main()
