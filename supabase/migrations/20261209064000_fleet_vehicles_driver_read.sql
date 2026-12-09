-- Expand-Only: Permitir lectura (SELECT) de fleet_vehicles a conductores y roles operativos en /ops/driver
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'fleet_vehicles'
          AND policyname = 'Allow drivers to read fleet_vehicles'
    ) THEN
        CREATE POLICY "Allow drivers to read fleet_vehicles"
            ON public.fleet_vehicles
            FOR SELECT
            TO authenticated
            USING (
                get_my_profile_role(auth.uid()) IN (
                    'driver', 'conductor', 'DRIVER', 'CONDUCTOR',
                    'DESPACHADOR', 'ALISTADOR', 'COMPRADOR'
                )
            );
    END IF;
END $$;
