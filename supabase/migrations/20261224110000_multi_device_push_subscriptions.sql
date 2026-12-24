-- One push subscription per DEVICE, not per player.
--
-- push_subscriptions was UNIQUE(player_id), so turning push on from a phone
-- overwrote the laptop's subscription and the laptop went quiet while its
-- Settings page still said "on". A browser push subscription is identified by
-- its endpoint URL, so that is what makes a row unique within a player.
--
-- Safe to apply twice, and keeps every existing deliverable subscription.

-- A subscription with no endpoint cannot be delivered to by anything. It has to
-- go before the column below can be NOT NULL. (Production had none.)
DELETE FROM public.push_subscriptions
 WHERE COALESCE(subscription ->> 'endpoint', '') = '';

-- GENERATED, so it can never disagree with the JSON web-push actually sends to
-- and no writer has to remember to fill it in.
ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS endpoint text
  GENERATED ALWAYS AS (subscription ->> 'endpoint') STORED NOT NULL;

COMMENT ON COLUMN public.push_subscriptions.endpoint IS
  'Push service URL identifying one browser on one device. Derived from subscription, never written directly.';

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_player_id_key;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.push_subscriptions'::regclass
       AND conname = 'push_subscriptions_player_id_endpoint_key'
  ) THEN
    ALTER TABLE public.push_subscriptions
      ADD CONSTRAINT push_subscriptions_player_id_endpoint_key UNIQUE (player_id, endpoint);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- A device belongs to whoever subscribed on it last.
-- ---------------------------------------------------------------------------
-- UNIQUE(player_id, endpoint) alone lets two players hold the same browser: one
-- member signs out, another signs in on that phone and turns push on, and the
-- phone then shows both members' notifications. RLS stops the second member
-- deleting the first one's row, so the database hands the device over.
--
-- SECURITY DEFINER for exactly that one delete. Endpoints are unguessable and
-- readable only by their owner, so this is not a way to unsubscribe strangers.
CREATE OR REPLACE FUNCTION public.claim_push_endpoint()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.push_subscriptions
   WHERE endpoint = NEW.endpoint
     AND player_id <> NEW.player_id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_push_endpoint() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_push_endpoint() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_endpoint() TO service_role;

DROP TRIGGER IF EXISTS claim_push_endpoint_trigger ON public.push_subscriptions;
CREATE TRIGGER claim_push_endpoint_trigger
  AFTER INSERT OR UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.claim_push_endpoint();

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint
  ON public.push_subscriptions (endpoint);

-- Same rule as before, scoped to signed-in members and with the write half
-- stated rather than implied.
DROP POLICY IF EXISTS "Users can manage own subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can manage own subscriptions" ON public.push_subscriptions
  FOR ALL TO authenticated
  USING (player_id IN (SELECT id FROM public.players WHERE profile_id = (SELECT auth.uid())))
  WITH CHECK (player_id IN (SELECT id FROM public.players WHERE profile_id = (SELECT auth.uid())));
