import re
import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from shop_monitor import catalog_offers, read_catalog, read_product


EXPECTED = (
    ("GAERNE GX-J", "107960"), ("LEATT DUAL AXIS KNEE SHIN", "135059"),
    ("LEATT DUAL AXIS PRO", "135045"), ("KINGSTONE", "P195"),
    ("BORILLI", "7 DAYS"), ("LAVR", "Ln7723"),
)


class DirectoryPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.schema_types = []

    def handle_starttag(self, tag, raw):
        attrs = dict(raw)
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
        if attrs.get("itemtype"):
            self.schema_types.append(attrs["itemtype"])


def directory_info(data):
    page = DirectoryPage()
    page.feed(data)
    print("Matching names and identifiers:", [
        [token for token in pair if token.casefold() in data.casefold()] for pair in EXPECTED
    ])
    relevant = [url for url in dict.fromkeys(page.links) if re.search(r"product|goods|market|catalog|feed|shop|товар", url, re.I)]
    print("Public catalog links:", relevant[:18])
    print("Product markup", sorted(set(page.schema_types)), "schema fields", {
        "price": len(re.findall(r'["\x27]?(?:price|priceCurrency)["\x27]?\s*(?::|>)', data, re.I)),
        "availability": len(re.findall(r'schema.org/(?:InStock|OutOfStock)|"availability"\s*:', data, re.I)),
        "jsonLd": list(dict.fromkeys(re.findall(r'"@type"\s*:\s*"([^"]+)"', data)))[:15],
    })


def inspect(url, label=None):
    try:
        request = Request(url, headers={"User-Agent": "EnduroPulse/1.0", "Accept": "text/html,*/*;q=0.1"})
        with urlopen(request, timeout=9) as response:
            data = response.read(4_000_000).decode("utf-8", errors="replace")
            print(response.status, response.geturl(), response.headers.get("content-type"))
        if label:
            result = read_product(data, url, label)
            print("Observation", result)
            return result
        if "sitemap.xml" in url:
            print("Sitemap links", re.findall(r"<loc>(.*?)</loc>", data)[:15])
        elif "rollingmoto.ru" not in url:
            directory_info(data)
    except HTTPError as error:
        body = error.read(4500).decode("utf-8", errors="replace")
        title = re.search(r"<title[^>]*>(.*?)</title>", body, flags=re.I | re.S)
        print(error.code, error.url, error.headers.get("server"), title[1].strip() if title else "")
    except (OSError, URLError) as error:
        print(url, str(error))
    return None, None


for url in (
    "https://www.rollingmoto.ru/robots.txt",
    "https://www.rollingmoto.ru/sitemap.xml",
    "https://rollingmoto.ru/catalog/",
    "https://tapki.com/ru/branch/1312918914",
    "https://rythm.yandex.ru/profile/%40Rollingmoto_Official",
):
    inspect(url)

catalog = read_catalog(Path("assets/shop-catalog.js").read_text(encoding="utf-8"))
observations = [
    inspect(offer["url"], key[1])
    for key, offer in catalog_offers(catalog)
    if offer["store"] == "Rolling Moto"
]
confirmed = sum(price is not None and stock is not None for price, stock in observations)
print(f"Completed observations: {confirmed}/{len(observations)}")
