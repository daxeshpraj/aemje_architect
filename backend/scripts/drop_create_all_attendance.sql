-- One-off cleanup: remove attendance objects created by SQLModel create_all
-- before applying Alembic revision b9b59e25d040.
--
-- Preconditions (verified read-only before this script was written):
--   - All 8 tables below are empty (0 rows).
--   - Enums requeststatus / attendancedaystatus / punctualitystatus /
--     attendancerequeststatus are used ONLY by these attendance tables
--     (no legacy app columns).
--
-- Safe order: drop tables first (release enum deps), then drop enum types.

BEGIN;

DROP TABLE IF EXISTS leavebalance CASCADE;
DROP TABLE IF EXISTS wfhrequest CASCADE;
DROP TABLE IF EXISTS leaverequest CASCADE;
DROP TABLE IF EXISTS attendanceday CASCADE;
DROP TABLE IF EXISTS leavetype CASCADE;
DROP TABLE IF EXISTS attendancepolicy CASCADE;
DROP TABLE IF EXISTS holiday CASCADE;
DROP TABLE IF EXISTS officelocation CASCADE;

DROP TYPE IF EXISTS requeststatus;
DROP TYPE IF EXISTS attendancerequeststatus;
DROP TYPE IF EXISTS attendancedaystatus;
DROP TYPE IF EXISTS punctualitystatus;
-- Note: after create_type=False on models, a backend restart must not recreate these.

COMMIT;
