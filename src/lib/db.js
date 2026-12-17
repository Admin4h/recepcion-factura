import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../supabaseClient';

export function useInvoices(filter = {}) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    let q = supabase.from('v_invoices_proveedor').select('*, uploader:uploader_id(nombre), buyer:buyer_id(nombre), cost_center:cost_center_id(codigo, nombre)').order('created_at', { ascending: false });
    if (filter.state) q = q.eq('state', filter.state);
    if (filter.uploader_id) q = q.eq('uploader_id', filter.uploader_id);
    if (filter.buyer_id) q = q.eq('buyer_id', filter.buyer_id);
    const { data } = await q;
    setRows(data || []);
    setLoading(false);
  }, [JSON.stringify(filter)]);
  useEffect(() => { reload(); }, [reload]);
  return { rows, loading, reload };
}

export function useCostCenters() {
  const [rows, setRows] = useState([]);
  const reload = useCallback(async () => {
    const { data } = await supabase.from('cost_centers').select('*').eq('activo', true).order('nombre');
    setRows(data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { rows, reload };
}

export function useTarjetas() {
  const [rows, setRows] = useState([]);
  const reload = useCallback(async () => {
    const { data } = await supabase.from('tarjetas').select('*, titular:titular_id(id, nombre)').order('alias');
    setRows(data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { rows, reload };
}

export async function asignarTarjetas(userId, tarjetaAliases) {
  await supabase.from('tarjetas').delete().eq('titular_id', userId);
  if (tarjetaAliases.length > 0) {
    const inserts = tarjetaAliases.map(alias => ({ alias, titular_id: userId }));
    await supabase.from('tarjetas').insert(inserts);
  }
}

export function useOrdenesCompra(proveedorCod) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    let q = supabase.from('ordenes_compra').select('*').order('oc_numero', { ascending: false });
    if (proveedorCod) q = q.eq('proveedor_cod', proveedorCod);
    const { data } = await q;
    setRows(data || []);
    setLoading(false);
  }, [proveedorCod]);
  useEffect(() => { reload(); }, [reload]);
  return { rows, loading, reload };
}

export async function buscarOCporProveedor(proveedorCod) {
  const { data } = await supabase.from('ordenes_compra').select('*').eq('proveedor_cod', proveedorCod).order('oc_numero');
  return data || [];
}

export function useIncidentes(estado) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    let q = supabase.from('facturas_sin_oc').select('*').order('creado_en', { ascending: false });
    if (estado) q = q.eq('estado', estado);
    const { data } = await q;
    setRows(data || []);
    setLoading(false);
  }, [estado]);
  useEffect(() => { reload(); }, [reload]);
  return { rows, loading, reload };
}

export async function crearIncidente({ invoice_id, proveedor_cod, proveedor, nro_factura, fecha_factura, monto, moneda, comprador, creado_por }) {
  const historial = [{ autor: creado_por, fecha: new Date().toISOString(), texto: comprador ? `Cargó la factura sin OC y la asignó a ${comprador}.` : 'Cargó la factura sin OC (sin asignar: para que la tome Compras).', estado_nuevo: comprador ? 'Asignada' : 'Sin asignar' }];
  const { data, error } = await supabase.from('facturas_sin_oc').insert({ invoice_id, proveedor_cod, proveedor, nro_factura, fecha_factura, monto, moneda: moneda || 'ARS', comprador, estado: comprador ? 'Asignada' : 'Sin asignar', historial, creado_por, creado_en: new Date().toISOString() }).select().single();
  if (error) throw error;
  return data;
}

export async function actualizarIncidente(id, { estado, comprador, oc_numero, texto, autor }) {
  const { data: current } = await supabase.from('facturas_sin_oc').select('historial').eq('id', id).single();
  const historial = [...(current?.historial || [])];
  const entry = { autor, fecha: new Date().toISOString() };
  if (texto) entry.texto = texto;
  if (estado) entry.estado_nuevo = estado;
  if (oc_numero) entry.texto = (entry.texto || '') + ` OC ${oc_numero}`;
  historial.push(entry);
  const updates = { historial, actualizado_en: new Date().toISOString() };
  if (estado) updates.estado = estado;
  if (comprador !== undefined) updates.comprador = comprador;
  if (oc_numero) { updates.oc_numero = oc_numero; updates.oc_informada_por = autor; updates.oc_informada_en = new Date().toISOString(); }
  const { error } = await supabase.from('facturas_sin_oc').update(updates).eq('id', id);
  if (error) throw error;
}

