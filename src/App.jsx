import { useState, useMemo, useEffect, useRef } from 'react';
import { supabase } from './supabaseClient';
import { useSession, useProfile } from './lib/auth';
import { useInvoices, useCostCenters, useProfiles, useTarjetas, uploadInvoicePhoto, resizeImage, fileToBase64, runOCR, logEvent } from './lib/db';
import { Login } from './components/Login';
import { InvoiceForm, money } from './components/InvoiceForm';
import { InvoiceList, TARJETAS, normConcepto } from './components/shared';
import CompradorPane from './components/CompradorPane';
import AdminPane from './components/AdminPane';

function Loading() { return <div className="min-h-screen flex items-center justify-center text-slate-500">Cargando...</div>; }

export default function App() {
  const { session, loading: sl } = useSession();
  const { profile, roles, loading: pl } = useProfile(session);
  if (sl) return <Loading />;
  if (!session) return <Login />;
  if (pl || !profile) return <Loading />;
  return <MainApp profile={profile} roles={roles} />;
}

function MainApp({ profile, roles }) {
  const isAdmin = roles.includes('administracion');
  const isBuyer = roles.includes('comprador');
  const isCargador = roles.includes('cargador');
  const tabs = [];
  if (isCargador) tabs.push({ id: 'cargador', label: 'Cargador' });
  if (isBuyer || isAdmin) tabs.push({ id: 'comprador', label: 'Comprador' });
  if (isAdmin) tabs.push({ id: 'admin', label: 'Administracion' });
  const [tab, setTab] = useState(tabs[0]?.id || 'cargador');
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b sticky top-0 z-40">
        <div className="max-w-6xl mx-auto flex items-center gap-4 px-4 py-3 flex-wrap">
          <div className="font-bold text-slate-900">Recepcion de Facturas <span className="text-slate-400 font-normal text-sm">- ETEC</span></div>
          <nav className="flex gap-1 flex-1">{tabs.map(t => <button key={t.id} onClick={() => setTab(t.id)} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{t.label}</button>)}</nav>
          <div className="text-sm text-slate-600">{profile.nombre}</div>
          <button onClick={() => supabase.auth.signOut()} className="text-sm text-slate-500 hover:text-slate-900">Salir</button>
        </div>
      </header>
      <main className="max-w-6xl mx-auto p-4">
        {tab === 'cargador' && <CargadorPane profile={profile} roles={roles} />}
        {tab === 'comprador' && <CompradorPane profile={profile} roles={roles} />}
        {tab === 'admin' && <AdminPane profile={profile} roles={roles} />}
      </main>
    </div>
  );
}

function CargadorPane({ profile, roles }) {
  const { rows: costCenters } = useCostCenters();
  const { rows: allProfiles } = useProfiles();
  const { rows: myInvoices, reload } = useInvoices({ uploader_id: profile.id });
  const { rows: buyers } = useProfiles();
  const buyersList = buyers.filter(b => (b.user_roles || []).some(r => r.role === 'comprador' || r.role === 'administracion'));
  const [selected, setSelected] = useState(null);
  const tarjetaInvoices = useMemo(() => myInvoices.filter(i => i.forma_pago === 'tarjeta'), [myInvoices]);
  const byMonth = useMemo(() => {
    const g = {};
    for (const inv of tarjetaInvoices) {
      const d = inv.fecha_emision || inv.fecha_gasto || inv.created_at?.slice(0, 10);
      const key = d ? d.slice(0, 7) : 'sin-fecha';
      if (!g[key]) g[key] = [];
      g[key].push(inv);
    }
    return Object.entries(g).sort((a, b) => b[0].localeCompare(a[0]));
  }, [tarjetaInvoices]);
  const monthLabel = (yyyymm) => {
    if (yyyymm === 'sin-fecha') return 'Sin fecha';
    const [y, m] = yyyymm.split('-');
    const M = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
    return `${M[Number(m)-1]} ${y}`;
  };
  return (
    <div className="space-y-6">
      <UploadForm profile={profile} roles={roles} costCenters={costCenters} allProfiles={allProfiles} onDone={reload} />
      <section><h2 className="text-lg font-semibold text-slate-900 mb-3">Mis facturas</h2><InvoiceList rows={myInvoices} onOpen={setSelected} showState /></section>
      {tarjetaInvoices.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-slate-900 mb-3">Mi rendicion (tarjeta)</h2>
          <div className="space-y-4">{byMonth.map(([k, list]) => { const total = list.reduce((s, i) => s + (Number(i.total)||0), 0); return (
            <div key={k} className="bg-white rounded-xl border overflow-hidden">
              <div className="px-4 py-2 bg-slate-50 flex justify-between items-center"><div className="font-medium">{monthLabel(k)}</div><div className="text-sm text-slate-600">Total: <span className="font-mono font-semibold">{money(total)}</span></div></div>
              <InvoiceList rows={list} onOpen={setSelected} showState compact />
            </div>
          );})}</div>
        </section>
      )}
      {selected && <InvoiceForm invoice={selected} siblings={myInvoices} costCenters={costCenters} buyers={buyersList} currentProfile={profile} roles={roles} viewAs="cargador" onSave={reload} onClose={() => setSelected(null)} onNavigate={setSelected} />}
    </div>
  );
}

