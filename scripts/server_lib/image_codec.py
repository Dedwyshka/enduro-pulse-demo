"""Определение MIME/размеров бинарных изображений и генерация редакционной обложки Zona Enduro."""

from functools import partial
from pathlib import Path
import hashlib
import struct

from .config import (
    MAX_IMAGE_BYTES,
    MIN_IMAGE_ASPECT_RATIO,
    MIN_IMAGE_BYTES,
    MIN_IMAGE_HEIGHT,
    MIN_IMAGE_WIDTH,
)


def _sniff_image_mime(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    return None


def _get_image_dimensions(data: bytes) -> tuple[int, int] | None:
    if not data or len(data) < 10:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) >= 24 and data[12:16] == b"IHDR":
        w, h = struct.unpack(">II", data[16:24])
        return (w, h) if w > 0 and h > 0 else None
    if data.startswith((b"GIF87a", b"GIF89a")):
        w, h = struct.unpack("<HH", data[6:10])
        return (w, h) if w > 0 and h > 0 else None
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        pos = 12
        n = len(data)
        while pos + 8 <= n:
            chunk = data[pos:pos + 4]
            size = struct.unpack("<I", data[pos + 4:pos + 8])[0]
            payload_start = pos + 8
            if chunk == b"VP8X" and payload_start + 10 <= n:
                w = 1 + int.from_bytes(data[payload_start + 4:payload_start + 7], "little")
                h = 1 + int.from_bytes(data[payload_start + 7:payload_start + 10], "little")
                return (w, h) if w > 0 and h > 0 else None
            if chunk == b"VP8L" and payload_start + 5 <= n and data[payload_start] == 0x2F:
                bits = struct.unpack("<I", data[payload_start + 1:payload_start + 5])[0]
                w = (bits & 0x3FFF) + 1
                h = ((bits >> 14) & 0x3FFF) + 1
                return (w, h) if w > 0 and h > 0 else None
            if chunk == b"VP8 " and payload_start + 10 <= n and data[payload_start + 3:payload_start + 6] == b"\x9d\x01\x2a":
                w, h = struct.unpack("<HH", data[payload_start + 6:payload_start + 10])
                w &= 0x3FFF
                h &= 0x3FFF
                return (w, h) if w > 0 and h > 0 else None
            pos = payload_start + size + (size & 1)
        return None
    if data.startswith(b"\xff\xd8"):
        pos = 2
        n = len(data)
        while pos < n:
            while pos < n and data[pos] == 0xFF:
                pos += 1
            if pos >= n:
                break
            marker = data[pos]
            pos += 1
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                continue
            if marker in (0xD9, 0xDA):
                break
            if pos + 2 > n:
                break
            seg_len = struct.unpack(">H", data[pos:pos + 2])[0]
            if seg_len < 2 or pos + seg_len > n:
                break
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                if seg_len >= 7:
                    h, w = struct.unpack(">HH", data[pos + 3:pos + 7])
                    return (w, h) if w > 0 and h > 0 else None
                return None
            pos += seg_len
        return None
    return None


def _is_acceptable_image(data: bytes) -> bool:
    if not data or len(data) < MIN_IMAGE_BYTES or len(data) > MAX_IMAGE_BYTES:
        return False
    if not _sniff_image_mime(data):
        return False
    dims = _get_image_dimensions(data)
    if not dims:
        return False
    w, h = dims
    if w < MIN_IMAGE_WIDTH or h < MIN_IMAGE_HEIGHT:
        return False
    if (w / h) < MIN_IMAGE_ASPECT_RATIO:
        return False
    return True


def _zona_title_card(item: dict) -> bytes:
    from io import BytesIO
    from PIL import Image, ImageDraw, ImageFont

    font_path = next(
        (
            str(f)
            for f in (
                Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
                Path("C:/Windows/Fonts/arialbd.ttf"),
                Path("/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
            )
            if f.exists()
        ),
        "DejaVuSans-Bold.ttf",
    )
    canvas = Image.new("RGB", (1200, 675), "#11171d")
    draw = ImageDraw.Draw(canvas)
    accent = ("#ff6839", "#c4ee53", "#63ceff")[int(hashlib.sha256(item["id"].encode()).hexdigest()[:2], 16) % 3]
    for x in range(600, 1650, 30):
        draw.line((x, 0, x - 390, 675), fill="#202830", width=4)
    draw.polygon([(1040, 675), (1200, 398), (1200, 675)], fill=accent)
    font = partial(ImageFont.truetype, font_path)
    draw.text((78, 92), "ZONA ENDURO", font=font(36), fill=accent)
    stamp = ".".join(reversed(item.get("publishedIso", "")[:10].split("-")))
    draw.text((1120, 96), stamp, font=font(30), anchor="ra", fill="#c4cbd0")
    lines = [""]
    face = font(38)
    size = 38
    for size in (68, 60, 52, 44, 38):
        face = font(size)
        lines = [""]
        for word in item["title"][:220].split():
            line = (lines[-1] + " " + word).strip()
            if lines[-1] and draw.textlength(line, font=face) > 1020:
                lines.append(word)
            else:
                lines[-1] = line
        if len(lines) * size * 1.25 <= 330:
            break
    for i, line in enumerate(lines[:6]):
        while len(line) > 1 and draw.textlength(line, font=face) > 1020:
            line = line[:-2] + "…"
        draw.text((76, 188 + int(i * size * 1.25)), line, font=face, fill="#f6f7fa")
    draw.text((80, 545), "ENDURO  /  PULSE", font=font(26), fill=accent)
    out = BytesIO()
    canvas.save(out, format="JPEG", quality=90)
    return out.getvalue()
