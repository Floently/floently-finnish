"""Supply owner-approved R12 fictional portraits without altering worker voice IDs."""
import hashlib
import json
from functools import lru_cache
from pathlib import Path

_DIGEST = "3ef241438782ea0fb1f3308c79256d5efeaf5e545c774c2fb261e5bd6846ae56"


@lru_cache(maxsize=1)
def _pictures() -> dict[str, str]:
    try:
        data = Path(__file__).with_name("r12_identities.json").read_bytes()
    except OSError:
        return {}
    if hashlib.sha256(data).hexdigest() != _DIGEST:
        return {}
    return {key: row["portrait"] for key, row in json.loads(data).items()}


def with_portraits(catalog: dict) -> dict:
    images = _pictures()
    people = catalog.get("identities")
    if not images or not isinstance(people, dict) or set(people) != set(images):
        return catalog
    if not all(isinstance(row, dict) for row in people.values()):
        return catalog
    return {
        **catalog,
        "identities": {key: {**row, "portrait": images[key]} for key, row in people.items()},
        "portrait_credit": "ObumSpeech R12 · AI-generated fictional personas. No real voice donor is depicted.",
    }
