-- =============================================================
-- Migración 001: Enriquecer schema para integración con portal
-- Fecha: 2026-12-14
-- Pensado para correr en Supabase vuhjqjdpqievjdbacoge
-- Compatible con migración futura a la base del portal de Pablo
-- =============================================================

-- 1. Proyectos/obras (copia de compras_gp_proyectos del portal)
-- Cuando se migre, esta tabla se reemplaza por un FK a compras_gp_proyectos
CREATE TABLE IF NOT EXISTS proyectos (
  id          bigint PRIMARY KEY,
  codigo      text NOT NULL UNIQUE,
  nombre      text NOT NULL,
  estado      text NOT NULL DEFAULT 'en_curso',
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Insertar los 5 proyectos en curso del portal
INSERT INTO proyectos (id, codigo, nombre, estado) VALUES
  (1, 'IF4417', '4417 - FLUOR VICUÑA - OFICINAS ALBARDÓN', 'en_curso'),
  (5, 'IF4430', 'IF4430-4HOUSING-2DO LOTE REBUILDING-9 TRAILERS', 'en_curso'),
  (4, 'OE-V-4432-03', 'OE-V-4432-03 · OFICINAS VILLA MARTELLI — SECINT', 'en_curso'),
  (6, 'OE-V-4450-01', 'OE-V-4450-01 · SALA DE REUNIONES — SECINT', 'en_curso'),
  (7, 'OE-V-4454-01', 'OE-V-4454-01 · Pañol 20 pies — 4HOUSING', 'en_curso')
ON CONFLICT (id) DO NOTHING;

-- 2. Enriquecer cost_centers con FK a proyecto (para obras)
ALTER TABLE cost_centers ADD COLUMN IF NOT EXISTS proyecto_id bigint REFERENCES proyectos(id);
ALTER TABLE cost_centers ADD COLUMN IF NOT EXISTS comprador_id uuid REFERENCES profiles(id);

-- 3. Enriquecer providers con campos del portal
ALTER TABLE providers ADD COLUMN IF NOT EXISTS codigo_tango text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS provincia text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS actividad text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS condicion_iva text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS domicilio text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS origen text DEFAULT 'tango';

-- Índice para buscar por código Tango (lo usa Compras en el portal)
CREATE INDEX IF NOT EXISTS idx_providers_codigo_tango ON providers (codigo_tango) WHERE codigo_tango IS NOT NULL;

-- 4. Enriquecer invoices: proveedor_cod para vincular con Tango
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS proveedor_cod text;
-- Estado "cargada" para cuando se pasa a Tango
-- (si el check constraint lo permite; si no, hay que recrear el enum)
DO $$
BEGIN
  -- Intentar agregar 'cargada' al check si es un text check
  -- Si es enum, esto falla silenciosamente
  BEGIN
    ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_state_check;
    ALTER TABLE invoices ADD CONSTRAINT invoices_state_check
      CHECK (state IN ('en_buzon','con_comprador','con_admin','aprobada','rechazada','cargada'));
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cargada_en timestamptz;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cargada_por uuid REFERENCES profiles(id);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS ref_tango text;

-- 5. Tarjetas corporativas
CREATE TABLE IF NOT EXISTS tarjetas (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre      text NOT NULL,
  ultimos4    text,
  titular_id  uuid NOT NULL REFERENCES profiles(id),
  activa      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- RLS para tarjetas
ALTER TABLE tarjetas ENABLE ROW LEVEL SECURITY;
CREATE POLICY tarjetas_read ON tarjetas FOR SELECT USING (true);
CREATE POLICY tarjetas_admin ON tarjetas FOR ALL USING (is_admin());

-- 6. Vincular invoices con tarjeta
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tarjeta_id bigint REFERENCES tarjetas(id);

-- 7. Función norm_concepto (si no existe ya)
CREATE OR REPLACE FUNCTION norm_concepto(t text) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(
    regexp_replace(lower(trim(t)), '\s+', ' ', 'g'),
    '^[0-9a-z]{1,4}\s*-\s*', ''
  )
$$;

-- 8. Índice único para evitar facturas duplicadas
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_no_dup
  ON invoices (cuit, tipo_comprobante, nro_comprobante)
  WHERE nro_comprobante IS NOT NULL AND state <> 'rechazada';

-- 9. Vista para facilitar la migración: mapeo invoice → proveedor del portal
CREATE OR REPLACE VIEW v_invoices_proveedor AS
SELECT i.*, p.codigo_tango, p.razon_social AS prov_razon, p.condicion_iva, p.provincia AS prov_provincia
FROM invoices i
LEFT JOIN providers p ON p.cuit = i.cuit;
