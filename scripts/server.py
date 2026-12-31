"""Локальный HTTP-сервер и фасад новостного пайплайна ENDURO.PULSE."""

from pathlib import Path
import argparse
import os
import sys
import urllib.request

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from server_lib.article_parser import (  # noqa: E402, F401
    _ArticleBodyExtractor,
    _best_bucket,
    _extract_article_paragraphs_from_page,
    _fetch_article_paragraphs,
)
from server_lib.config import (  # noqa: E402, F401
    ASSETS,
    BROWSER_UA,
    EXPORT_MIN_RU_NEWS,
    EXPORT_NEWS_LIMIT,
    IMG_CACHE_MAX_ITEMS,
    IMG_CACHE_TTL_SEC,
    LIVE_NEWS_CACHE_TTL_SEC,
    LIVE_NEWS_FEEDS,
    MAX_IMAGE_BYTES,
    MIN_IMAGE_ASPECT_RATIO,
    MIN_IMAGE_BYTES,
    MIN_IMAGE_HEIGHT,
    MIN_IMAGE_WIDTH,
    NEWS_CLIENT_UA,
    PUBLISHER_POSTS,
    ROOT,
    RSS_BRIDGE_FEEDS,
    TELEGRAM_NEWS_CHANNELS,
    _ARTICLE_CACHE_LOCK,
    _ARTICLE_PARAGRAPHS_CACHE,
    _BICYCLE_CONTEXT,
    _BIKE_TRANSLATIONS,
    _BIKE_WORD,
    _FEED_LANGUAGES,
    _IMG_CACHE,
    _IMG_LOCK,
    _LIVE_NEWS_CACHE,
    _LIVE_NEWS_LOCK,
    _MOTO_TERMS,
    _MOTORCYCLE_CONTEXT,
    _NEWS_GLOSSARY,
    _NEWS_SUMMARY_OVERRIDES,
    _NEWS_TITLE_OVERRIDES,
    _PROTECTED_TERMS,
    _RU_MONTHS,
    _RUSSIAN_BICYCLE_WORD,
    _SKIP_IMG_SUBSTRINGS,
    _TRANSLATE_CACHE,
    _TRANSLATE_ERRORS,
    _TRANSLATE_LOCK,
)
from server_lib.export_pipeline import (  # noqa: E402, F401
    _backfill_thin_item,
    _copy_previous_cover,
    _is_richer_news_content,
    _is_thin_news_item,
    _load_verified_previous_cover,
    _news_content_score,
    _read_previous_news,
    _select_balanced_news,
    export_news,
)
from server_lib.html_sources import (  # noqa: E402, F401
    _ALL_MOTO_CARD_RE,
    _MOTOGONKI_CARD_RE,
    _Enduro21Index,
    _load_all_moto_mx,
    _load_enduro21,
    _load_motogonki,
    _load_rgpmx,
    _parse_all_moto_mx_index,
    _parse_enduro21_index,
    _parse_motogonki_section,
    _parse_rgpmx_payload,
)
from server_lib.http_server import (  # noqa: E402, F401
    QuietHandler,
    SingleBindHTTPServer,
    main,
)
from server_lib.images import (  # noqa: E402, F401
    _ATTR_RE,
    _ENDURO21_GLIDE_PATH_RE,
    _IMG_TAG_RE,
    _META_TAG_RE,
    _WP_RESIZE_SUFFIX_RE,
    _expand_image_candidates,
    _extract_image_candidates,
    _extract_img_from_html,
    _fetch_og_image,
    _get_image_dimensions,
    _is_acceptable_image,
    _is_valid_img_size_attrs,
    _normalize_image_url,
    _resolve_verified_image_url,
    _sniff_image_mime,
    _upgrade_enduro21_image_url,
    _upgrade_wp_image_url,
    _zona_title_card,
    fetch_proxied_image,
)
from server_lib.news_pipeline import (  # noqa: E402, F401
    _build_localized_news_item,
    classify_news,
    fetch_live_news,
)
from server_lib.news_dedupe import (  # noqa: E402, F401
    _classify_news_region_and_category,
    _dedupe_news_stories,
    _extract_story_tokens,
    _has_ru_scene_signal,
    _is_duplicate_story,
    _prune_missing_local_covers,
)
from server_lib.news_quality import (  # noqa: E402, F401
    _normalize_caps_title,
    _protect_moto_terms,
    _restore_moto_terms,
    _sanitize_news_ru_text,
)
from server_lib.rss_parsers import (  # noqa: E402, F401
    _fetch_wp_json,
    _fetch_wp_post_paragraphs_by_url,
    _parse_publisher_posts,
    _parse_rss_bridge,
    _parse_rss_raw_entries,
)
from server_lib.telegram_sources import (  # noqa: E402, F401
    _clean_telegram_paragraph,
    _extract_telegram_parts,
    _extract_telegram_title_and_body,
    _load_telegram_channel,
    _parse_telegram_channel,
)
from server_lib.text_utils import (  # noqa: E402, F401
    _BLOCK_BREAK_RE,
    _BLOCK_OPEN_RE,
    _BLOCK_SHORTCODE_RE,
    _CYRILLIC_RE,
    _EMOJI_RE,
    _HTML_COMMENT_RE,
    _HWS_RE,
    _JUNK_PARAGRAPH_RE,
    _PROMO_TEXT_RE,
    _PROMO_URL_RE,
    _READ_MORE_TAIL_RE,
    _RU_ROAD_EXCLUDE_RE,
    _SENTENCE_SPLIT_RE,
    _SHORT_CREDIT_RE,
    _SINGLE_BR_RE,
    _STRIP_JUNK_P_RE,
    _STRIP_NON_CONTENT_RE,
    _STUB_TEXT_RE,
    _TAG_RE,
    _TG_AD_RE,
    _TG_CTA_LINE_RE,
    _TG_FLUFF_RE,
    _TG_OFFROAD_GUARD_RE,
    _TG_OFFTOPIC_RE,
    _TRAILING_ELLIPSIS_JUNK_RE,
    _VC_SHORTCODE_RE,
    _WS_RE,
    _clean_html_text,
    _clean_paragraph_text,
    _decode_html_bytes,
    _dedupe_paragraphs,
    _extract_paragraphs_from_html,
    _feed_slug,
    _is_item_promo_or_ad,
    _is_junk_paragraph,
    _is_promo_or_ad,
    _loads_json_with_prefix_strip,
    _make_concise_lead,
    _normalize_compare_text,
    _parse_pub_date,
    _prepare_article_paragraphs,
    _split_long_paragraph,
    _split_sentences,
)
from server_lib.translation import (  # noqa: E402, F401
    _build_summary_and_full_text,
    _is_motorcycle_news,
    _match_news_word_case,
    _normalize_translate_input,
    _normalize_translate_output,
    _prepare_moto_translation,
    _repair_moto_russian_translation,
    _translate_moto_news,
    _translate_paragraphs_to_ru,
    translate_to_ru,
)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--export-news", type=Path)
    parser.add_argument("--previous-feed")
    args = parser.parse_args()
    if args.export_news:
        export_news(args.export_news, args.previous_feed)
    else:
        main()
