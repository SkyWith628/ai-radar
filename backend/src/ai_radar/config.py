from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """환경 변수(.env)에서 읽는 설정. 비밀 값은 레포에 두지 않는다."""

    # env_ignore_empty: .env 의 `MODEL_BULK=` 처럼 빈 값은 '미설정'으로 보고 기본값을 쓴다
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"), extra="ignore", env_ignore_empty=True
    )

    database_url: str = "postgresql+asyncpg://radar:radar@localhost:5432/radar"
    anthropic_api_key: str = ""
    # 기본값은 .env 의 MODEL_BULK / MODEL_REPORT 로 덮어쓴다. 키가 없으면 LLM 은 꺼진다.
    model_bulk: str = "claude-haiku-5-5"  # 요약·분류 배치용
    model_report: str = "claude-sonnet-5-5"  # ASK(RAG)용
    github_token: str = ""
    collect_interval_min: int = 30
    # 임베딩: 로컬 fastembed(ONNX). 차원은 DB 컬럼과 맞아야 한다.
    embed_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    embed_dim: int = 384
    http_user_agent: str = "ai-radar/0.1 (personal research dashboard)"
    # 쇼츠 음성·렌더 파일 위치(레포·클라우드 동기화 폴더 밖). ~ 는 사용할 때 펼친다.
    shorts_media_dir: str = "~/ai-radar-shorts/media"
    shorts_model: str = "claude-sonnet-5-5"  # 대본 생성용

    @property
    def llm_enabled(self) -> bool:
        return bool(self.anthropic_api_key and self.model_bulk)


settings = Settings()
