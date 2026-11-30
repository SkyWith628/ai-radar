"""쇼츠 음성 파일 저장. 위치 = Path(settings.shorts_media_dir).expanduser()/voice/<id>.<ext>.

클라이언트 파일 이름은 쓰지 않는다(확장자는 Content-Type 으로 정한다). DB 에는 media dir 기준
상대 경로만 두고, 열 때마다 media dir 안인지 다시 확인한다.

multipart 해석은 FastAPI UploadFile(python-multipart)이 한다. 요청 전체 크기 상한은
nginx(client_max_body_size)가, 파일 크기 상한은 라우트가 MAX_VOICE_BYTES 로 확인한다.
"""

import os
import re
import uuid
from pathlib import Path
from typing import Final

MAX_VOICE_BYTES: Final = 20 * 1024 * 1024
MIN_DURATION_S: Final = 5.0
MAX_DURATION_S: Final = 180.0

AUDIO_TYPES: Final[dict[str, str]] = {
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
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


def base_type(content_type: str | None) -> str:
    return (content_type or "").split(";", 1)[0].strip().lower()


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
