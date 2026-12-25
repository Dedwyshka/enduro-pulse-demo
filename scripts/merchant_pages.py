"""Один последовательный проход по публичным страницам одного продавца."""
from http.client import HTTPException
import math
import re
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit

AGENT = "EnduroPulse"
MIN_PAUSE = 3
STORE_SECONDS = 260
PROTECTION = re.compile(r"(?:проверк[аи] браузера|проверяем ваш браузер|verify you are human|just a moment\.\.\.|<title[^>]*>[^<]*captcha)", re.I)


def _compile_robots_rule(pattern):
    """Compile an RFC 9309 robots.txt path pattern while preserving trailing '?'."""
    normalized = re.sub(r"\*{2,}", "*", pattern)
    end_anchor = normalized.endswith("$")
    if end_anchor:
        normalized = normalized[:-1]
    if not normalized or (not normalized.startswith("/") and not normalized.startswith("*")):
        return None
    parts = [re.escape(part) for part in normalized.split("*")]
    regex = "^" + ".*".join(parts) + ("$" if end_anchor else "")
    return re.compile(regex)


class RobotsPolicy:
    """RFC 9309-compatible robots.txt evaluator immune to Python 3.12 urlparse('/?') bug."""

    def __init__(self, text=""):
        self.groups = []
        self._parse(text)

    def _parse(self, text):
        agents = []
        rules = []
        delay = None
        req_rate = None
        seen_directive = False

        def flush():
            nonlocal agents, rules, delay, req_rate, seen_directive
            if agents:
                self.groups.append({
                    "agents": [a.lower() for a in agents],
                    "rules": rules,
                    "delay": delay,
                    "rate": req_rate,
                })
            agents, rules, delay, req_rate, seen_directive = [], [], None, None, False

        for raw in text.lstrip("\ufeff").splitlines():
            line = raw.split("#", 1)[0].strip()
            if not line or ":" not in line:
                continue
            field, value = line.split(":", 1)
            field = field.strip().lower()
            value = value.strip()
            if field == "user-agent":
                if seen_directive:
                    flush()
                if value:
                    agents.append(value)
            elif field in ("allow", "disallow"):
                if not agents:
                    continue
                seen_directive = True
                if not value:
                    # Empty Disallow means allow all (no restriction to add).
                    continue
                compiled = _compile_robots_rule(value)
                if compiled is not None:
                    rules.append((value, compiled, field == "allow"))
            elif field == "crawl-delay":
                if not agents:
                    continue
                seen_directive = True
                try:
                    parsed = float(value)
                    if math.isfinite(parsed) and 0 <= parsed <= 60:
                        delay = parsed
                except ValueError:
                    pass
            elif field == "request-rate":
                if not agents:
                    continue
                seen_directive = True
                parts = value.split("/")
                if len(parts) == 2 and parts[0].strip().isdecimal() and parts[1].strip().isdecimal():
                    reqs, secs = int(parts[0].strip()), int(parts[1].strip())
                    if reqs > 0 and secs > 0:
                        req_rate = (reqs, secs)
        flush()

    def _select_groups(self, useragent):
        token = useragent.lower()
        specific = []
        best_len = 0
        for group in self.groups:
            matched_len = max((len(a) for a in group["agents"] if a != "*" and a in token), default=0)
            if matched_len > best_len:
                best_len = matched_len
                specific = [group]
            elif matched_len and matched_len == best_len:
                specific.append(group)
        if specific:
            return specific
        return [group for group in self.groups if "*" in group["agents"]]

    def can_fetch(self, useragent, url):
        groups = self._select_groups(useragent)
        if not groups:
            return True
        parsed = urlsplit(url)
        target = parsed.path or "/"
        raw_no_frag = url.split("#", 1)[0]
        if parsed.query:
            target += "?" + parsed.query
        elif raw_no_frag.endswith("?"):
            target += "?"
        if target == "/robots.txt":
            return True
        best = None
        for group in groups:
            for pattern, matcher, allow in group["rules"]:
                if matcher.match(target):
                    score = (len(pattern), 1 if allow else 0)
                    if best is None or score > best[0]:
                        best = (score, allow)
        return True if best is None else best[1]

    def crawl_delay(self, useragent):
        delays = [g["delay"] for g in self._select_groups(useragent) if g["delay"] is not None]
        return max(delays) if delays else None

    def request_rate(self, useragent):
        rates = [g["rate"] for g in self._select_groups(useragent) if g["rate"] is not None]
        if not rates:
            return None
        return max(rates, key=lambda r: r[1] / r[0])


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
        self.issue_codes = set()

    def _skip(self, reason, stop=False, code=None):
        self.reasons.add(reason)
        if code:
            self.issue_codes.add(code)
        if stop:
            self.stopped = reason
        raise SkippedPage(reason)

    def _policy(self, address):
        host = (address.hostname or "").lower()
        if host in self.rules:
            return self.rules[host]
        url = "https://" + host + "/robots.txt"
        try:
            text, final = self.fetch(url, 512_000)
            if PROTECTION.search(text):
                self._skip("Не удалось проверить правила магазина", True, "blocked_by_antibot")
            if final != url or re.search(r"<(?:html|!doctype|title)\b", text, re.I):
                self._skip("Не удалось проверить правила магазина", True, "rules_unavailable")
        except HTTPError as error:
            code = error.code
            error.close()
            if code in (401, 403, 429):
                self._skip("Правила недоступны (HTTP " + str(code) + ")", True, "blocked_by_antibot")
            if code not in (404, 410):
                self._skip("Правила временно недоступны", True, "rules_unavailable")
            text = ""
        except TimeoutError:
            self._skip("Правила временно недоступны", True, "timeout")
        except (OSError, ValueError, HTTPException):
            self._skip("Правила временно недоступны", True, "rules_unavailable")
        rules = RobotsPolicy(text)
        self.rules[host] = rules
        return rules

    def get(self, url):
        if self.last_url == url:
            return self.last_result
        if self.stopped:
            self._skip(self.stopped)
        try:
            address = urlsplit(url)
            port = address.port
        except ValueError:
            self._skip("Адрес карточки не подходит")
        if address.scheme != "https" or not address.hostname or address.username is not None or port not in (443, None):
            self._skip("Адрес карточки не подходит")
        policy = self._policy(address)
        if not policy.can_fetch(AGENT, url):
            self._skip("Путь исключён правилами магазина", code="blocked_by_robots")
        rate = policy.request_rate(AGENT)
        delay = max(MIN_PAUSE, policy.crawl_delay(AGENT) or 0, rate[1] / max(1, rate[0]) if rate else 0)
        now = time.monotonic()
        if max(now, self.ready) >= self.until:
            self._skip("Достигнут предел времени для магазина", True, "store_time_limit")
        if self.ready > now:
            time.sleep(self.ready - now)
        self.requests += 1
        self.last_url, self.last_result = url, ("", "")
        self.page_error = None
        try:
            html, final = self.fetch(url)
            if not html.strip():
                self.reasons.add("Пустой ответ")
                self.issue_codes.add("source_error")
                self.failures += 1
            elif PROTECTION.search(html[:30000]):
                self.stopped = "Страница проверки браузера"
                self.reasons.add(self.stopped)
                self.issue_codes.add("blocked_by_antibot")
            else:
                self.last_result = html, final
                self.failures = 0
        except HTTPError as error:
            code = error.code
            error_url = error.geturl()
            error.close()
            reason = "HTTP " + str(code)
            self.reasons.add(reason)
            if code in (404, 410) and error_url == url:
                self.page_error = code
                self.failures = 0
            if code in (401, 403, 429):
                self.stopped = reason
                self.issue_codes.add("blocked_by_antibot")
            elif code >= 500:
                self.issue_codes.add("source_error")
                self.failures += 1
        except TimeoutError as error:
            self.reasons.add(type(error).__name__)
            self.issue_codes.add("timeout")
            self.failures += 1
        except (OSError, ValueError, HTTPException) as error:
            self.reasons.add(type(error).__name__)
            self.issue_codes.add("source_error")
            self.failures += 1
        finally:
            self.ready = time.monotonic() + delay
        if self.failures >= 2:
            self.stopped = "Два сбоя источника подряд"
            self.reasons.add(self.stopped)
            self.issue_codes.add("source_error")
        return self.last_result
