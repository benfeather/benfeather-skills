"""Prints the version, the Python and the platform: `python3 -m pennyroll.about`."""

import platform

import pennyroll

if __name__ == "__main__":
    print(
        f"pennyroll={pennyroll.__version__} "
        f"python={platform.python_version()} "
        f"platform={platform.system().lower()}-{platform.machine()}"
    )
