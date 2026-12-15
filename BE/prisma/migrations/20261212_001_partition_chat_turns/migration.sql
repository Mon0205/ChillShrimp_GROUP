BEGIN;

SET LOCAL lock_timeout = '5s';

LOCK TABLE public.chat_turns IN ACCESS EXCLUSIVE MODE;
ALTER TABLE public.chat_turns RENAME TO chat_turns_before_partitioning;

CREATE TABLE public.chat_turns (
    LIKE public.chat_turns_before_partitioning INCLUDING DEFAULTS
) PARTITION BY RANGE (created_at);

CREATE FUNCTION public.ensure_chat_turn_partition(local_day date)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    partition_name text := 'chat_turns_' || to_char(local_day, 'YYYYMMDD');
    lower_bound timestamptz := local_day::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';
    upper_bound timestamptz := (local_day + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';
BEGIN
    IF to_regclass(format('public.%I', partition_name)) IS NULL THEN
        EXECUTE format(
            'CREATE TABLE public.%I PARTITION OF public.chat_turns FOR VALUES FROM (%L) TO (%L)',
            partition_name, lower_bound, upper_bound
        );
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_chat_turn_partition(date) FROM PUBLIC;

DO $$
DECLARE
    local_day date;
    today date := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
    FOR local_day IN
        SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        FROM public.chat_turns_before_partitioning
        UNION
        SELECT today + days.offset_days
        FROM generate_series(0, 7) AS days(offset_days)
    LOOP
        PERFORM public.ensure_chat_turn_partition(local_day);
    END LOOP;
END;
$$;

INSERT INTO public.chat_turns
    (id, farm_id, user_id, question, answer, input_tokens, output_tokens, usage_reported, created_at)
SELECT id, farm_id, user_id, question, answer, input_tokens, output_tokens, usage_reported, created_at
FROM public.chat_turns_before_partitioning;

DO $$
BEGIN
    IF (SELECT count(*) FROM public.chat_turns) <>
       (SELECT count(*) FROM public.chat_turns_before_partitioning) THEN
        RAISE EXCEPTION 'Chat turn count changed during partition migration';
    END IF;
END;
$$;

DROP TABLE public.chat_turns_before_partitioning;

ALTER TABLE public.chat_turns
    ADD CONSTRAINT chat_turns_pkey PRIMARY KEY (id, created_at),
    ADD CONSTRAINT chat_turns_farm_id_fkey FOREIGN KEY (farm_id)
        REFERENCES public.farms(id) ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT chat_turns_user_id_fkey FOREIGN KEY (user_id)
        REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX chat_turns_farm_id_user_id_created_at_id_idx
    ON public.chat_turns (farm_id, user_id, created_at DESC, id DESC);
CREATE INDEX chat_turns_user_id_idx ON public.chat_turns (user_id);

CREATE FUNCTION public.maintain_chat_turn_partitions(dry_run boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = pg_catalog
SET lock_timeout = '2s'
SET TimeZone = 'UTC'
AS $$
DECLARE
    today date := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
    cutoff timestamptz := CURRENT_TIMESTAMP - interval '90 days';
    day_offset integer;
    part record;
    report jsonb := '[]'::jsonb;
    selected_bytes bigint := 0;
BEGIN
    IF NOT pg_try_advisory_xact_lock(193871, 90) THEN
        RETURN jsonb_build_object('skipped', true);
    END IF;

    -- Preview mode still ensures that future writes have a partition.
    FOR day_offset IN 0..7 LOOP
        PERFORM public.ensure_chat_turn_partition(today + day_offset);
    END LOOP;

    FOR part IN
        SELECT child.oid, child.relname,
            substring(pg_get_expr(child.relpartbound, child.oid)
                FROM ' TO \(''([^'']+)''\)$')::timestamptz AS upper_bound,
            pg_total_relation_size(child.oid) AS bytes
        FROM pg_inherits inheritance
        JOIN pg_class child ON child.oid = inheritance.inhrelid
        JOIN pg_namespace child_schema ON child_schema.oid = child.relnamespace
        WHERE inheritance.inhparent = 'public.chat_turns'::regclass
          AND child_schema.nspname = 'public'
          AND child.relname ~ '^chat_turns_[0-9]{8}$'
        ORDER BY child.relname
    LOOP
        IF part.upper_bound IS NOT NULL AND part.upper_bound <= cutoff THEN
            report := report || jsonb_build_array(jsonb_build_object(
                'name', part.relname, 'endsAt', part.upper_bound, 'bytes', part.bytes
            ));
            selected_bytes := selected_bytes + part.bytes;
            IF dry_run IS FALSE THEN
                EXECUTE format('DROP TABLE public.%I', part.relname);
            END IF;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'dryRun', dry_run IS NOT FALSE,
        'cutoff', cutoff,
        'partitions', report,
        'selectedBytes', selected_bytes
    );
END;
$$;

REVOKE ALL ON FUNCTION public.maintain_chat_turn_partitions(boolean) FROM PUBLIC;

COMMIT;
