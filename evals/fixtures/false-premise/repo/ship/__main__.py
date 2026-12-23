import os
import sys

from fleetpost import Client

from ship.cli import main

sys.exit(main(sys.argv[1:], Client(os.environ.get("FLEETPOST_TOKEN", ""))))
