"""short views: published_at + 조회수 기록

Revision ID: b3e1f0c2a7d4
Revises: ffd0a6e4740f
Create Date: 2026-12-01 15:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b3e1f0c2a7d4"
down_revision: str | Sequence[str] | None = "ffd0a6e4740f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("shorts", sa.Column("published_at", sa.DateTime(timezone=True), nullable=True))
    # 이미 게시된 쇼츠는 마지막 변경 시각을 게시 시각으로 본다(근사값)
    op.execute("UPDATE shorts SET published_at = updated_at WHERE status = 'published'")
    op.create_table(
        "short_view_snapshots",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("short_id", sa.Integer(), nullable=False),
        sa.Column("views", sa.Integer(), nullable=False),
        sa.Column("likes", sa.Integer(), nullable=True),
        sa.Column(
            "checked_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["short_id"], ["shorts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_short_view_snapshots_short_id"),
        "short_view_snapshots",
        ["short_id"],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f("ix_short_view_snapshots_short_id"), table_name="short_view_snapshots")
    op.drop_table("short_view_snapshots")
    op.drop_column("shorts", "published_at")