export function useProfiles() {
  const [rows, setRows] = useState([]);
  const reload = useCallback(async () => {
    const { data } = await supabase.from('profiles').select('*, user_roles(role)').order('nombre');
    setRows(data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { rows, reload };
}

export async function uploadInvoicePhoto(file, userId) {
  const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase();
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.${ext}`;
  const { error } = await supabase.storage.from('invoice-photos').upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}

export async function getPhotoUrl(path) {
  if (!path) return null;
  const { data } = await supabase.storage.from('invoice-photos').createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}

const MAX_IMG_PX = 1500;
export async function resizeImage(file) {
  if (file.type === 'application/pdf') return file;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width: w, height: h } = img;
      if (w <= MAX_IMG_PX && h <= MAX_IMG_PX) { resolve(file); return; }
      const scale = MAX_IMG_PX / Math.max(w, h);
      const nw = Math.round(w * scale), nh = Math.round(h * scale);
      const c = document.createElement('canvas'); c.width = nw; c.height = nh;
      c.getContext('2d').drawImage(img, 0, 0, nw, nh);
      c.toBlob(blob => {
        resolve(new File([blob], file.name, { type: 'image/jpeg' }));
      }, 'image/jpeg', 0.85);
    };
    img.onerror = () => resolve(file);
    img.src = URL.createObjectURL(file);
  });
}

export async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = reader.result;
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const OCR_MONTHLY_CAP_USD = 5;

export async function checkOcrBudget() {
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`;
  const { data } = await supabase.from('ocr_usage').select('cost_usd').gte('created_at', monthStart);
  const spent = (data || []).reduce((s, r) => s + (r.cost_usd || 0), 0);
  return { spent: Math.round(spent * 10000) / 10000, cap: OCR_MONTHLY_CAP_USD, remaining: Math.round((OCR_MONTHLY_CAP_USD - spent) * 10000) / 10000, blocked: spent >= OCR_MONTHLY_CAP_USD, warning: spent >= OCR_MONTHLY_CAP_USD * 0.8 };
}

export async function runOCR(base64, mimeType) {
  const budget = await checkOcrBudget();
  if (budget.blocked) throw new Error('Se alcanzo el tope mensual de OCR (USD ' + OCR_MONTHLY_CAP_USD + '). Las facturas se guardan con la foto pero sin lectura automatica.');
  const res = await fetch('https://vuhjqjdpqievjdbacoge.supabase.co/functions/v1/ocr-factura', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': 'sb_publishable_uON1ciEGIhZrNRdSoHrWjA_oK0YDTxM',
      'Authorization': 'Bearer sb_publishable_uON1ciEGIhZrNRdSoHrWjA_oK0YDTxM',
    },
    body: JSON.stringify({ imageBase64: base64, mimeType }),
  });
  if (!res.ok) throw new Error('OCR ' + res.status);
  const j = await res.json();
  if (j.error) throw new Error(j.error);
  const usage = j.usage || {};
  const inputTokens = usage.input_tokens || 3100;
  const outputTokens = usage.output_tokens || 500;
  const model = usage.model || 'claude-sonnet-4-5';
  const costUsd = (inputTokens * 3 / 1000000) + (outputTokens * 15 / 1000000);
  await supabase.from('ocr_usage').insert({ model, input_tokens: inputTokens, output_tokens: outputTokens, cost_usd: Math.round(costUsd * 10000) / 10000 }).catch(() => {});
  return j.data;
}

export function useOcrUsage() {
  const [data, setData] = useState(null);
  const reload = useCallback(async () => {
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`;
    const weekAgo = new Date(now - 7*24*60*60*1000).toISOString();
    const today = now.toISOString().slice(0, 10);
    const { data: rows } = await supabase.from('ocr_usage').select('*').order('created_at', { ascending: false });
    if (!rows) { setData({ today: 0, week: 0, month: 0, total: 0, cap: OCR_MONTHLY_CAP_USD, count_month: 0, rows: [] }); return; }
    let dToday = 0, dWeek = 0, dMonth = 0, dTotal = 0, cMonth = 0;
    for (const r of rows) {
      const c = r.cost_usd || 0;
      dTotal += c;
      if (r.created_at >= monthStart) { dMonth += c; cMonth++; }
      if (r.created_at >= weekAgo) dWeek += c;
      if ((r.created_at || '').slice(0, 10) === today) dToday += c;
    }
    setData({ today: Math.round(dToday*10000)/10000, week: Math.round(dWeek*10000)/10000, month: Math.round(dMonth*10000)/10000, total: Math.round(dTotal*10000)/10000, cap: OCR_MONTHLY_CAP_USD, count_month: cMonth, rows });
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { data, reload };
}

export async function logEvent(invoiceId, actorId, action, note) {
  await supabase.from('invoice_events').insert({ invoice_id: invoiceId, actor_id: actorId, action, note });
}

const ADMIN_USERS_URL = 'https://vuhjqjdpqievjdbacoge.supabase.co/functions/v1/admin-users';

async function adminCall(body) {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess?.session?.access_token;
  const apikey = 'sb_publishable_uON1ciEGIhZrNRdSoHrWjA_oK0YDTxM';
  const res = await fetch(ADMIN_USERS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': apikey,
      'Authorization': `Bearer ${token || apikey}`,
    },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.ok === false) throw new Error(j.error || `admin-users HTTP ${res.status}`);
  return j;
}

export async function adminCreateUser({ email, password, nombre, roles }) {
  return adminCall({ action: 'create', email, password, nombre, roles });
}
export async function adminResetPassword(user_id, password) {
  return adminCall({ action: 'reset_password', user_id, password });
}
export async function adminDeleteUser(user_id) {
  return adminCall({ action: 'delete', user_id });
}

// -------- Tango Import (Cash Flow) --------
const TANGO_IMPORT_URL = 'https://vuhjqjdpqievjdbacoge.supabase.co/functions/v1/tango-import';

export async function adminTangoImport({ tipo, filename, file_b64 }) {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess?.session?.access_token;
  const apikey = 'sb_publishable_uON1ciEGIhZrNRdSoHrWjA_oK0YDTxM';
  const res = await fetch(TANGO_IMPORT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': apikey,
      'Authorization': `Bearer ${token || apikey}`,
    },
    body: JSON.stringify({ tipo, filename, file_b64 }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `tango-import HTTP ${res.status}`);
  return j;
}

// La vista cash_flow_ordenado ordena por fecha_valor con fallback al
// vencimiento, y trae el saldo acumulado y el flag de vencida ya
// calculados en la base. Si todavia no se corrio la migracion 05, cae
// a la tabla cruda sin romper la pantalla.
export function useCashFlowRows(filters = {}) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [legacy, setLegacy] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    let q = supabase.from('cash_flow_ordenado').select('*')
      .order('fecha_orden', { ascending: true, nullsFirst: false }).limit(1000);
    if (filters.concepto) q = q.eq('concepto', filters.concepto);
    if (filters.estado)   q = q.eq('estado', filters.estado);
    if (filters.desde)    q = q.gte('fecha_orden', filters.desde);
    if (filters.hasta)    q = q.lte('fecha_orden', filters.hasta);
    let { data, error } = await q;
    if (error) {
      setLegacy(true);
      let f = supabase.from('cash_flow_rows').select('*')
        .order('fecha_vto', { ascending: true }).limit(1000);
      if (filters.concepto) f = f.eq('concepto', filters.concepto);
      if (filters.desde)    f = f.gte('fecha_vto', filters.desde);
      if (filters.hasta)    f = f.lte('fecha_vto', filters.hasta);
      ({ data } = await f);
    } else {
      setLegacy(false);
    }
    setRows(data || []);
    setLoading(false);
  }, [JSON.stringify(filters)]);
  useEffect(() => { load(); }, [load]);
  return { rows, loading, legacy, reload: load };
}

export function useClients() {
  const [rows, setRows] = useState([]);
  const load = useCallback(async () => {
    const { data } = await supabase.from('clients').select('*').eq('activo', true).order('razon_social').limit(5000);
    setRows(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  return { rows, reload: load };
}

export function usePedidosAbiertos() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from('pedidos_abiertos').select('*')
      .eq('estado', 'abierto').order('fecha_pedido', { ascending: false }).limit(500);
    setRows(data || []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  return { rows, loading, reload: load };
}

export function useExcepciones(estado = 'abierta') {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from('excepciones').select('*')
      .eq('estado', estado).order('created_at', { ascending: false }).limit(300);
    setRows(data || []);
    setLoading(false);
  }, [estado]);
  useEffect(() => { load(); }, [load]);
  return { rows, loading, reload: load };
}

export async function resolverExcepcion(id, { estado, nota }) {
  const { data: sess } = await supabase.auth.getSession();
  const uid = sess?.session?.user?.id || null;
  const { error } = await supabase.from('excepciones').update({
    estado, nota: nota || null, resuelta_por: uid, resuelta_at: new Date().toISOString(),
  }).eq('id', id);
  if (error) throw error;
}

// Cambia los meses de vigencia de un pedido y deja constancia de que
// alguien los confirmo. Despues hay que volver a subir el reporte de
// pedidos para que se regeneren las cuotas proyectadas.
export async function actualizarVigenciaPedido(id, meses) {
  const { error } = await supabase.from('pedidos_abiertos').update({
    meses_vigencia: Math.max(1, Number(meses) || 1),
    vigencia_confirmada: true,
    updated_at: new Date().toISOString(),
  }).eq('id', id);
  if (error) throw error;
}

export function useImportBatches() {
  const [rows, setRows] = useState([]);
  const load = useCallback(async () => {
    const { data } = await supabase.from('import_batches').select('*').order('created_at', { ascending: false }).limit(50);
    setRows(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  return { rows, reload: load };
}
