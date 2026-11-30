def test_drop_spam_campaigns() -> None:
    from ai_radar.pipeline.collectors.base import RawItem
    from ai_radar.pipeline.collectors.github import drop_spam_campaigns

    def repo(full: str) -> RawItem:
        return RawItem(
            source="github",
            external_id=full,
            kind="repo",
            url=f"https://github.com/{full}",
            title=full,
        )

    spam = [repo(f"user{i}/coregold-usdt-vcc-topic-{i}") for i in range(5)]
    normal = [
        repo("a/ai-agent-kit"),  # 흔한 접두어(ai-agent)라도 소유자 4명 미만이면 유지
        repo("b/ai-agent-lab"),
        repo("c/ai-agent-os"),
        repo("vllm-project/vllm"),
        repo("x/rag"),  # 단어 2개 이하는 판정하지 않는다
    ]
    kept = drop_spam_campaigns(spam + normal)
    assert {r.external_id for r in kept} == {r.external_id for r in normal}
