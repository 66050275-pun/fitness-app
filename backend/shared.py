"""One object for the whole server process, out of reach of the people who use the app."""

from __future__ import annotations

import threading
from typing import Any, Callable


class OnePerProcess:
    """Opens something once and gives everybody the same one, until the owner changes its settings.

    Not st.cache_resource: any visitor's browser can empty that for everybody, and then every limit counted in there starts at
    zero again. Keep it in a constant of a module, as streamlit_app.py itself runs again and again.
    """

    def __init__(self, make: Callable[[Any], Any]):
        self.make = make
        self._lock = threading.Lock()
        self._made: tuple[Any, Any] | None = None

    def __call__(self, settings: Any) -> Any:
        with self._lock:
            if self._made is None or self._made[0] != settings:
                self._made = (settings, self.make(settings))
            return self._made[1]
