import asyncio

from app.api.body_limit import JsonRequestBodyLimit


def test_concurrent_chunked_bodies_at_limit_over_limit_and_disconnect():
    """同一中间件处理并发请求，断开或超限不能把不完整请求交给路由。"""
    async def echo(scope, receive, send):
        request = await receive()
        assert not request["more_body"]
        await send(request)
        assert (await receive())["type"] == "http.disconnect"

    middleware = JsonRequestBodyLimit(echo)

    async def exercise(path, limit, mode, marker):
        expected = bytes([marker]) * limit
        chunks = iter([expected[:1], expected[1:], b"x" if mode == "over" else b""])
        sent = []

        async def receive():
            await asyncio.sleep(0)
            chunk = next(chunks, None)
            if chunk is None or (not chunk and mode == "disconnect"):
                return {"type": "http.disconnect"}
            return {"type": "http.request", "body": chunk, "more_body": bool(chunk) and chunk != b"x"}

        async def send(message):
            sent.append(message)

        await middleware({"type": "http", "path": path, "method": "POST", "headers": []}, receive, send)
        if mode == "over":
            assert sent[0]["status"] == 413 and b"request_too_large" in sent[1]["body"]
        elif mode == "disconnect":
            assert not sent
        else:
            assert len(sent) == 1 and sent[0]["body"] == expected

    async def run():
        limits = [("auth/login", 64), ("report-runs", 256),
                  ("chat-sessions/a/report-evidence", 256), ("chat-sessions/a", 2048)]
        await asyncio.gather(*(
            exercise("/api/v1/" + path, kib * 1024, mode, index)
            for index in range(1, 5) for path, kib in limits for mode in ("exact", "over", "disconnect")
        ))

    asyncio.run(run())
