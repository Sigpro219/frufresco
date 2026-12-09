-- Escenario 585 (Corte 2): POD real en route_stops y bucket/políticas delivery-evidence
-- Migración aditiva (Expand-Only) e idempotente.

ALTER TABLE public.route_stops
  ADD COLUMN IF NOT EXISTS pod_photo_url TEXT,
  ADD COLUMN IF NOT EXISTS pod_signature_url TEXT;

INSERT INTO storage.buckets (id, name, public)
VALUES ('delivery-evidence', 'delivery-evidence', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'delivery_evidence_authenticated_select'
  ) THEN
    CREATE POLICY delivery_evidence_authenticated_select
      ON storage.objects FOR SELECT
      TO authenticated
      USING (bucket_id = 'delivery-evidence');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'delivery_evidence_authenticated_insert'
  ) THEN
    CREATE POLICY delivery_evidence_authenticated_insert
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (bucket_id = 'delivery-evidence');
  END IF;
END $$;
