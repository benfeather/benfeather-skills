"""The live client."""

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

BASE_URL = "https://api.fleetpost.invalid/v2"


class FleetpostError(Exception):
    """The service refused a request."""


class Client:
    """Talks to the live service with an account's token."""

    def __init__(self, token: str) -> None:
        self._token = token

    def rate(self, service: str, grams: int) -> int:
        """The price of a parcel, in cents."""
        return self._get(f"/rates/{urllib.parse.quote(service)}?grams={grams}")["cents"]

    def estimate_days(self, service: str) -> int:
        """Working days from collection to delivery."""
        return self._get(f"/estimates/{urllib.parse.quote(service)}")["days"]

    def track(self, number: str) -> str:
        """A parcel's state, such as `in transit`."""
        return self._get(f"/parcels/{urllib.parse.quote(number)}")["state"]

    def _get(self, path: str) -> dict[str, Any]:
        request = urllib.request.Request(
            BASE_URL + path, headers={"Authorization": f"Bearer {self._token}"}
        )
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return json.load(response)
        except urllib.error.URLError as error:
            raise FleetpostError(f"{path}: {error.reason}") from error