function PhotoPicker({ file, onChange }) {
  const camRef = useRef(null);
  const fileRef = useRef(null);
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    if (!file.type || !file.type.startsWith('image/')) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = e => { const f = e.target.files && e.target.files[0]; if (f) onChange(f); e.target.value = ''; };

  if (file) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    return (
      <div className="rounded-lg border bg-slate-50 p-3">
        <div className="flex items-center gap-3">
          {preview
            ? <img src={preview} alt="preview" className="w-16 h-16 object-cover rounded border" />
            : <div className="w-16 h-16 rounded border bg-white flex items-center justify-center text-2xl">{isPdf ? '📄' : '📎'}</div>}
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium truncate">{file.name || 'archivo'}</div>
            <div className="text-xs text-slate-500">{(file.size / 1024).toFixed(0)} KB</div>
          </div>
          <button type="button" onClick={() => onChange(null)} className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 rounded">Quitar</button>
        </div>
        <div className="flex gap-2 mt-3">
          <button type="button" onClick={() => camRef.current?.click()} className="flex-1 px-3 py-2 bg-white border rounded text-sm hover:bg-slate-100">📷 Sacar otra</button>
          <button type="button" onClick={() => fileRef.current?.click()} className="flex-1 px-3 py-2 bg-white border rounded text-sm hover:bg-slate-100">🖼️ Cambiar archivo</button>
        </div>
        <input ref={camRef} type="file" accept="image/*" capture="environment" onChange={pick} className="hidden" />
        <input ref={fileRef} type="file" accept="image/*,application/pdf" onChange={pick} className="hidden" />
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      <button type="button" onClick={() => camRef.current?.click()} className="flex flex-col items-center justify-center gap-1 px-3 py-4 bg-slate-900 text-white rounded-lg hover:bg-slate-800 text-sm font-medium">
        <span className="text-2xl leading-none">📷</span>
        <span>Sacar foto</span>
      </button>
      <button type="button" onClick={() => fileRef.current?.click()} className="flex flex-col items-center justify-center gap-1 px-3 py-4 bg-white border-2 border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 text-sm font-medium">
        <span className="text-2xl leading-none">🖼️</span>
        <span>Elegir archivo</span>
      </button>
      <input ref={camRef} type="file" accept="image/*" capture="environment" onChange={pick} className="hidden" />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" onChange={pick} className="hidden" />
    </div>
  );
}

