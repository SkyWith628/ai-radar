from enum import StrEnum


class Stage(StrEnum):
    """파이프라인 7단계. 대시보드 상단 진행 줄과 1:1로 대응한다."""

    INGEST = "INGEST"
    DEDUPE = "DEDUPE"
    EXTRACT = "EXTRACT"
    ENTITIES = "ENTITIES"
    CLASSIFY = "CLASSIFY"
    SCORE = "SCORE"
    INDEX = "INDEX"


STAGES: list[Stage] = list(Stage)
