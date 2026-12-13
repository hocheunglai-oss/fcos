begin;
-- The directory bootstrap runs before the native schema by filename. Its
-- CREATE TABLE IF NOT EXISTS omits three checks, so the later CREATE cannot
-- supply them. Preserve the existing table and refuse conflicting definitions.
-- The constants use PostgreSQL 17 pg_get_expr output for the native checks.
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $reconcile$
DECLARE
  item record;
  installed record;
  target oid := 'emailrouter.destinations'::regclass;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('destinations_display_name_check', $expr$((display_name IS NULL) OR ((char_length(btrim(display_name)) >= 1) AND (char_length(btrim(display_name)) <= 255)))$expr$),
    ('destinations_email_address_check', $expr$((email_address IS NULL) OR ((email_address = lower(btrim(email_address))) AND (email_address ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::text)))$expr$),
    ('destinations_provider_directory_id_check', $expr$((provider_directory_id IS NULL) OR ((char_length(btrim(provider_directory_id)) >= 1) AND (char_length(btrim(provider_directory_id)) <= 512)))$expr$)
  ) AS expected(check_name, expression)
  LOOP
    SELECT contype, convalidated, connoinherit, pg_get_expr(conbin, conrelid) AS expression
    INTO installed FROM pg_constraint
    WHERE conrelid = target AND conname = item.check_name;
    IF FOUND THEN
      IF installed.contype <> 'c' OR NOT installed.convalidated OR installed.connoinherit
         OR installed.expression IS DISTINCT FROM item.expression THEN
        RAISE EXCEPTION 'Existing destination constraint requires review: %', item.check_name;
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = target AND contype = 'c'
                 AND pg_get_expr(conbin, conrelid) = item.expression) THEN
        RAISE EXCEPTION 'Alternate destination constraint requires review: %', item.check_name;
      END IF;
      EXECUTE format('ALTER TABLE emailrouter.destinations ADD CONSTRAINT %I CHECK (%s)',
                     item.check_name, item.expression);
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = target
                     AND conname = item.check_name AND contype = 'c' AND convalidated
                     AND pg_get_expr(conbin, conrelid) = item.expression) THEN
        RAISE EXCEPTION 'Destination constraint verification failed: %', item.check_name;
      END IF;
    END IF;
  END LOOP;
END
$reconcile$;
commit;
