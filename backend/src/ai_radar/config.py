from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """환경 변수(.env)에서 읽는 설정. 비밀 값은 레포에 두지 않는다."""

    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    database_url: str = "postgresql+asyncpg://radar:radar@localhost:5432/radar"
    anthropic_api_key: str = ""
    model_bulk: str = ""  # 요약·분류 배치용 저가 모델 ID
    model_report: str = ""  # 리포트·RAG용 상위 모델 ID
    github_token: str = ""
    collect_interval_min: int = 30
    # 임베딩: 로컬 fastembed(ONNX). 차원은 DB 컬럼과 맞아야 한다.
    embed_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    embed_dim: int = 384
    http_user_agent: str = "ai-radar/0.1 (personal research dashboard)"

    @property
    def llm_enabled(self) -> bool:
        return bool(self.anthropic_api_key and self.model_bulk)


settings = Settings()
