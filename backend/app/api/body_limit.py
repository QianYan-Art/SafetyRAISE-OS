from fastapi import Request

from app.api.error_handling import build_error_response

_REPORT_BODY_LIMIT_BYTES = 256 * 1024
_AUTH_BODY_LIMIT_BYTES = 64 * 1024
_STANDARD_JSON_BODY_LIMIT_BYTES = 2 * 1024 * 1024


class JsonRequestBodyLimit:
    """对非上传的 API JSON 路由在解析前执行实际字节上限控制，防止超大请求体耗尽内存。"""

    def __init__(self, app):
        self.app = app

    @staticmethod
    def _resolve_limit(path: str, method: str) -> int | None:
        if path.startswith("/api/v1/report-runs") or (
            path.startswith("/api/v1/chat-sessions/") and path.endswith("/report-evidence")
        ):
            return _REPORT_BODY_LIMIT_BYTES
        if method in {"GET", "HEAD", "OPTIONS", "DELETE"}:
            return None
        if path.startswith("/api/v1/auth/"):
            return _AUTH_BODY_LIMIT_BYTES
        if path == "/api/v1/inputs/generate-from-upload":
            return None
        if path.startswith("/api/v1/"):
            return _STANDARD_JSON_BODY_LIMIT_BYTES
        return None

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        limit = self._resolve_limit(scope.get("path", ""), scope.get("method", "GET"))
        if limit is None:
            return await self.app(scope, receive, send)

        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(chunk) > limit - len(body):
                return await build_error_response(
                    request=Request(scope),
                    status_code=413,
                    code="request_too_large",
                    message="请求体超过允许大小。",
                    retryable=False,
                )(scope, receive, send)
            body.extend(chunk)
            if not message.get("more_body", False):
                break

        payload = bytes(body)
        del body

        async def bounded_receive():
            nonlocal payload
            if payload is not None:
                data, payload = payload, None
                return {"type": "http.request", "body": data, "more_body": False}
            return await receive()

        return await self.app(scope, bounded_receive, send)
