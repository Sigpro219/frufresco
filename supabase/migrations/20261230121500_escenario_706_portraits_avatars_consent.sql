-- Escenario 706: Retratos de Enrolamiento, Privacidad 2 Niveles Ley 1581 y Paleta de Avatares FruFresco
-- Migración estrictamente aditiva Expand-Only (Compuerta 5)

ALTER TABLE public.collaborators
    ADD COLUMN IF NOT EXISTS photo_path TEXT,
    ADD COLUMN IF NOT EXISTS photo_display_consent BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS avatar_preset TEXT NOT NULL DEFAULT 'neutral_01';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_collaborators_avatar_preset'
          AND conrelid = 'public.collaborators'::regclass
    ) THEN
        ALTER TABLE public.collaborators
            ADD CONSTRAINT chk_collaborators_avatar_preset
            CHECK (avatar_preset IN ('m_01', 'm_02', 'm_03', 'm_04', 'f_01', 'f_02', 'f_03', 'f_04', 'neutral_01'));
    END IF;
END $$;
