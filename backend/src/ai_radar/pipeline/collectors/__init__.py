from ai_radar.pipeline.collectors.base import Collector, RawItem


def all_collectors() -> list[Collector]:
    """활성 수집기 목록. 수집기 담당이 채운다."""
    return []


__all__ = ["Collector", "RawItem", "all_collectors"]
