"""국내 AI 뉴스 RSS/Atom. 모두 2026-12-18 에 실제 요청으로 확인한 피드만 둔다.

국내 서비스·정책(예: 정부 '모두의 AI', AI 비서 앱 '피클')은 해외 1차 소스에 거의 안 잡혀
국내 매체로만 보인다. 전문지는 전부, 범용 기술 커뮤니티는 AI 키워드로 거른다.

확인했지만 제외: GPTers 뉴스(RSS 없음, 404), ZDNet Korea(rss/newsall.xml 404).
"""

from ai_radar.pipeline.collectors.blogs import BlogFeed, BlogsCollector
from ai_radar.topics import SourceId

NEWS_FEEDS: tuple[BlogFeed, ...] = (
    BlogFeed("AI타임스", "https://www.aitimes.com/rss/allArticle.xml"),
    BlogFeed("인공지능신문", "https://www.aitimes.kr/rss/allArticle.xml"),
    BlogFeed("GeekNews", "https://feeds.feedburner.com/geeknews-feed", ai_only=True),
)


class KoreanNewsCollector(BlogsCollector):
    name: SourceId = "news"
    label = "news_kr"
    feeds = NEWS_FEEDS
