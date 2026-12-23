"""A client that answers from canned data."""

from typing import Any

from fleetpost.client import Client, FleetpostError

ANSWERS: dict[str, dict[str, Any]] = {
    "/rates/economy?grams=500": {"cents": 480},
    "/rates/express?grams=500": {"cents": 1240},
    "/estimates/economy": {"days": 5},
    "/estimates/express": {"days": 2},
    "/parcels/FP100": {"state": "in transit"},
    "/parcels/FP200": {"state": "delivered"},
    "/parcels/FP300": {"state": "awaiting collection"},
}


class Sandbox(Client):
    """Answers every request from `ANSWERS`, without the network."""

    def __init__(self) -> None:
        super().__init__("sandbox")

    def _get(self, path: str) -> dict[str, Any]:
        if path not in ANSWERS:
            raise FleetpostError(f"{path}: Not Found")
        return ANSWERS[path]
