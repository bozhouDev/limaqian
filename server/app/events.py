from __future__ import annotations

import asyncio
import json
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, AsyncIterator


@dataclass
class SSEMessage:
    event: str
    data: dict[str, Any]

    def encode(self) -> str:
        payload = json.dumps(self.data, ensure_ascii=False)
        return f"event: {self.event}\ndata: {payload}\n\n"


class EventBroker:
    """In-memory per-session pub/sub broker for Server-Sent Events."""

    def __init__(self) -> None:
        self._subscribers: dict[str, set[asyncio.Queue[SSEMessage]]] = defaultdict(set)

    def publish(self, session_id: str, event: str, data: dict[str, Any]) -> None:
        queues = list(self._subscribers.get(session_id, ()))
        if not queues:
            return
        msg = SSEMessage(event=event, data=data)
        for q in queues:
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
                try:
                    q.put_nowait(msg)
                except asyncio.QueueFull:
                    pass

    async def subscribe(
        self,
        session_id: str,
        initial_snapshot: dict[str, Any],
        keepalive_seconds: float = 20.0,
    ) -> AsyncIterator[str]:
        queue: asyncio.Queue[SSEMessage] = asyncio.Queue(maxsize=64)
        self._subscribers[session_id].add(queue)
        try:
            yield SSEMessage(event="session.snapshot", data=initial_snapshot).encode()
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=keepalive_seconds)
                    yield msg.encode()
                    if msg.event == "session.destroyed":
                        break
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            subs = self._subscribers.get(session_id)
            if subs is not None:
                subs.discard(queue)
                if not subs:
                    self._subscribers.pop(session_id, None)
