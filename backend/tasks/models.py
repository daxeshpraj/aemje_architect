"""Tasks SQLModel tables (added in later migrations).

When adding Postgres ENUM columns here, use
sqlalchemy.dialects.postgresql.ENUM(..., name=..., create_type=False)
so lifespan create_all never emits CREATE TYPE. Create those types only in
Alembic revisions (enum.create(bind, checkfirst=True) then columns with
create_type=False).
"""
