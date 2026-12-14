-- =============================================================
-- Migración 001 v2: Ajustada al schema real existente
-- Correr en SQL Editor de Supabase vuhjqjdpqievjdbacoge
-- =============================================================

-- 1. Tabla proyectos/obras (copia del portal, para después migrar)
CREATE TABLE IF NOT EXISTS proyectos (
  id          bigint PRIMARY KEY,
  codigo      text NOT NULL UNIQUE,
  nombre      text NOT NULL,
  estado      text NOT NULL DEFAULT 'en_curso',
  created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO proyectos (id, codigo, nombre, estado) VALUES
  (1, 'IF4417', '4417 - FLUOR VICUÑA - OFICINAS ALBARDÓN', 'en_curso'),
  (5, 'IF4430', 'IF4430-4HOUSING-2DO LOTE REBUILDING-9 TRAILERS', 'en_curso'),
  (4, 'OE-V-4432-03', 'OE-V-4432-03 · OFICINAS VILLA MARTELLI — SECINT', 'en_curso'),
  (6, 'OE-V-4450-01', 'OE-V-4450-01 · SALA DE REUNIONES — SECINT', 'en_curso'),
  (7, 'OE-V-4454-01', 'OE-V-4454-01 · Pañol 20 pies — 4HOUSING', 'en_curso')
ON CONFLICT (id) DO NOTHING;

-- 2. Enriquecer cost_centers con FK a proyecto
ALTER TABLE cost_centers ADD COLUMN IF NOT EXISTS proyecto_id bigint REFERENCES proyectos(id);

-- 3. Enriquecer providers con campos del portal
ALTER TABLE providers ADD COLUMN IF NOT EXISTS provincia text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS actividad text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS condicion_iva text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS domicilio text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS origen text DEFAULT 'tango';

-- Índice único en CUIT (necesario para el upsert de proveedores)
-- Si hay CUITs duplicados, esto falla. En ese caso correr antes:
--   DELETE FROM providers a USING providers b
--   WHERE a.id > b.id AND a.cuit = b.cuit;
CREATE UNIQUE INDEX IF NOT EXISTS idx_providers_cuit_uniq ON providers (cuit) WHERE cuit IS NOT NULL;

-- 4. Enriquecer tarjetas con titular
ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS titular_id uuid REFERENCES profiles(id);
ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS ultimos4 text;

-- 5. Enriquecer invoices
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS proveedor_cod text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cargada_en timestamptz;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cargada_por uuid REFERENCES profiles(id);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS ref_tango text;

-- Agregar estado 'cargada' al enum (si es enum)
DO $$
BEGIN
  -- state es un enum USER-DEFINED, hay que agregar el valor
  ALTER TYPE invoice_state ADD VALUE IF NOT EXISTS 'cargada';
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'No se pudo agregar cargada al enum: %', SQLERRM;
END $$;

-- 6. Índice anti-duplicados de facturas
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_no_dup
  ON invoices (cuit, tipo_comprobante, nro_comprobante)
  WHERE nro_comprobante IS NOT NULL AND state <> 'rechazada';

-- 7. Función norm_concepto
CREATE OR REPLACE FUNCTION norm_concepto(t text) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(
    regexp_replace(lower(trim(t)), '\s+', ' ', 'g'),
    '^[0-9a-z]{1,4}\s*-\s*', ''
  )
$$;

-- 8. Vista invoices con datos del proveedor
CREATE OR REPLACE VIEW v_invoices_proveedor AS
SELECT i.*, p.codigo AS prov_codigo, p.razon_social AS prov_razon,
       p.condicion_iva, p.provincia AS prov_provincia
FROM invoices i
LEFT JOIN providers p ON p.cuit = i.cuit;
