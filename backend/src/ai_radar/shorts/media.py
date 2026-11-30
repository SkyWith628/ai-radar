"""쇼츠 음성 파일 저장. 위치 = Path(settings.shorts_media_dir).expanduser()/voice/<id>.<ext>.

클라이언트 파일 이름은 쓰지 않는다(확장자는 Content-Type 으로 정한다). DB 에는 media dir 기준
상대 경로만 두고, 열 때마다 media dir 안인지 다시 확인한다.

multipart 해석: python-multipart 가 의존성에 없어 FastAPI Form/UploadFile 을 못 쓴다.
요청 본문을 크기 제한을 두고 읽은 뒤 여기서 직접 나눈다(파트 수·헤더 크기 제한 포함).
"""

import os
import re
import uuid
from dataclasses import dataclass
from email.message import Message
from pathlib import Path
from typing import Final

MAX_VOICE_BYTES: Final = 20 * 1024 * 1024
MAX_BODY_BYTES: Final = MAX_VOICE_BYTES + 64 * 1024  # 폼 필드·헤더 여유
MIN_DURATION_S: Final = 5.0
MAX_DURATION_S: Final = 180.0
MAX_PARTS: Final = 8
MAX_PART_HEADER: Final = 4096

AUDIO_TYPES: Final[dict[str, str]] = {
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/wav": "wav",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
}
EXT_TYPES: Final[dict[str, str]] = {
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "wav": "audio/wav",
    "webm": "audio/webm",
    "ogg": "audio/ogg",
}


class MultipartError(ValueError):
    pass


@dataclass
class Part:
    name: str
    content_type: str | None
    filename: str | None
    data: bytes


def base_type(content_type: str | None) -> str:
    return (content_type or "").split(";", 1)[0].strip().lower()


def _boundary(content_type: str) -> bytes:
    if base_type(content_type) != "multipart/form-data":
        raise MultipartError("multipart/form-data 요청이 아닙니다.")
    m = Message()
    m["content-type"] = content_type
    b = m.get_param("boundary")
    if not isinstance(b, str) or not b or len(b) > 200:
        raise MultipartError("multipart boundary 가 없습니다.")
    return b.encode("latin-1")


def parse_multipart(content_type: str, body: bytes) -> dict[str, Part]:
    delim = b"--" + _boundary(content_type)
    segments = body.split(delim)
    if len(segments) < 2:
        raise MultipartError("multipart 본문이 비었습니다.")
    parts: dict[str, Part] = {}
    for seg in segments[1:]:
        if seg.startswith(b"--"):
            break
        if len(parts) >= MAX_PARTS:
            raise MultipartError("파트가 너무 많습니다.")
        seg = seg.removeprefix(b"\r\n")
        head, sep, data = seg.partition(b"\r\n\r\n")
        if not sep or len(head) > MAX_PART_HEADER:
            raise MultipartError("multipart 파트 헤더가 잘못됐습니다.")
        data = data.removesuffix(b"\r\n")
        msg = Message()
        for line in head.decode("utf-8", "replace").split("\r\n"):
            key, colon, value = line.partition(":")
            if colon:
                msg[key.strip()] = value.strip()
        name = msg.get_param("name", header="content-disposition")
        if not isinstance(name, str):
            continue
        filename = msg.get_param("filename", header="content-disposition")
        parts[name] = Part(
            name=name,
            content_type=msg.get("content-type"),
            filename=filename if isinstance(filename, str) else None,
            data=data,
        )
    return parts


def media_root(media_dir: str) -> Path:
    return Path(media_dir).expanduser().resolve()


def inside(root: Path, rel: str) -> Path:
    """media dir 기준 상대 경로 → 절대 경로. 밖으로 나가면 ValueError."""
    if os.path.isabs(rel):
        raise ValueError("절대 경로는 쓸 수 없습니다.")
    path = (root / rel).resolve()
    if not path.is_relative_to(root):
        raise ValueError("media dir 밖 경로입니다.")
    return path


_EXT = re.compile(r"^[a-z0-9]{2,5}$")


def save_voice(media_dir: str, short_id: int, content_type: str, data: bytes) -> str:
    """검증된 오디오를 저장하고 media dir 기준 상대 경로를 돌려준다. 이전 확장자 파일은 지운다."""
    ext = AUDIO_TYPES[base_type(content_type)]
    assert _EXT.match(ext)
    root = media_root(media_dir)
    rel = f"voice/{int(short_id)}.{ext}"
    path = inside(root, rel)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)
    for other in set(EXT_TYPES) - {ext}:
        stale = path.with_suffix(f".{other}")
        if stale.exists():
            stale.unlink()
    return rel


def voice_file(media_dir: str, rel: str | None) -> tuple[Path, str] | None:
    """저장된 음성 (경로, Content-Type). 없거나 media dir 밖이면 None."""
    if not rel:
        return None
    try:
        path = inside(media_root(media_dir), rel)
    except ValueError:
        return None
    ctype = EXT_TYPES.get(path.suffix.lstrip(".").lower())
    if ctype is None or not path.is_file():
        return None
    return path, ctype
