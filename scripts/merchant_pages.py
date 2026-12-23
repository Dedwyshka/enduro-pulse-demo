"""Один последовательный проход по публичным страницам одного продавца."""
from http.client import HTTPException
import re
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

AGENT = "EnduroPulse"
MIN_PAUSE = 3
STORE_SECONDS = 180
PROTECTION = re.compile(r"(?:проверк[аи] браузера|проверяем ваш браузер|verify you are human|just a moment\.\.\.|<title[^>]*>[^<]*captcha)", re.I)


class SkippedPage(Exception):
    """Запрос не выполнялся. Нельзя менять даже время попытки конкретной карточки."""


class MerchantPages:
    def __init__(self, fetch):
        self.fetch = fetch
        self.rules = {}
        self.ready = 0
        self.until = time.monotonic() + STORE_SECONDS
        self.stopped = None
        self.last_url = None
        self.page_error = None
        self.last_result = None
        self.failures = 0
        self.requests = 0
        self.reasons = set()

    def _skip(self, reason, stop=False):
        self.reasons.add(reason)
        if stop:
            self.stopped = reason
        raise SkippedPage(reason)

    def _policy(self, address):
        host = address.netloc
        if host in self.rules:
            return self.rules[host]
        url = "https://" + host + "/robots.txt"
        try:
            text, final = self.fetch(url, 512_000)
            if final != url or re.search(r"<(?:html|!doctype|title)\b",text,re.I) or PROTECTION.search(text):
                self._skip("Не удалось проверить правила магазина", True)
        except HTTPError as error:
            if error.code not in (404,410):
                self._skip("Правила временно недоступны", True)
            text = ""
        except (OSError,ValueError,HTTPException):
            self._skip("Правила временно недоступны", True)
        rules = RobotFileParser()
        rules.parse(text.lstrip("\ufeff").splitlines())
        self.rules[host] = rules
        return rules

    def get(self, url):
        if self.last_url == url:
            return self.last_result
        if self.stopped:
            self._skip(self.stopped)
        address = urlsplit(url)
        if address.scheme != "https" or not address.hostname or address.username is not None or address.port not in (443,None):
            self._skip("Адрес карточки не подходит")
        policy = self._policy(address)
        if not policy.can_fetch(AGENT, url):
            self._skip("Путь исключён правилами магазина")
        rate = policy.request_rate(AGENT)
        delay = max(MIN_PAUSE, policy.crawl_delay(AGENT) or 0, rate.seconds / max(1,rate.requests) if rate else 0)
        now = time.monotonic()
        if max(now,self.ready) >= self.until:
            self._skip("Достигнут предел времени для магазина", True)
        if self.ready > now:
            time.sleep(self.ready - now)
        self.requests += 1
        self.last_url, self.last_result = url, ("","")
        self.page_error = None
        try:
            html, final = self.fetch(url)
            if not html.strip():
                self.reasons.add("Пустой ответ")
                self.failures += 1
            elif PROTECTION.search(html[:30000]):
                self.stopped = "Страница проверки браузера"
                self.reasons.add(self.stopped)
            else:
                self.last_result = html, final
                self.failures = 0
        except HTTPError as error:
            reason = "HTTP " + str(error.code)
            self.reasons.add(reason)
            if error.code in (404,410) and error.geturl() == url:
                self.page_error = error.code
                self.failures = 0
            if error.code in (401,403,429):
                self.stopped = reason
            elif error.code >= 500:
                self.failures += 1
        except (OSError,ValueError,HTTPException) as error:
            self.reasons.add(type(error).__name__)
            self.failures += 1
        finally:
            self.ready = time.monotonic() + delay
        if self.failures >= 2:
            self.stopped = "Два сбоя источника подряд"
            self.reasons.add(self.stopped)
        return self.last_result
