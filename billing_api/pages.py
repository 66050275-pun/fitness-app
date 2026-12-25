"""How the service's pages look. Plain HTML: no script, nothing from another address, and a policy that allows neither."""
from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
from html import escape

from fastapi import Request
from fastapi.responses import HTMLResponse

from .texts import LANGUAGES, MONTHS, say

BANGKOK = timezone(timedelta(hours=7))
STYLE = """
:root{color-scheme:light dark;--text:#10241b;--muted:#4b6257;--page:#effdf4;--card:#fff;--line:#c9ddd1;--main:#0b6b43;--on-main:#fff;--bad:#a3261d}
@media(prefers-color-scheme:dark){:root{--text:#e6f4ec;--muted:#a9c2b5;--page:#121e19;--card:#1b2a23;--line:#345144;--main:#7ee2ab;--on-main:#06291a;--bad:#ffb4ab}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--text);font:17px/1.6 system-ui,sans-serif}
main{max-width:40rem;margin:0 auto;padding:1.5rem 1rem 3rem}
header{display:flex;justify-content:space-between;align-items:center;gap:1rem;font-weight:700}
h1{font-size:1.5rem;line-height:1.3}
section{background:var(--card);border:1px solid var(--line);border-radius:1.25rem;padding:1.25rem;margin:1rem 0}
section>:first-child{margin-top:0}section>:last-child{margin-bottom:0}
a{color:var(--main)}
nav{display:flex;flex-wrap:wrap;gap:0 1.25rem}
nav a,header a{display:inline-flex;align-items:center;min-height:44px}
.code{font-size:2.5rem;font-weight:800;letter-spacing:.2em;text-align:center;user-select:all;margin:1rem 0}
.bad{color:var(--bad);font-weight:700}
.muted{color:var(--muted)}
label{display:block;font-weight:700;margin-bottom:.5rem}
input{width:100%;min-height:48px;padding:.5rem .9rem;font:inherit;color:inherit;background:var(--page);border:1px solid var(--muted);border-radius:.9rem}
button,.button{display:flex;width:100%;min-height:48px;margin:1rem 0;padding:.6rem 1rem;align-items:center;justify-content:center;font:inherit;font-weight:700;text-decoration:none;color:var(--on-main);background:var(--main);border:0;border-radius:.9rem;cursor:pointer}
button.bad{color:#fff;background:#a3261d}
:focus-visible{outline:3px solid var(--main);outline-offset:2px}
table{width:100%;border-collapse:collapse;font-size:.95rem}
th,td{text-align:left;vertical-align:top;padding:.6rem .5rem;border-bottom:1px solid var(--line)}
@media(max-width:34rem){thead{display:none}td{display:block;border:0;padding:.2rem 0}td::before{content:attr(data-column) ": ";color:var(--muted)}td:first-child{font-weight:700}td:last-child{border-bottom:1px solid var(--line);padding-bottom:.8rem;margin-bottom:.8rem}}
""".strip()
POLICY = ("default-src 'none'; style-src 'sha256-" + base64.b64encode(hashlib.sha256(STYLE.encode()).digest()).decode()
          + "'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
# With "no-referrer" the browser would send our own forms without their origin, and web.py wants to see it.
HEADERS = {"Content-Security-Policy": POLICY, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "no-store"}


def language_of(request: Request) -> str:
    asked = request.query_params.get("lang")
    if asked in LANGUAGES:
        return asked
    for part in request.headers.get("accept-language", "").split(","):
        if (wanted := part.strip()[:2].lower()) in LANGUAGES:
            return wanted
    return "th"


def page(language: str, title: str, *parts: str, path: str | None = None, status: int = 200) -> HTMLResponse:
    """`parts` are HTML. `path` is where the same page can be seen in the other language."""
    other = {"th": ("en", "English"), "en": ("th", "ภาษาไทย")}[language]
    switch = f'<a href="{path}?lang={other[0]}" hreflang="{other[0]}">{other[1]}</a>' if path else ""
    links = "".join(f'<a href="{address}?lang={language}">{say(name, language)}</a>' for address, name in
                    (("/", "home"), ("/privacy", "privacy"), ("/account/delete", "delete")) if address != path)
    return HTMLResponse(f'<!doctype html><html lang="{language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                        f'<title>{say(title, language)} · NutriAI</title><style>{STYLE}</style></head><body><main><header><span>NutriAI</span>{switch}</header>'
                        f'<h1>{say(title, language)}</h1>{"".join(parts)}<nav>{links}</nav></main></body></html>', status, HEADERS)


def card(*parts: str) -> str:
    return f"<section>{''.join(parts)}</section>"


def text(name: str, language: str, kind: str = "", **values: object) -> str:
    """One paragraph. The values are escaped, because an address may hold & or '."""
    return f"<p{f' class={chr(34)}{kind}{chr(34)}' if kind else ''}>{escape(say(name, language, **values), quote=True)}</p>"


def form(path: str, language: str, button: str, *fields: str, kind: str = "") -> str:
    return (f'<form method="post" action="{path}?lang={language}">{"".join(fields)}'
            f'<button{f" class={chr(34)}{kind}{chr(34)}" if kind else ""}>{say(button, language)}</button></form>')


def field(name: str, label: str, language: str, attributes: str) -> str:
    return f'<label for="{name}">{say(label, language)}</label><input id="{name}" name="{name}" required {attributes}>'


def button(address: str, label: str, language: str) -> str:
    return f'<a class="button" href="{address}?lang={language}">{say(label, language)}</a>'


def table(rows: tuple[tuple[str, ...], ...]) -> str:
    """On a narrow screen every cell stands under the other one, so it carries the name of its column."""
    head, *body = rows
    line = "".join(f"<th>{escape(cell)}</th>" for cell in head)
    return f"<table><thead><tr>{line}</tr></thead><tbody>" + "".join(
        "<tr>" + "".join(f'<td data-column="{escape(column)}">{escape(cell)}</td>' for column, cell in zip(head, row)) + "</tr>" for row in body) + "</tbody></table>"


def date(moment: datetime, language: str) -> str:
    day = moment.astimezone(BANGKOK)
    return f"{day.day} {MONTHS[language][day.month - 1]} {day.year + (543 if language == 'th' else 0)}"
