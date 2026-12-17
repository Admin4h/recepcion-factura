-- Tabla para trackear el uso y costo del OCR
CREATE TABLE IF NOT EXISTS ocr_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz DEFAULT now(),
  model text,
  input_tokens integer DEFAULT 0,
  output_tokens integer DEFAULT 0,
  cost_usd numeric(10,6) DEFAULT 0
);

-- Habilitar RLS y dar acceso
ALTER TABLE ocr_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ocr_usage_insert" ON ocr_usage FOR INSERT WITH CHECK (true);
CREATE POLICY "ocr_usage_read" ON ocr_usage FOR SELECT USING (true);
