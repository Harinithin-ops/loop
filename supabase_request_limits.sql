BEGIN;

CREATE TABLE IF NOT EXISTS public.loop_request_limits (
  subject uuid NOT NULL,
  scope text NOT NULL,
  slot timestamptz NOT NULL,
  hits integer NOT NULL,
  PRIMARY KEY (subject, scope)
);
ALTER TABLE public.loop_request_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.loop_request_limits FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.loop_take_request_slot(actor uuid, bucket text, quotas integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  current_slot timestamptz := date_trunc('minute', clock_timestamp());
  allowed boolean;
BEGIN
  INSERT INTO public.loop_request_limits AS counter (subject, scope, slot, hits)
  VALUES (actor, bucket, current_slot, 1)
  ON CONFLICT (subject, scope) DO UPDATE
  SET slot = excluded.slot, hits = CASE WHEN counter.slot = excluded.slot THEN counter.hits + 1 ELSE 1 END
  WHERE counter.slot < excluded.slot
    OR (counter.slot = excluded.slot AND counter.hits < quotas)
  RETURNING true INTO allowed;
  RETURN coalesce(allowed, false);
END
$function$;
REVOKE ALL ON FUNCTION public.loop_take_request_slot(uuid,text,integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.loop_take_ai_slot()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  RETURN public.loop_take_request_slot(auth.uid(), 'ai', 12);
END
$function$;
REVOKE ALL ON FUNCTION public.loop_take_ai_slot() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.loop_take_ai_slot() TO authenticated;

CREATE OR REPLACE FUNCTION public.loop_take_push_delivery_slot(recipient uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $function$
  SELECT public.loop_take_request_slot(recipient, 'push_delivery', 6)
$function$;
REVOKE ALL ON FUNCTION public.loop_take_push_delivery_slot(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.loop_take_push_delivery_slot(uuid) TO service_role;

DROP FUNCTION IF EXISTS public.loop_register_push_subscription(text,text,text);
CREATE FUNCTION public.loop_register_push_subscription(
  subscription_endpoint text, subscription_p256dh text, subscription_auth text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF subscription_endpoint IS NULL OR length(subscription_endpoint) > 2048
    OR subscription_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)?web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$'
    OR subscription_p256dh IS NULL OR subscription_p256dh !~ '^[A-Za-z0-9_-]{87}=?$'
    OR subscription_auth IS NULL OR subscription_auth !~ '^[A-Za-z0-9_-]{22}(==)?$'
  THEN RAISE invalid_parameter_value; END IF;

  IF NOT public.loop_take_request_slot(actor, 'push_registration', 8) THEN RETURN 'rate_limit'; END IF;

  -- Serialize the per-account cap and the endpoint ownership check.
  PERFORM pg_advisory_xact_lock(hashtextextended('loop-push-user:' || actor::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('loop-push:' || subscription_endpoint, 0));
  IF EXISTS (
    SELECT 1 FROM public.push_subscriptions WHERE endpoint = subscription_endpoint AND verified AND user_id <> actor
  ) THEN RETURN 'forbidden'; END IF;

  IF NOT EXISTS (
    SELECT FROM public.push_subscriptions WHERE user_id = actor AND endpoint = subscription_endpoint AND verified
  ) AND (
    SELECT count(*) FROM public.push_subscriptions WHERE user_id = actor AND verified
  ) >= 5 THEN
    RETURN 'subscription_limit';
  END IF;

  UPDATE public.push_subscriptions SET p256dh = subscription_p256dh, auth = subscription_auth,
    user_id = actor, verified = true
    WHERE id = (
      SELECT id FROM public.push_subscriptions WHERE endpoint = subscription_endpoint
      ORDER BY verified DESC, id LIMIT 1
    );
  IF NOT FOUND THEN
    INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, verified)
      VALUES (actor, subscription_endpoint, subscription_p256dh, subscription_auth, true);
  END IF;
  RETURN 'registered';
END
$function$;

REVOKE ALL ON FUNCTION public.loop_register_push_subscription(text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.loop_register_push_subscription(text,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
