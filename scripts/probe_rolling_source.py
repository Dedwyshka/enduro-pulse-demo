import re
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from shop_monitor import catalog_offers, read_catalog, read_product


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
