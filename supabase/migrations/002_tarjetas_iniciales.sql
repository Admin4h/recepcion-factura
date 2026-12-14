-- =============================================================
-- Migración 002: Tarjetas corporativas iniciales
-- Correr DESPUÉS de crear los usuarios en profiles
-- Los titular_id hay que reemplazar por los UUID reales
-- =============================================================

-- Para insertar las tarjetas necesitamos los UUID de los titulares.
-- Este script usa una subconsulta por nombre. Si el nombre no existe
-- en profiles, la fila se salta (WHERE p.id IS NOT NULL).

-- Visa Macro
INSERT INTO tarjetas (nombre, titular_id)
SELECT 'Visa Macro', p.id FROM profiles p WHERE p.nombre = 'Alexis Carranza'
ON CONFLICT DO NOTHING;
INSERT INTO tarjetas (nombre, titular_id)
SELECT 'Visa Macro', p.id FROM profiles p WHERE p.nombre = 'Santiago Tesouro'
ON CONFLICT DO NOTHING;

-- Visa Santander
INSERT INTO tarjetas (nombre, titular_id)
SELECT 'Visa Santander', p.id FROM profiles p WHERE p.nombre = 'Alexis Carranza'
ON CONFLICT DO NOTHING;

-- Visa Galicia
INSERT INTO tarjetas (nombre, titular_id)
SELECT 'Visa Galicia', p.id FROM profiles p WHERE p.nombre = 'Valentina Quiencke'
ON CONFLICT DO NOTHING;

-- Amex
INSERT INTO tarjetas (nombre, titular_id)
SELECT 'Amex', p.id FROM profiles p WHERE p.nombre = 'Santiago Tesouro'
ON CONFLICT DO NOTHING;

-- NOTA: completar con los titulares reales según el Excel que cargó Alexis.
-- Estos son ejemplos basados en la info del handoff.
