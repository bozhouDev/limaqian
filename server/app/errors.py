from __future__ import annotations


SESSION_EXPIRED_MESSAGE = "本次签署链接已销毁或已过期，原合同与签名数据已从服务器彻底清除"


class AppError(Exception):
    def __init__(self, status_code: int, error: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error = error
        self.message = message


def session_gone_error() -> AppError:
    return AppError(410, "session_expired_or_destroyed", SESSION_EXPIRED_MESSAGE)


def forbidden_error(message: str = "无权访问该资源，请检查签署链接或访问凭证") -> AppError:
    return AppError(403, "forbidden", message)
