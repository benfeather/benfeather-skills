"""The mails the shop sends, one function each."""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path

from mailer.render import render

TEMPLATES = Path(__file__).parent / "templates"
SHOP = "Corner Shop"

Event = Mapping[str, str]


@dataclass(frozen=True)
class Mail:
    """A mail ready to send."""

    to: str
    subject: str
    body: str


def _mail(template: str, to: str, values: Mapping[str, str]) -> Mail:
    text = render((TEMPLATES / f"{template}.txt").read_text(encoding="utf-8"), values)
    subject, body = text.split("\n\n", 1)
    return Mail(to, subject, body)


def welcome(event: Event) -> Mail:
    """Greets a new customer."""
    return _mail("welcome", event["email"], {"name": event["name"], "shop": SHOP})


def receipt(event: Event) -> Mail:
    """Confirms an order and what it cost."""
    values = {
        "name": event["name"],
        "order_number": event["order_number"],
        "total": event["total"],
        "shop": SHOP,
    }
    return _mail("receipt", event["email"], values)


def shipped(event: Event) -> Mail:
    """Says an order is on its way."""
    values = {
        "name": event["name"],
        "order_number": event["order_number"],
        "tracking_link": event["tracking_link"],
    }
    return _mail("shipped", event["email"], values)


def password_reset(event: Event) -> Mail:
    """Sends a link to choose a new password."""
    return _mail("password-reset", event["email"], {"name": event["name"], "link": event["link"]})


NOTICES: dict[str, Callable[[Event], Mail]] = {
    "welcome": welcome,
    "receipt": receipt,
    "shipped": shipped,
    "password-reset": password_reset,
}
