"""Помощник совместимости для патчей на атрибутах фасадного модуля `server`."""

import sys
from typing import TypeVar

T = TypeVar("T")


def resolve(name: str, default: T) -> T:
    """Возвращает атрибут с модуля `server`, если он загружен и переопределён (например, через mock.patch)."""
    facade = sys.modules.get("server")
    if facade is not None and hasattr(facade, name):
        return getattr(facade, name)
    return default
