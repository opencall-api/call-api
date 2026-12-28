"""
Path addresses: POST /ops/{path}/{version} for every operation, and
GET /ops/{path}/{version}/{arg}... for those with a `get` block.
"""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import datetime
from typing import Optional
from urllib.parse import unquote_to_bytes

from fastapi.responses import JSONResponse, Response

from .operations import OPERATIONS
from .router import handle_call

_VERSION = re.compile(r"v[1-9][0-9]*")
_BAD_ESCAPE = re.compile(r"%(?![0-9A-Fa-f]{2})")


def parse_address(raw_path: str) -> Optional[tuple[str, list[str]]]:
    """
    Split an undecoded path into an operation name and undecoded arguments.
    None when it is not an operation address (polling, chunks, other routes).
    """
    if not raw_path.startswith("/ops/"):
        return None
    segments = raw_path[len("/ops/"):].split("/")
    for i, segment in enumerate(segments):
        if i > 0 and _VERSION.fullmatch(segment):
            names = segments[:i]
            # "/ops/a.b/v1" must not become a second address for a.b:v1.
            if any(n == "" or "." in n for n in names):
                return "", segments[i + 1:]
            return f"{'.'.join(names)}:{segment}", segments[i + 1:]
    return None


def refuse(status: int, code: str, message: str, allow: Optional[str] = None) -> JSONResponse:
    headers = {"Cache-Control": "no-store"}
    if allow:
        headers["Allow"] = allow
    return JSONResponse(
        status_code=status,
        content={
            "requestId": str(uuid.uuid4()),
            "state": "error",
            "error": {"code": code, "message": message},
        },
        headers=headers,
    )


def refuse_post_arguments(entry: Optional[dict], raw_args: list[str]) -> Optional[JSONResponse]:
    if entry is None or not raw_args:
        return None
    if "get" in entry:
        return refuse(405, "METHOD_NOT_ALLOWED", "Send POST arguments in the body, not the address", "GET, HEAD")
    return refuse(400, "INVALID_REQUEST", f"{entry['op']} does not take arguments in the address")


def _is_removed(op: str) -> bool:
    sunset = OPERATIONS[op].get("sunset")
    return bool(sunset) and datetime.now() > datetime.fromisoformat(sunset)


def _etag(op: str, result: object) -> str:
    canonical = json.dumps(result, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return f'W/"sha256:{hashlib.sha256((op + canonical).encode()).hexdigest()}"'


def _matches(if_none_match: str, etag: str) -> bool:
    return if_none_match.strip() == "*" or etag[2:] in re.findall(r'"[^"]*"', if_none_match)


def handle_get(
    entry: Optional[dict],
    raw_args: list[str],
    has_query: bool,
    auth_header: Optional[str],
    if_none_match: Optional[str],
) -> Response:
    if entry is None:
        return refuse(400, "UNKNOWN_OP", "No operation at this address")
    op = entry["op"]

    if "get" not in entry and not _is_removed(op):
        if raw_args:
            return refuse(400, "INVALID_REQUEST", f"{op} does not take arguments in the address")
        return refuse(405, "METHOD_NOT_ALLOWED", f"{op} does not allow GET", "POST")

    args: dict[str, str] = {}
    if not _is_removed(op):
        names = entry["get"]["path"]
        if has_query:
            return refuse(400, "INVALID_REQUEST", "A GET operation call cannot have a query string")
        if len(raw_args) != len(names):
            return refuse(400, "INVALID_REQUEST", f"{op} takes {len(names)} argument(s) in the address")
        for name, raw in zip(names, raw_args):
            try:
                if _BAD_ESCAPE.search(raw):
                    raise ValueError(raw)
                value = unquote_to_bytes(raw).decode("utf-8")
            except ValueError:
                return refuse(400, "INVALID_REQUEST", f"'{name}' is not valid percent-encoded UTF-8")
            if value in ("", ".", ".."):
                return refuse(400, "INVALID_REQUEST", f"'{name}' cannot be empty, '.' or '..'; use POST")
            args[name] = value

    response = handle_call({"op": op, "args": args}, auth_header)
    status, body = response["status"], response["body"]
    cache = entry.get("cache", {})

    # Only a complete result may be cached. A domain error is also a 200.
    if status != 200 or body["state"] != "complete" or not cache.get("enabled"):
        return JSONResponse(status_code=status, content=body, headers={"Cache-Control": "no-store"})

    etag = _etag(op, body["result"])
    headers = {
        "Cache-Control": f"private, max-age={cache['ttl']}",
        "ETag": etag,
        "Vary": "Authorization",
    }
    if if_none_match and _matches(if_none_match, etag):
        return Response(status_code=304, headers=headers)
    return JSONResponse(status_code=200, content=body, headers=headers)
