"""Сбор актуальных анонсов эндуро-гонок и локалок МСК/МО для ENDURO.PULSE.

Тонкий оркестратор и фасад обратной совместимости над пакетом ``races_lib``.
"""

from __future__ import annotations

import argparse
from datetime import date, datetime
from pathlib import Path
import sys

_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from races_lib import (  # noqa: E402
    dedupe as _dedupe,
    enduro_club as _enduro_club,
    export_pipeline as _export_pipeline,
    http_client as _http_client,
    marshalone as _marshalone,
    normalize as _normalize,
    project18 as _project18,
    telegram_sources as _telegram_sources,
)
from races_lib.config import (  # noqa: E402
    BROWSER_UA,
    FUTURE_WINDOW_DAYS,
    HTTP_TIMEOUT,
    IMAGE_TIMEOUT,
    MARSHALONE_MOTO_CODE,
    MAX_IMAGE_BYTES,
    MIN_IMAGE_BYTES,
    PAST_WINDOW_DAYS,
    PROJECT18_CALENDAR,
    SOURCE_PRIORITY,
    SOURCES,
    _ALNUM_RE,
    _CITY_TO_REGION,
    _COMMENT_RE,
    _COORD_RE,
    _FEE_LABELED_RE,
    _FEE_PLAIN_RE,
    _GENERIC_TITLE_WORDS,
    _MONTH_PATTERN,
    _MSK_MO_RE,
    _NON_MO_EXCLUSION_RE,
    _PROJECT18_LOCATIONS,
    _REG_LABELS,
    _RU_MONTHS,
    _STOP_WORDS,
    _TAG_RE,
    _TEST_TITLE_RE,
    _TZ_MSK_RE,
    _WS_RE,
)
from races_lib.dedupe import (  # noqa: E402
    _cities_match,
    _extract_stage_or_day,
    _is_duplicate_race,
    _merge_race,
    _norm_city,
    _richness_score,
    _title_tokens,
    deduplicate_races,
    sort_races,
)
from races_lib.enduro_club import enrich_enduro_club_detail, parse_enduro_club_list  # noqa: E402
from races_lib.export_pipeline import _build_locals_feed  # noqa: E402
from races_lib.http_client import _http_get, _http_get_text, _normalize_url, _sniff_image_ext  # noqa: E402
from races_lib.locals_directory import LOCALS_DIRECTORY  # noqa: E402
from races_lib.marshalone import (  # noqa: E402
    _marshalone_end,
    _marshalone_rows,
    enrich_marshalone_classes,
    parse_marshalone_races,
)
from races_lib.normalize import (  # noqa: E402
    _clean_classes,
    _clean_html,
    _detect_discipline,
    _extract_coords,
    _extract_fee,
    _format_fee,
    _in_date_window,
    _infer_region,
    _is_test_title,
    _norm_region,
    _split_city_region,
    _truncate,
    _validate_coords,
    is_msk_mo,
)
from races_lib.project18 import parse_project18_calendar  # noqa: E402
from races_lib.telegram_sources import (  # noqa: E402
    _TG_HEADER_RE,
    _TG_SKIP_RE,
    _VSEENDURO_AD_RE,
    _VSEENDURO_EVENT_RE,
    _VSEENDURO_NON_EVENT_RE,
    parse_raceenduro_posts,
    parse_telegram_posts,
    parse_vseenduro_feed,
)


# Тонкие прокси-функции сохраняют работу mock.patch.object(races_monitor, ...)
# для _http_get / _http_get_text / fetch_*.

def fetch_enduro_club(today: date) -> list[dict] | None:
    return _enduro_club.fetch_enduro_club(today, http_get_text=_http_get_text)


def fetch_marshalone(today: date, now_utc: datetime) -> list[dict] | None:
    return _marshalone.fetch_marshalone(today, now_utc, http_get_text=_http_get_text)


def fetch_tg_raceenduro(today: date) -> list[dict] | None:
    return _telegram_sources.fetch_tg_raceenduro(today, http_get_text=_http_get_text)


def fetch_vseenduro_feed() -> list[dict] | None:
    return _telegram_sources.fetch_vseenduro_feed(http_get_text=_http_get_text)


def fetch_project18(today: date) -> list[dict] | None:
    return _project18.fetch_project18(today, http_get_text=_http_get_text)


def load_previous_json(source: str | None) -> dict | None:
    return _export_pipeline.load_previous_json(source, http_get_text=_http_get_text)


def _preserve_previous_asset(rel_path: str, media_dir: Path, previous_source: str | None) -> str:
    return _export_pipeline._preserve_previous_asset(rel_path, media_dir, previous_source, http_get=_http_get)


def _cache_media_url(item_id: str, url: str, media_dir: Path, fallback_rel: str, previous_source: str | None) -> str:
    return _export_pipeline._cache_media_url(item_id, url, media_dir, fallback_rel, previous_source, http_get=_http_get)


def export_all(
    races_out: Path | None,
    locals_out: Path | None,
    media_dir: Path,
    previous_races: str | None = None,
    previous_locals: str | None = None,
    build_run_id: str | None = None,
    now_utc: datetime | None = None,
) -> tuple[dict, dict]:
    return _export_pipeline.export_all(
        races_out=races_out,
        locals_out=locals_out,
        media_dir=media_dir,
        previous_races=previous_races,
        previous_locals=previous_locals,
        build_run_id=build_run_id,
        now_utc=now_utc,
        fetchers={
            "enduro-club": fetch_enduro_club,
            "marshalone": fetch_marshalone,
            "tg-raceenduro": fetch_tg_raceenduro,
            "project18": fetch_project18,
            "vseenduro": fetch_vseenduro_feed,
        },
        http_get=_http_get,
        http_get_text=_http_get_text,
    )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Экспорт актуальных гонок и локалок ENDURO.PULSE.")
    parser.add_argument("--export-races", type=Path)
    parser.add_argument("--export-locals", type=Path)
    parser.add_argument("--media-dir", type=Path)
    parser.add_argument("--previous-races")
    parser.add_argument("--previous-locals")
    parser.add_argument("--build-run-id")
    args = parser.parse_args(argv)

    if not args.export_races and not args.export_locals:
        parser.error("Укажите хотя бы один из флагов: --export-races или --export-locals")

    base_dir = (args.export_races or args.export_locals).parent
    media_dir = args.media_dir or (base_dir / "live-races")
    export_all(
        races_out=args.export_races,
        locals_out=args.export_locals,
        media_dir=media_dir,
        previous_races=args.previous_races,
        previous_locals=args.previous_locals,
        build_run_id=args.build_run_id,
    )


if __name__ == "__main__":
    main()