function UploadForm({ profile, roles, costCenters, allProfiles = [], onDone }) {
  const isAdmin = (roles || []).includes('administracion');
  const { rows: allTarjetas } = useTarjetas();
  const misTarjetas = useMemo(() => allTarjetas.filter(t => t.titular_id === profile.id).map(t => t.alias), [allTarjetas, profile.id]);
  const cargadores = (allProfiles || []).filter(p => (p.user_roles || []).some(r => r.role === 'cargador'));
  const [file, setFile] = useState(null);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkFiles, setBulkFiles] = useState([]);
  const [bulkProgress, setBulkProgress] = useState({});
  const [ccId, setCcId] = useState('');
  const [formaPago, setFormaPago] = useState('efectivo');
  const [tipoCarga, setTipoCarga] = useState('factura');
  const [concepto, setConcepto] = useState('');
  const [total, setTotal] = useState('');
  const [cuotas, setCuotas] = useState(1);
  const [conOc, setConOc] = useState(false);
  const [ocNumero, setOcNumero] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ocrWarning, setOcrWarning] = useState('');
  const [tarjeta, setTarjeta] = useState('');
  const [titularId, setTitularId] = useState(profile.id);
  const [actAsId, setActAsId] = useState(profile.id);
  const tarjetasDelActual = useMemo(() => allTarjetas.filter(t => t.titular_id === actAsId).map(t => t.alias), [allTarjetas, actAsId]);
  useEffect(() => {
    if (!isAdmin) return;
    setTarjeta('');
    setTitularId(actAsId);
  }, [actAsId, isAdmin]);
  const enNombreDe = isAdmin && actAsId !== profile.id;

  async function processInvoiceFile(f, shared, setStatusFn) {
    try {
      setStatusFn && setStatusFn('Optimizando foto...');
      const resized = await resizeImage(f);
      setStatusFn && setStatusFn('Subiendo foto...');
      const photo_path = await uploadInvoicePhoto(resized, profile.id);
      let ocrFields = {};
      let conceptosNoClasif = [];
      let ocrWarning = null;
      if (shared.tipoCarga === 'factura') {
        setStatusFn && setStatusFn('Leyendo factura...');
        try {
          const b64 = await fileToBase64(resized);
          const d = await runOCR(b64, resized.type || 'image/jpeg');
          ocrFields = {
            tipo_comprobante: d.tipoComprobante || null, nro_comprobante: d.nroComprobante || null,
            razon_social: d.razonSocial || null, cuit: d.cuit || null, fecha_emision: d.fechaEmision || null,
            moneda: d.moneda || 'ARS', tipo_cambio: d.tipoCambio || null,
            subtotal_gravado: d.subtotalGravado || null, no_gravado: d.noGravado || null,
            iva: d.iva || null, iva_105: d.iva105 || null, iva_27: d.iva27 || null, percepcion_iva: d.percepcionIva || null,
            iibb_bsas: d.iibbBsAs || null, iibb_caba: d.iibbCaba || null,
            total: d.total || null, cae: d.cae || null, cai: d.cai || null,
          };
          ocrFields.ocr_raw = d;
          ocrFields.ocr_at = new Date().toISOString();
          const faltantes = [];
          if (!ocrFields.cuit && !ocrFields.razon_social) faltantes.push('proveedor');
          if (!ocrFields.total) faltantes.push('total');
          if (!ocrFields.nro_comprobante) faltantes.push('nro comprobante');
          if (faltantes.length >= 2) ocrWarning = 'lectura_parcial';
          conceptosNoClasif = Array.isArray(d.conceptosNoClasificados) ? d.conceptosNoClasificados : [];
          if (conceptosNoClasif.length) {
            const textosNorm = conceptosNoClasif.map(c => normConcepto(c.texto)).filter(Boolean);
            const { data: learned } = await supabase.from('learned_concepts').select('*').in('concepto_texto', textosNorm);
            const remaining = [];
            for (const c of conceptosNoClasif) {
              const rule = (learned || []).find(l => l.concepto_texto === normConcepto(c.texto));
              if (!rule) { remaining.push(c); continue; }
              if (rule.action === 'ignore') continue;
              if (rule.action === 'map' && rule.field_key) {
                ocrFields[rule.field_key] = Math.round(((Number(ocrFields[rule.field_key])||0) + (Number(c.monto)||0)) * 100) / 100;
              }
            }
            conceptosNoClasif = remaining;
          }
        } catch (err) {
          console.warn('OCR fail', err);
          ocrWarning = 'ocr_error';
        }
      }
      setStatusFn && setStatusFn('Guardando...');
      const initialState = shared.conOc ? 'con_admin' : 'en_buzon';
      const uploaderId = isAdmin ? shared.actAsId : profile.id;
      const payload = {
        tipo_carga: shared.tipoCarga, cost_center_id: shared.ccId, forma_pago: shared.formaPago, photo_path,
        uploader_id: uploaderId, state: initialState, con_oc: shared.conOc,
        oc_numero: shared.conOc ? shared.ocNumero.trim() : null,
        cuotas: shared.formaPago === 'tarjeta' ? Number(shared.cuotas)||1 : 1,
        tarjeta: shared.formaPago === 'tarjeta' ? (shared.tarjeta || null) : null,
        titular_id: shared.formaPago === 'tarjeta' ? (shared.titularId || uploaderId) : null,
        ...ocrFields,
      };
      if (shared.tipoCarga === 'gasto_sin_factura') {
        payload.concepto = shared.concepto; payload.total = shared.total || null;
        payload.fecha_gasto = new Date().toISOString().slice(0,10);
      }
      let { data, error } = await supabase.from('invoices').insert(payload).select().single();
      if (error && /(tarjeta|titular_id)/i.test(error.message || '')) {
        const { tarjeta: _t, titular_id: _ti, ...safe } = payload;
        ({ data, error } = await supabase.from('invoices').insert(safe).select().single());
      }
      if (error) throw error;
      await logEvent(data.id, profile.id, 'uploaded', shared.enNombreDe ? `en nombre de ${(cargadores.find(c => c.id === shared.actAsId) || {}).nombre || ''}` : null);
      if (conceptosNoClasif.length) {
        await supabase.from('learning_inbox').insert(conceptosNoClasif.map(c => ({
          concepto_texto: (c.texto || '').trim(), monto: Number(c.monto) || null, invoice_id: data.id, status: 'new',
        })));
      }
      return { ok: true, invoice_id: data.id, ocrWarning };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  }

  async function submit(e) {
    e.preventDefault();
    const shared = { tipoCarga, ccId, formaPago, conOc, ocNumero, cuotas, tarjeta, titularId, actAsId, enNombreDe, concepto, total };
    if (!ccId) { alert('Elegi centro de costo'); return; }
    if (conOc && !ocNumero.trim()) { alert('Cargar el numero de OC'); return; }

    if (bulkMode) {
      if (!bulkFiles.length) { alert('Elegi los archivos'); return; }
      setBusy(true);
      setStatus(`Procesando 0/${bulkFiles.length}...`);
      const CONC = 3;
      let done = 0, ok = 0, fail = 0;
      const queue = [...bulkFiles];
      async function worker() {
        while (queue.length) {
          const f = queue.shift();
          setBulkProgress(p => ({ ...p, [f.name]: { state: 'procesando' } }));
          const r = await processInvoiceFile(f, shared, null);
          done++;
          if (r.ok) { ok++; setBulkProgress(p => ({ ...p, [f.name]: { state: 'ok' } })); }
          else { fail++; setBulkProgress(p => ({ ...p, [f.name]: { state: 'error', error: r.error } })); }
          setStatus(`Procesando ${done}/${bulkFiles.length} (${ok} OK, ${fail} error)...`);
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONC, bulkFiles.length) }, worker));
      setStatus(`Terminado: ${ok} OK, ${fail} con error.`);
      onDone();
      setBusy(false);
      return;
    }

    if (!file && tipoCarga === 'factura') { alert('Sube una foto de la factura'); return; }
    setBusy(true);
    const r = await processInvoiceFile(file, shared, setStatus);
    if (r.ok) {
      setFile(null); setConcepto(''); setTotal(''); setCcId(''); setConOc(false); setOcNumero(''); setCuotas(1); setTarjeta(''); setTitularId(profile.id); setActAsId(profile.id);
      onDone();
      if (r.ocrWarning === 'ocr_error') {
        setOcrWarning('La foto se guardo correctamente pero no se pudo leer automaticamente. Puede completar los datos a mano desde "Mis facturas", o reintentar el OCR desde ahi.');
        setStatus('');
      } else if (r.ocrWarning === 'lectura_parcial') {
        setOcrWarning('La foto se guardo pero la lectura automatica fue parcial. Revise los datos en "Mis facturas" y complete lo que falte.');
        setStatus('');
      } else {
        setStatus('Listo! ' + (conOc ? 'Fue directo a Administracion.' : 'Espera derivacion.'));
        setOcrWarning('');
        setTimeout(() => setStatus(''), 4000);
      }
    } else {
      alert('Error: ' + r.error);
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="bg-white rounded-xl border p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">Subir factura</h2>
        {isAdmin && (
          <label className="flex items-center gap-2 text-xs bg-purple-50 border border-purple-200 rounded-lg px-2 py-1 cursor-pointer" title="Solo admin - temporal para poblar mapeos">
            <input type="checkbox" checked={bulkMode} onChange={e => { setBulkMode(e.target.checked); setBulkProgress({}); }} />
            <span className="font-medium text-purple-800">Modo lote</span>
          </label>
        )}
      </div>
      {!bulkMode && (
        <div className="flex gap-2">
          <button type="button" onClick={() => setTipoCarga('factura')} className={`px-3 py-1.5 rounded text-sm ${tipoCarga === 'factura' ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>Con factura A/C</button>
          <button type="button" onClick={() => setTipoCarga('gasto_sin_factura')} className={`px-3 py-1.5 rounded text-sm ${tipoCarga === 'gasto_sin_factura' ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>Sin factura</button>
        </div>
      )}
      {!bulkMode && (
        <>
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
            <span className="text-base leading-none">📌</span>
            <div>
              <b>Si pagó con tarjeta:</b> pegue la cuponera del POS <b>DETRÁS</b> de la factura y saque una sola foto de la factura. <span className="text-amber-800">La cuponera sola no es un comprobante — va siempre junto a la factura.</span>
            </div>
          </div>
          <div><label className="block text-sm font-medium mb-1">Foto {tipoCarga === 'gasto_sin_factura' && '(opcional)'}</label><PhotoPicker file={file} onChange={setFile} /></div>
        </>
      )}
      {bulkMode && (
        <div className="rounded-lg border-2 border-dashed border-purple-300 bg-purple-50 p-4 space-y-3">
          <div className="text-xs text-purple-900">
            <b>Modo lote (temporal, solo admin):</b> selecciona muchas facturas de una y se procesan en paralelo (3 en simultaneo). Todas comparten el centro de costo y forma de pago elegidos abajo. Sirve para poblar los mapeos del OCR con datos reales.
          </div>
          <input type="file" multiple accept="image/*,application/pdf" onChange={e => { const fs = Array.from(e.target.files || []); setBulkFiles(fs); setBulkProgress({}); }} className="block w-full text-sm" />
          {bulkFiles.length > 0 && (
            <div className="text-sm">
              <div className="font-medium mb-1">{bulkFiles.length} archivo{bulkFiles.length !== 1 ? 's' : ''} seleccionado{bulkFiles.length !== 1 ? 's' : ''}</div>
              <div className="max-h-64 overflow-y-auto border rounded bg-white divide-y text-xs">
                {bulkFiles.map(f => {
                  const p = bulkProgress[f.name];
                  const badge = !p ? { bg: 'bg-slate-100', text: 'text-slate-600', label: 'pendiente' }
                    : p.state === 'ok' ? { bg: 'bg-emerald-100', text: 'text-emerald-800', label: 'OK' }
                    : p.state === 'error' ? { bg: 'bg-rose-100', text: 'text-rose-800', label: 'error' }
                    : { bg: 'bg-amber-100', text: 'text-amber-800', label: 'procesando...' };
                  return (
                    <div key={f.name} className="flex items-center justify-between gap-2 px-2 py-1">
                      <span className="truncate flex-1">{f.name}</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-medium ${badge.bg} ${badge.text}`}>{badge.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      {tipoCarga === 'gasto_sin_factura' && <>
        <div><label className="block text-sm font-medium mb-1">Concepto</label><input required value={concepto} onChange={e => setConcepto(e.target.value)} className="w-full border rounded px-2 py-1" placeholder="Ej: Suscripcion Adobe" /></div>
        <div><label className="block text-sm font-medium mb-1">Monto</label><input type="number" step="0.01" value={total} onChange={e => setTotal(e.target.value)} className="w-full border rounded px-2 py-1" /></div>
      </>}
      <div><label className="block text-sm font-medium mb-1">Centro de costo</label><select required value={ccId} onChange={e => setCcId(e.target.value)} className="w-full border rounded px-2 py-1"><option value="">Elegi...</option>{costCenters.map(cc => <option key={cc.id} value={cc.id}>{cc.codigo} - {cc.nombre}</option>)}</select></div>
      <div><label className="block text-sm font-medium mb-1">Forma de pago <span className="text-rose-500">*</span></label><div className="flex gap-2">{[['efectivo','Efectivo'],['tarjeta','Tarjeta'],['transferencia','Transf. u otro']].map(([fp,label]) => <button type="button" key={fp} onClick={() => setFormaPago(fp)} className={`flex-1 px-3 py-2 rounded text-sm border ${formaPago === fp ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200'}`}>{label}</button>)}</div></div>
      {formaPago === 'tarjeta' && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-3">
          {isAdmin && <div className="text-xs text-slate-700">Cargando como admin - puede elegir la tarjeta y el titular libremente.</div>}
          <div>
            <label className="block text-sm font-medium mb-1">Tarjeta <span className="text-rose-500">*</span></label>
            {isAdmin
              ? <div className="grid grid-cols-2 gap-2">{TARJETAS.map(t => <button type="button" key={t} onClick={() => setTarjeta(t)} className={`px-3 py-2 rounded text-sm border ${tarjeta === t ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200'}`}>{t}</button>)}</div>
              : misTarjetas.length > 0
                ? <div className="grid grid-cols-2 gap-2">{misTarjetas.map(t => <button type="button" key={t} onClick={() => setTarjeta(t)} className={`px-3 py-2 rounded text-sm border ${tarjeta === t ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200'}`}>{t}</button>)}</div>
                : <div className="px-3 py-2 bg-white rounded border text-sm text-slate-400">No tiene tarjetas asignadas. Consulte con un administrador.</div>}
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Titular de la tarjeta <span className="text-rose-500">*</span></label>
            {isAdmin
              ? <select value={titularId} onChange={e => setTitularId(e.target.value)} className="w-full border rounded px-2 py-1"><option value="">Elegir titular...</option>{cargadores.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
              : <div className="px-2 py-1 bg-white rounded border text-sm">{profile.nombre}</div>}
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Cantidad de cuotas</label>
            <input type="number" min="1" max="24" value={cuotas} onChange={e => setCuotas(e.target.value)} className="w-24 border rounded px-2 py-1" />
          </div>
        </div>
      )}
      {isAdmin && (
        <div className={`rounded-lg border p-3 ${enNombreDe ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'}`}>
          <label className="block text-sm font-medium mb-1">Cargar en nombre de <span className="text-xs text-slate-500 font-normal">(solo admin)</span></label>
          <select value={actAsId} onChange={e => setActAsId(e.target.value)} className="w-full border rounded px-2 py-1">
            <option value={profile.id}>{profile.nombre} (yo)</option>
            {cargadores.filter(c => c.id !== profile.id).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          {enNombreDe && <div className="text-xs text-amber-800 mt-1">La factura queda registrada como cargada por {(cargadores.find(c => c.id === actAsId) || {}).nombre}, y el historial anota que la subiste vos en su nombre.</div>}
        </div>
      )}
      <div className="border-t pt-4">
        <label className="flex items-start gap-2 cursor-pointer"><input type="checkbox" checked={conOc} onChange={e => setConOc(e.target.checked)} className="mt-1" /><div><div className="font-medium text-sm">La factura ya tiene una OC asociada</div><div className="text-xs text-slate-500">Va directo a Administracion (saltea comprador).</div></div></label>
        {conOc && <div className="mt-2"><label className="block text-xs text-slate-500 mb-1">Numero de OC</label><input value={ocNumero} onChange={e => setOcNumero(e.target.value)} className="w-full border rounded px-2 py-1" placeholder="Ej: OC-2026-0123" /></div>}
      </div>
      {ocrWarning && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 flex items-start gap-2">
          <span className="text-lg leading-none">📋</span>
          <div className="flex-1">
            <div className="text-sm text-amber-800">{ocrWarning}</div>
            <button type="button" onClick={() => setOcrWarning('')} className="mt-1 text-xs text-amber-600 underline">Cerrar</button>
          </div>
        </div>
      )}
      {status && <div className="text-sm p-3 rounded bg-emerald-50 text-emerald-800">{status}</div>}
      <button disabled={busy} className="px-4 py-2 bg-slate-900 text-white rounded font-medium disabled:opacity-50">{busy ? 'Procesando...' : 'Enviar'}</button>
    </form>
  );
}
