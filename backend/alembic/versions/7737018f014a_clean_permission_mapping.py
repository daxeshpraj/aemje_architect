"""clean_permission_mapping

Revision ID: 7737018f014a
Revises: 24ed892ea3ad
Create Date: 2026-12-09 12:52:00.000000

"""
from typing import Sequence, Union

from alembic import op


revision: str = "7737018f014a"
down_revision: Union[str, Sequence[str], None] = "24ed892ea3ad"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Canonical module ids from Frontend/src/components/RoleManagement.js
_KNOWN_MODULES = (
    "dashboard",
    "inquiries",
    "projects",
    "customer-payments",
    "vendors",
    "vendor-payments",
    "vendors-menu",
    "staff-menu",
    "partner-menu",
    "personal-loans",
    "general-expenses",
    "service-expenses",
    "reports",
    "user-management",
    "role-management",
    "master-settings",
    "database-backup",
)


def upgrade() -> None:
    known_list = ", ".join(f"'{m}'" for m in _KNOWN_MODULES)

    # 1) Remove rows whose module_id is not in RoleManagement.js
    op.execute(
        f"""
        DELETE FROM permissionmapping
        WHERE module_id NOT IN ({known_list})
        """
    )

    # 2) Dedupe (role, module_id): keep one row; is_enabled = true if any copy was true
    op.execute(
        """
        UPDATE permissionmapping AS keep
        SET is_enabled = src.any_enabled
        FROM (
            SELECT role,
                   module_id,
                   (array_agg(id ORDER BY is_enabled DESC, id))[1] AS keep_id,
                   bool_or(is_enabled) AS any_enabled
            FROM permissionmapping
            GROUP BY role, module_id
        ) AS src
        WHERE keep.id = src.keep_id
        """
    )
    op.execute(
        """
        DELETE FROM permissionmapping
        WHERE id NOT IN (
            SELECT (array_agg(id ORDER BY is_enabled DESC, id))[1]
            FROM permissionmapping
            GROUP BY role, module_id
        )
        """
    )

    # 3) Enforce uniqueness going forward
    op.create_unique_constraint(
        "uq_permissionmapping_role_module",
        "permissionmapping",
        ["role", "module_id"],
    )


def downgrade() -> None:
    # Deleted unknown/duplicate rows are not restored.
    op.drop_constraint(
        "uq_permissionmapping_role_module",
        "permissionmapping",
        type_="unique",
    )
