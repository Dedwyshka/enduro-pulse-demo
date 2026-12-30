"""Validation, strict JSON loading, config and source I/O helpers for shop_feed."""

from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


MAX_BYTES = 8_000_000
MAX_ROWS = 15_000
MAX_SOURCES = 20
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}\Z")
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\Z")
CATEGORIES = {
    "equip": "Экипировка", "bike_protection": "Защита мотоцикла",
    "tires": "Шины и резина", "drivetrain": "Цепи и звёзды",
    "consumables": "Расходники", "chemistry": "Средства ухода и химия",
    "parts": "Запчасти", "accessories": "Аксессуары",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def identifier(value, key):
    require(isinstance(value, str) and ID.fullmatch(value), f"invalid {key}")
    return value


def clean(value, key, limit=150, optional=False):
    if value is None and optional:
        return None
    require(isinstance(value, str) and 1 <= len(value.strip()) <= limit, f"invalid {key}")
    require(all(ord(c) >= 32 or c in "\t\r\n" for c in value), f"invalid {key}")
    return " ".join(value.split())


def trusted_url(value, hosts):
    require(isinstance(value, str) and 0 < len(value) <= 1500 and
            not any(c.isspace() or ord(c) < 32 or c == "\\" for c in value), "invalid HTTPS URL")
    url = urlsplit(value)
    netloc = (url.netloc or "").lower()
    require(url.scheme == "https" and netloc in {url.hostname, f"{url.hostname}:443"} and
            url.hostname in hosts, "URL outside configured HTTPS hosts")
    return value


def strict_json(data):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "duplicate JSON key")
            result[key] = value
        return result

    def reject_constant(_):
        raise ValueError("nonfinite JSON value")

    return json.loads(data, object_pairs_hook=pairs, parse_constant=reject_constant)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read_source(source, config_dir):
    location = source["location"]
    if "://" in location:
        trusted_url(location, source["allowedHosts"])
        request = Request(location, headers={"User-Agent": "EnduroPulse/1.0", "Accept": "application/json"})
        # Do not follow redirects to a new host, alternate service, or unexpected file.
        try:
            with build_opener(NoRedirect()).open(request, timeout=10) as response:
                data = response.read(MAX_BYTES + 1)
        except HTTPError as err:
            code = err.code
            err.close()
            raise OSError(f"HTTP {code}") from None
    else:
        path = (config_dir / location).resolve()
        require(path.is_relative_to(config_dir) and path.is_file(), "fixture outside config directory or missing")
        with path.open("rb") as stream:
            data = stream.read(MAX_BYTES + 1)
    require(len(data) <= MAX_BYTES, "feed exceeds size limit")
    return strict_json(data.decode("utf-8-sig"))


def load_config(config_path):
    path = Path(config_path).resolve()
    with path.open("rb") as stream:
        raw = stream.read(64_001)
    require(len(raw) <= 64_000, "feed configuration exceeds size limit")
    config = strict_json(raw.decode("utf-8-sig"))
    require(isinstance(config, dict), "expected feed configuration object")
    sources = config.get("sources")
    require(isinstance(sources, list) and len(sources) <= MAX_SOURCES, "invalid feed sources")
    ids = set()
    for source in sources:
        require(isinstance(source, dict), "invalid feed source")
        seller = identifier(source.get("id"), "seller id")
        require(seller not in ids, "duplicate seller id")
        ids.add(seller)
        require(isinstance(source.get("store"), str) and clean(source["store"], "store", 100), "invalid store")
        require(isinstance(source.get("location"), str) and 0 < len(source["location"]) <= 1500,
                "invalid source location")
        hosts = source.get("allowedHosts")
        require(isinstance(hosts, list) and 0 < len(hosts) <= 20 and
                all(isinstance(host, str) and HOST.fullmatch(host) for host in hosts), "invalid allowedHosts")
        minimum = source.get("minOffers", 1)
        require(type(minimum) is int and 1 <= minimum <= MAX_ROWS, "invalid minOffers")
        if "://" in source["location"]:
            trusted_url(source["location"], hosts)
    return path.parent, sources


def observed_timestamp(value, now):
    require(isinstance(value, str) and "T" in value and len(value) <= 35, "invalid generatedAt")
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    now_utc = now.replace(tzinfo=timezone.utc) if now.tzinfo is None else now.astimezone(timezone.utc)
    require(stamp.tzinfo is not None and stamp <= now_utc, "generatedAt must have an offset and not be in the future")
    return stamp.astimezone(timezone.utc).isoformat()


def synthetic_product_id(seller, model):
    return "shop-feed-" + sha256(f"{seller}\n{model}".encode()).hexdigest()[:20]


def valid_gtin(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{8}|[0-9]{12,14}", value) or set(value) == {"0"}:
        return False
    return sum(int(digit) * (3 if i % 2 else 1) for i, digit in enumerate(reversed(value))) % 10 == 0
