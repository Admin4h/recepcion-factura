# Recepción de Facturas → base del portal 4housing

Propuesta de modelo de datos para llevar la app `recepcion-factura` (hoy en el Supabase `vuhjqjdpqievjdbacoge`)
a la base del portal, como módulo nuevo del sector **adminfin**. Fecha: 2026-12-14.

## 1. Qué se reutiliza del portal (no se duplica)

| Hoy en recepcion-factura | Pasa a usar en el portal | Cómo se vincula |
|---|---|---|
| `profiles` + `user_roles` (cargador / comprador / administracion) | `perfiles` + `perfiles_sector` (sector `adminfin`) | Nuevas claves en `permisos`: `facturas_cargar`, `facturas_comprar`, `facturas_admin`, `facturas_carga_sistema` |
| `providers` (4.596 importados de Tango) | `compras_proveedores` (4.837 filas, con `codigo` y `cuit`) | `proveedor_cod` + `cuit` en el comprobante. El OCR busca por CUIT |
| N° de OC escrito a mano | `compras_gp_oc` (`oc_numero`, `proveedor_cod`, `comprador`, `proyecto_id`) | `oc_numero` texto, validado contra `compras_gp_oc` al verificar OC |
| `cost_centers` (7 generales) | `compras_gp_proyectos` (obras) + tabla propia para centros generales | `adminfin_fact_centros.proyecto_id` opcional |
| Aprobada → pago | `compras_solicitudes_pago` (ya tiene `nro_factura`, `oc_numero`, `adjunto_path`, `iva_fac`, `total_fac`) | `solicitud_pago_id` en el comprobante. Al aprobar una factura de transferencia se puede generar la solicitud |

**A definir con Pablo:** `compras_facturas_sin_oc` (5 filas, todas "Cerrada") cubre parte del mismo circuito
(factura sin OC → comprador informa OC → pedir pago). Opciones: (a) el módulo nuevo la reemplaza y se deja de usar,
(b) cuando una factura sin OC se deriva al comprador, se crea también la fila ahí para que Compras la vea en su pantalla.

## 2. Tablas nuevas (prefijo `adminfin_fact_`)

```sql
-- Centros de costo generales (STOCK-NQN, ESTRUCTURA, EPP…) y obras (apuntando a compras_gp_proyectos)
create table adminfin_fact_centros (
  id            bigint generated always as identity primary key,
  codigo        text not null unique,
  nombre        text not null,
  proyecto_id   bigint references compras_gp_proyectos(id),   -- null = centro general
  comprador_id  uuid references perfiles(id),                 -- comprador por defecto para derivar
  activo        boolean not null default true,
  creado_en     timestamptz not null default now(),
  creado_por    text
);

-- Tarjetas corporativas y su titular
create table adminfin_fact_tarjetas (
  id          bigint generated always as identity primary key,
  nombre      text not null,              -- Visa Macro, Visa Santander, Visa Galicia, Amex
  ultimos4    text,
  titular_id  uuid not null references perfiles(id),
  activa      boolean not null default true,
  creado_en   timestamptz not null default now()
);

-- Comprobante (núcleo). Mismos campos que invoices de la app actual, en castellano y con FKs al portal
create table adminfin_fact_comprobantes (
  id                uuid primary key default gen_random_uuid(),
  tipo_carga        text not null default 'factura' check (tipo_carga in ('factura','gasto_sin_factura')),
  estado            text not null default 'en_buzon'
                    check (estado in ('en_buzon','con_comprador','con_admin','aprobada','rechazada','cargada')),
  motivo_rechazo    text,
  cargador_id       uuid not null references perfiles(id),
  comprador_id      uuid references perfiles(id),
  centro_id         bigint not null references adminfin_fact_centros(id),
  forma_pago        text not null check (forma_pago in ('efectivo','tarjeta','transferencia')),
  tarjeta_id        bigint references adminfin_fact_tarjetas(id),
  cuotas            int,
  con_oc            boolean not null default false,
  oc_numero         text,                                    -- se valida contra compras_gp_oc
  proveedor_cod     text,                                    -- compras_proveedores.codigo
  adjunto_path      text,                                    -- bucket adminfin-facturas
  adjunto_nombre    text,
  -- datos OCR
  tipo_comprobante  text, nro_comprobante text, razon_social text, cuit text,
  fecha_emision     date, moneda text default 'ARS', tipo_cambio numeric,
  cae text, cai text,
  subtotal_gravado  numeric, no_gravado numeric,
  iva numeric, iva_105 numeric, iva_27 numeric, percepcion_iva numeric,
  iibb_bsas numeric, iibb_caba numeric, total numeric,
  ocr_raw           jsonb, ocr_en timestamptz,
  -- gasto sin factura
  concepto text, fecha_gasto date,
  -- carga en Tango
  cargada_en        timestamptz, cargada_por uuid references perfiles(id), ref_tango text,
  solicitud_pago_id bigint references compras_solicitudes_pago(id),
  creado_en timestamptz not null default now(), creado_por text,
  actualizado_en timestamptz not null default now(), actualizado_por text
);
create index on adminfin_fact_comprobantes (estado);
create index on adminfin_fact_comprobantes (cuit);
create unique index adminfin_fact_dup on adminfin_fact_comprobantes (cuit, tipo_comprobante, nro_comprobante)
  where nro_comprobante is not null and estado <> 'rechazada';   -- evita cargar dos veces la misma factura

-- Historial de cada comprobante
create table adminfin_fact_eventos (
  id             bigint generated always as identity primary key,
  comprobante_id uuid not null references adminfin_fact_comprobantes(id) on delete cascade,
  actor_id       uuid not null references perfiles(id),
  accion         text not null,
  nota           text,
  creado_en      timestamptz not null default now()
);

-- Aprendizaje del OCR (se migran las 35+ reglas actuales tal cual)
create table adminfin_fact_conceptos_reglas (
  concepto_texto text primary key,       -- normalizado con norm_concepto()
  accion         text not null check (accion in ('map','ignore')),
  campo          text,                   -- iva, no_gravado, percepcion_iva, iibb_bsas, ...
  creado_en      timestamptz not null default now(), creado_por text
);
create table adminfin_fact_conceptos_bandeja (
  id             bigint generated always as identity primary key,
  comprobante_id uuid references adminfin_fact_comprobantes(id) on delete set null,
  concepto_texto text not null,
  monto          numeric,
  estado         text not null default 'new' check (estado in ('new','mapped','ignored')),
  campo          text,
  creado_en      timestamptz not null default now()
);

create or replace function norm_concepto(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(lower(trim(t)), '\s+', ' ', 'g'), '^[0-9a-z]{1,4}\s*-\s*', '')
$$;
```

