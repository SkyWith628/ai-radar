"""쇼츠 음성·실물 화면 파일 저장.

위치 = Path(settings.shorts_media_dir).expanduser() 아래
voice/<id>.<ext>, visual/<id>/<올린 시각 ns>.<ext>.
실물 화면 목록은 DB 에 두지 않고 폴더를 읽는다(이름이 올린 시각이라 정렬하면 올린 순서).

클라이언트 파일 이름은 쓰지 않는다(확장자는 Content-Type 으로 정한다). DB 에는 media dir 기준
상대 경로만 두고, 열 때마다 media dir 안인지 다시 확인한다.

multipart 해석은 FastAPI UploadFile(python-multipart)이 한다. 요청 전체 크기 상한은
nginx(client_max_body_size)가, 파일 크기 상한은 라우트가 MAX_VOICE_BYTES 로 확인한다.
"""

import os
import re
import time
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


# ---------------------------------------------------------------- 실물 화면(signal1)

MAX_VISUAL_BYTES: Final = 8 * 1024 * 1024
MAX_VISUALS: Final = 4

IMAGE_TYPES: Final[dict[str, str]] = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
IMAGE_EXT_TYPES: Final[dict[str, str]] = {v: k for k, v in IMAGE_TYPES.items()}
_VISUAL_NAME = re.compile(r"^[0-9]{1,24}\.(png|jpg|webp)$")


def sniff_image(data: bytes) -> str | None:
    """파일 앞부분으로 본 실제 형식. Content-Type 은 클라이언트가 정하므로 믿지 않는다."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def _visual_dir(media_dir: str, short_id: int) -> Path:
    return inside(media_root(media_dir), f"visual/{int(short_id)}")


def list_visuals(media_dir: str, short_id: int) -> list[str]:
    folder = _visual_dir(media_dir, short_id)
    if not folder.is_dir():
        return []
    return sorted(
        (p.name for p in folder.iterdir() if p.is_file() and _VISUAL_NAME.fullmatch(p.name)),
        key=lambda n: int(n.split(".", 1)[0]),
    )


def save_visual(media_dir: str, short_id: int, data: bytes) -> str:
    """검증된 이미지를 저장하고 파일 이름을 돌려준다. 형식은 내용으로 정한다."""
    ext = sniff_image(data)
    if ext is None:
        raise ValueError("이미지 형식을 알 수 없습니다.")
    folder = _visual_dir(media_dir, short_id)
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{time.time_ns()}.{ext}"
    tmp = folder / f".{name}.{uuid.uuid4().hex}.tmp"
    tmp.write_bytes(data)
    os.replace(tmp, folder / name)
    return name


def visual_file(media_dir: str, short_id: int, name: str) -> tuple[Path, str] | None:
    """저장된 이미지 (경로, Content-Type). 이름이 규칙 밖이거나 없으면 None."""
    if not _VISUAL_NAME.fullmatch(name):
        return None
    path = _visual_dir(media_dir, short_id) / name
    if not path.is_file():
        return None
    return path, IMAGE_EXT_TYPES[path.suffix.lstrip(".")]


def delete_visual(media_dir: str, short_id: int, name: str) -> bool:
    found = visual_file(media_dir, short_id, name)
    if found is None:
        return False
    found[0].unlink()
    return True
