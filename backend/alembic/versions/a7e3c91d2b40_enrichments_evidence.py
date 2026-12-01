"""enrichments evidence·rejected (분류 근거, 프롬프트 v3)

Revision ID: a7e3c91d2b40
Revises: ffd0a6e4740f
Create Date: 2026-11-30 15:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "a7e3c91d2b40"
down_revision: str | Sequence[str] | None = "ffd0a6e4740f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    jsonb = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
    op.add_column(
        "enrichments",
        sa.Column("evidence", jsonb, server_default=sa.text("'[]'"), nullable=False),
    )
    op.add_column(
        "enrichments",
        sa.Column("rejected", jsonb, server_default=sa.text("'[]'"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("enrichments", "rejected")
    op.drop_column("enrichments", "evidence")