## 3. Permisos (RLS)

Las políticas se escriben con las funciones que el portal ya use para leer `perfiles_sector.permisos`
(Pablo sabe cuáles son). La lógica a respetar es la que ya funciona hoy:

- **Leer**: cargador ve lo suyo; comprador ve lo asignado a él + lo que está `en_buzon`; `facturas_admin` ve todo.
- **Insertar**: `cargador_id = usuario actual`, o `facturas_admin` (carga "en nombre de" otro).
- **Actualizar**: comprador asignado, admin, o el cargador mientras siga `en_buzon`.
- **Borrar**: solo admin.
- **Tarjeta**: un no-admin solo puede usar tarjetas donde `titular_id` es él mismo.
- **Eventos**: lectura libre dentro del módulo; insertar solo con `actor_id = usuario actual`.

## 4. Lo que hay que mover además de tablas

1. **Bucket de Storage** `adminfin-facturas` (privado) para fotos/PDF.
2. **Edge function `ocr-factura` v13** a este proyecto, con su `ANTHROPIC_API_KEY`. Se agrega la búsqueda del
   proveedor en `compras_proveedores` por CUIT y se mantiene el guardarraíl del CUIT propio 30-70923081-2.
3. **Datos a migrar**: las reglas de `learned_concepts` (sí), los centros de costo (sí), usuarios (se mapean por email a
   `perfiles`). Las ~486 facturas de prueba del 28/09 **no** se migran.
4. **Pantallas**: Cargador / Comprador / Administración pasan a ser una sección "Facturas" dentro de adminfin en el portal.

## 5. Preguntas abiertas para Pablo

1. ¿Las tablas las crea él (migración en su repo) o se pueden crear desde acá? El conector "4housing Apps" no permite
   crear tablas.
2. ¿Qué hacemos con `compras_facturas_sin_oc`: se reemplaza o se alimenta desde el módulo nuevo?
3. ¿Al aprobar una factura de transferencia se genera automáticamente la `compras_solicitudes_pago`?
4. ¿Qué funciones/claves de permisos usa el portal en RLS, para escribir las políticas igual que el resto?
5. Repo del portal, para sumar las pantallas.
