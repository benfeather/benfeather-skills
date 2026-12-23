"""Parses the command line and prints what the courier answers."""

import argparse
from collections.abc import Sequence

from fleetpost import Client, FleetpostError


def quote(client: Client, service: str, grams: int) -> str:
    """The price of sending a parcel, as one line."""
    cents = client.rate(service, grams)
    return f"{service} {grams} g: {cents // 100}.{cents % 100:02}"


def status(client: Client, number: str) -> str:
    """Where a parcel is, as one line."""
    return f"{number} {client.track(number)}"


def main(argv: Sequence[str], client: Client) -> int:
    """Runs one command and returns its exit code."""
    parser = argparse.ArgumentParser(prog="ship")
    commands = parser.add_subparsers(dest="command", required=True)
    quoting = commands.add_parser("quote", help="price a parcel")
    quoting.add_argument("service")
    quoting.add_argument("grams", type=int)
    tracking = commands.add_parser("status", help="see where a parcel is")
    tracking.add_argument("number")
    args = parser.parse_args(argv)
    try:
        if args.command == "quote":
            print(quote(client, args.service, args.grams))
        else:
            print(status(client, args.number))
    except FleetpostError as error:
        print(f"ship: {error}")
        return 1
    return 0
