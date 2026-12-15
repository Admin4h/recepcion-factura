-- =============================================================
-- Migración 005: Tabla facturas_sin_oc (incidentes)
-- Réplica de compras_facturas_sin_oc del portal de Pablo
-- =============================================================

CREATE TABLE IF NOT EXISTS facturas_sin_oc (
  id              bigserial PRIMARY KEY,
  invoice_id      uuid REFERENCES invoices(id),
  proveedor_cod   text,
  proveedor       text,
  nro_factura     text,
  fecha_factura   date,
  monto           numeric,
  moneda          text DEFAULT 'ARS',
  comprador       text,
  estado          text NOT NULL DEFAULT 'Sin asignar',
  oc_numero       text,
  oc_informada_por text,
  oc_informada_en timestamptz,
  pedir_pago      boolean DEFAULT false,
  historial       jsonb DEFAULT '[]'::jsonb,
  creado_por      text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fsinoc_estado ON facturas_sin_oc (estado);
CREATE INDEX IF NOT EXISTS idx_fsinoc_invoice ON facturas_sin_oc (invoice_id);

GRANT SELECT, INSERT, UPDATE ON facturas_sin_oc TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE facturas_sin_oc_id_seq TO authenticated;

ALTER TABLE facturas_sin_oc ENABLE ROW LEVEL SECURITY;

CREATE POLICY "facturas_sin_oc_read" ON facturas_sin_oc
  FOR SELECT TO authenticated USING (true);

CREATE POLICY "facturas_sin_oc_insert" ON facturas_sin_oc
  FOR INSERT TO authenticated WITH CHECK (true);

CREATE POLICY "facturas_sin_oc_update" ON facturas_sin_oc
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
