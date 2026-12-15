# Migraciones — Recepción de Facturas

## Orden de ejecución

Correr cada archivo en el **SQL Editor** de Supabase (`vuhjqjdpqievjdbacoge`),
en este orden:

| # | Archivo | Qué hace |
|---|---------|----------|
| 1 | `001_enrich_schema.sql` | Crea tabla `proyectos`, tabla `tarjetas`, enriquece `providers` con campos del portal (provincia, actividad, IVA, domicilio, código Tango), agrega columnas a `invoices` (proveedor_cod, cargada_en/por, ref_tango, tarjeta_id), estado "cargada", índice anti-duplicados, función `norm_concepto`, vista `v_invoices_proveedor` |
| 2 | `002_tarjetas_iniciales.sql` | Carga las tarjetas corporativas con sus titulares (Visa Macro, Visa Santander, Visa Galicia, Amex). Busca titulares por nombre en `profiles` |
| 3 | `003_import_providers_portal.sql` | Upsert de los primeros 4.000 proveedores del portal (por CUIT) |
| 4 | `003b_import_providers_rest.sql` | Upsert de los 837 proveedores restantes |

## Preparado para migrar a la base de Pablo

Cuando se decida integrar al portal:

1. Las tablas `proyectos` y `providers` se reemplazan por FKs a `compras_gp_proyectos` y `compras_proveedores`
2. `profiles` + `user_roles` se reemplazan por `perfiles` + `perfiles_sector`
3. Las tablas propias (`invoices`, `invoice_events`, `learning_inbox`, `learned_concepts`, `tarjetas`) se renombran con prefijo `adminfin_fact_`
4. El bucket de Storage `invoice-photos` se mueve al proyecto del portal

## Notas

- Los archivos `003*` son grandes (~5000 líneas). Si el SQL Editor de Supabase se traba, copiar y pegar por bloques de 500 líneas.
- El campo `providers.cuit` debe tener un índice UNIQUE para que el ON CONFLICT funcione. Si no existe, crear antes: `CREATE UNIQUE INDEX IF NOT EXISTS idx_providers_cuit ON providers (cuit);`
