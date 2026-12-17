import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { supabase } from './supabaseClient';
import { useSession, useProfile } from './lib/auth';
import { useInvoices, useCostCenters, useProfiles, useTarjetas, asignarTarjetas, useOrdenesCompra, buscarOCporProveedor, useIncidentes, crearIncidente, actualizarIncidente, uploadInvoicePhoto, resizeImage, fileToBase64, runOCR, logEvent, adminCreateUser, adminResetPassword, adminDeleteUser , adminTangoImport, useCashFlowRows, useImportBatches, useClients, usePedidosAbiertos, useExcepciones, resolverExcepcion, actualizarVigenciaPedido, useOcrUsage } from './lib/db';
import { Login } from './components/Login';
import { InvoiceForm, money } from './components/InvoiceForm';
import BancoMacroSheet from './components/BancoMacroSheet';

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

function CompradorPane({ profile, roles }) {
  const isAdmin = roles.includes('administracion');
  const { rows: costCenters } = useCostCenters();
  const { rows: buyers } = useProfiles();
  const buyersList = buyers.filter(b => (b.user_roles || []).some(r => r.role === 'comprador' || r.role === 'administracion'));
  const soloCompradores = buyers.filter(b => (b.user_roles || []).some(r => r.role === 'comprador'));
  const [actingId, setActingId] = useState(profile.id);
  const acting = actingId === profile.id ? profile : (buyers.find(b => b.id === actingId) || profile);
  const actingRoles = actingId === profile.id ? roles : Array.from(new Set([...(acting.user_roles || []).map(r => r.role), 'comprador']));
  const enNombreDe = actingId !== profile.id;
  const { rows: assigned, reload: reloadAssigned } = useInvoices({ buyer_id: actingId });
  const { rows: buzon, reload: reloadBuzon } = useInvoices({ state: 'en_buzon' });
  const [selected, setSelected] = useState(null);
  const reloadAll = () => { reloadAssigned(); reloadBuzon(); };
  const activas = assigned.filter(i => i.state === 'con_comprador');
  const historial = assigned.filter(i => i.state !== 'con_comprador');
  const titulo = enNombreDe ? `Asignadas a ${acting.nombre}` : 'Asignadas a mi';
  return (
    <div className="space-y-6">
      {isAdmin && (
        <div className={`flex flex-wrap items-center gap-2 p-3 rounded-lg border ${enNombreDe ? 'bg-amber-50 border-amber-300' : 'bg-white'}`}>
          <span className="text-sm font-medium text-slate-700">Ver y actuar como comprador:</span>
          <select value={actingId} onChange={e => { setActingId(e.target.value); setSelected(null); }} className="border rounded px-2 py-1 text-sm">
            <option value={profile.id}>{profile.nombre} (yo)</option>
            {soloCompradores.filter(b => b.id !== profile.id).map(b => <option key={b.id} value={b.id}>{b.nombre}</option>)}
          </select>
          {enNombreDe && <span className="text-sm text-amber-800">Todo lo que haga queda registrado a su nombre, en nombre de {acting.nombre}.</span>}
        </div>
      )}
      <section><h2 className="text-lg font-semibold text-slate-900 mb-3">{titulo} <span className="text-slate-400 font-normal text-sm">({activas.length})</span></h2><InvoiceList rows={activas} onOpen={setSelected} /></section>
      <section><h2 className="text-lg font-semibold text-slate-900 mb-3">Buzon general <span className="text-slate-400 font-normal text-sm">({buzon.filter(i => !i.con_oc).length})</span></h2><InvoiceList rows={buzon.filter(i => !i.con_oc)} onOpen={setSelected} /></section>
      <section><h2 className="text-lg font-semibold text-slate-900 mb-3">Historial <span className="text-slate-400 font-normal text-sm">({historial.length})</span></h2><InvoiceList rows={historial} onOpen={setSelected} showState /></section>
      {selected && <InvoiceForm invoice={selected} siblings={activas.concat(buzon).filter((v,i,a)=>a.findIndex(x=>x.id===v.id)===i)} costCenters={costCenters} buyers={buyersList} currentProfile={acting} realProfile={profile} roles={actingRoles} viewAs="comprador" onSave={reloadAll} onClose={() => setSelected(null)} onNavigate={setSelected} />}
    </div>
  );
}

function AdminPane({ profile, roles }) {
  const [sub, setSub] = useState('tablero');
  const { rows: allInvoices } = useInvoices();
  const [pendConcepts, setPendConcepts] = useState(0);
  const [incidentesCount, setIncidentesCount] = useState(0);
  useEffect(() => {
    supabase.from('learning_inbox').select('id', { count: 'exact', head: true }).eq('status', 'new').then(({ count }) => setPendConcepts(count || 0));
    supabase.from('facturas_sin_oc').select('id', { count: 'exact', head: true }).neq('estado', 'Cerrada').then(({ count }) => setIncidentesCount(count || 0));
  }, [sub]);
  const buzonCount = allInvoices.filter(i => i.state === 'en_buzon').length;
  const conAdminCount = allInvoices.filter(i => i.state === 'con_admin').length;
  const NAV = [
    { id: 'tablero', label: 'Tablero', icon: '📊' },
    { id: 'facturas', label: 'Buzón de ingreso', icon: '📥', badge: buzonCount || null },
    { id: 'verificar-oc', label: 'Verificar OC ref.', icon: '👁', badge: conAdminCount || null },
    { id: 'incidentes', label: 'Facturas sin OC', icon: '📋', badge: incidentesCount || null },
    { id: 'pagos', label: 'Pagos', icon: '💳', soon: true },
    { id: 'cargar-tc', label: 'Cargar sist. TC/Ef', icon: '🗄', soon: true },
    { id: 'cargar-resto', label: 'Cargar sist. Resto', icon: '🗄', soon: true },
    { id: 'conceptos', label: 'A clasificar', icon: '✨', badge: pendConcepts || null },
    { id: 'config', label: 'Configuración', icon: '⚙️' },
  ];
  const active = NAV.find(n => n.id === sub) || NAV[0];
  return (
    <div className="flex flex-col md:flex-row gap-4 md:gap-6">
      <aside className="md:w-60 md:flex-shrink-0">
        <nav className="bg-white rounded-xl border p-2 space-y-0.5 md:sticky md:top-4">
          {NAV.map(n => (
            <button key={n.id} onClick={() => !n.soon && setSub(n.id)} disabled={n.soon} className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-left transition ${sub === n.id ? 'bg-slate-900 text-white' : n.soon ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700 hover:bg-slate-100'}`}>
              <span className="text-base leading-none w-5">{n.icon}</span>
              <span className="flex-1 truncate">{n.label}</span>
              {n.badge != null && <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${sub === n.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>{n.badge}</span>}
              {n.soon && <span className="text-[9px] uppercase text-slate-400">Pronto</span>}
            </button>
          ))}
        </nav>
      </aside>
      <div className="flex-1 min-w-0">
        <div className="mb-4">
          <h1 className="text-2xl font-bold text-slate-900">{active.label}</h1>
          {sub === 'tablero' && <div className="text-sm text-slate-500 mt-0.5">Indicadores para hacer seguimiento del proceso.</div>}
          {sub === 'conceptos' && <div className="text-sm text-slate-500 mt-0.5">Conceptos que el OCR no supo dónde encajar. Al mapear uno, se aplica a todas las facturas que vengan.</div>}
          {sub === 'verificar-oc' && <div className="text-sm text-slate-500 mt-0.5">Facturas con estado "con_admin" para verificar si tienen orden de compra asociada.</div>}
          {sub === 'incidentes' && <div className="text-sm text-slate-500 mt-0.5">Facturas sin orden de compra en el sistema.</div>}
        </div>
        {sub === 'tablero' && <AdminTablero />}
        {sub === 'facturas' && <AdminFacturas profile={profile} roles={roles} />}
        {sub === 'verificar-oc' && <VerificarOC profile={profile} roles={roles} />}
        {sub === 'incidentes' && <IncidentesOC profile={profile} roles={roles} />}
        {sub === 'conceptos' && <AdminConceptos />}
        {sub === 'config' && <AdminConfig />}
        {sub === 'cashflow' && <AdminCashFlow roles={roles} />}
      </div>
    </div>
  );
}

// Sub-secciones dentro de Configuración: usuarios y centros de costo (por ahora).
function AdminConfig() {
  const [tab, setTab] = useState('usuarios');
  return (
    <div className="space-y-4">
      <div className="flex gap-2 border-b">
        {[['usuarios', 'Usuarios'], ['centros', 'Centros de costo'], ['costos-ocr', 'Costos OCR']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${tab === k ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>{l}</button>
        ))}
      </div>
      {tab === 'usuarios' && <AdminUsuarios />}
      {tab === 'centros' && <AdminCentros />}
      {tab === 'costos-ocr' && <AdminCostosOCR />}
    </div>
  );
}

function AdminCostosOCR() {
  const { data: usage } = useOcrUsage();
  if (!usage) return <div className="text-sm text-slate-500">Cargando...</div>;
  const pct = usage.cap > 0 ? Math.round(usage.month / usage.cap * 100) : 0;
  const barColor = pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border p-4 space-y-3">
        <div className="font-semibold text-slate-900">Consumo OCR</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-slate-50 rounded-lg p-3"><div className="text-xs text-slate-500">Hoy</div><div className="text-lg font-semibold">USD {usage.today.toFixed(4)}</div></div>
          <div className="bg-slate-50 rounded-lg p-3"><div className="text-xs text-slate-500">Ultimos 7 dias</div><div className="text-lg font-semibold">USD {usage.week.toFixed(4)}</div></div>
          <div className="bg-slate-50 rounded-lg p-3"><div className="text-xs text-slate-500">Este mes</div><div className="text-lg font-semibold">USD {usage.month.toFixed(4)}</div><div className="text-xs text-slate-400">{usage.count_month} facturas</div></div>
          <div className="bg-slate-50 rounded-lg p-3"><div className="text-xs text-slate-500">Historico</div><div className="text-lg font-semibold">USD {usage.total.toFixed(4)}</div></div>
        </div>
        <div>
          <div className="flex justify-between text-xs text-slate-500 mb-1"><span>Tope mensual</span><span>USD {usage.month.toFixed(2)} / {usage.cap.toFixed(2)}</span></div>
          <div className="h-3 bg-slate-100 rounded-full overflow-hidden"><div className={`h-full ${barColor} rounded-full transition-all`} style={{ width: Math.min(pct, 100) + '%' }} /></div>
          {pct >= 100 && <div className="text-xs text-rose-600 mt-1 font-medium">Se alcanzo el tope. Las facturas se guardan pero sin lectura automatica hasta el proximo mes.</div>}
          {pct >= 80 && pct < 100 && <div className="text-xs text-amber-600 mt-1">Atencion: se uso el {pct}% del tope mensual.</div>}
        </div>
      </div>
      {usage.rows.length > 0 && (
        <div className="bg-white rounded-xl border overflow-hidden">
          <div className="px-4 py-2 font-semibold text-sm text-slate-900 border-b">Ultimas lecturas</div>
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr><th className="text-left px-3 py-1.5">Fecha</th><th className="text-left px-3 py-1.5">Modelo</th><th className="text-right px-3 py-1.5">Tokens</th><th className="text-right px-3 py-1.5">Costo</th></tr></thead>
              <tbody>{usage.rows.slice(0, 50).map((r, i) => (
                <tr key={i} className="border-t"><td className="px-3 py-1.5 text-slate-500">{(r.created_at||'').replace('T',' ').slice(0,16)}</td><td className="px-3 py-1.5">{(r.model||'').replace('claude-','')}</td><td className="px-3 py-1.5 text-right tabular-nums">{(r.input_tokens||0)+(r.output_tokens||0)}</td><td className="px-3 py-1.5 text-right tabular-nums">USD {(r.cost_usd||0).toFixed(4)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function AdminTablero() {
  const { rows: all } = useInvoices();
  const stats = useMemo(() => {
    const c = { en_buzon: 0, con_comprador: 0, con_admin: 0, aprobada: 0, rechazada: 0 };
    let totalMes = 0; let cantMes = 0;
    const now = new Date();
    const yyyymm = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
    for (const i of all) {
      c[i.state] = (c[i.state] || 0) + 1;
      const d = i.fecha_emision || i.fecha_gasto || i.created_at?.slice(0,10);
      if (d && d.startsWith(yyyymm) && i.state === 'aprobada') { totalMes += Number(i.total) || 0; cantMes++; }
    }
    const casosAbiertos = (c.en_buzon || 0) + (c.con_comprador || 0) + (c.con_admin || 0);
    const resueltosMes = cantMes; // aprobadas del mes en curso, aproximacion
    return { c, totalMes, cantMes, yyyymm, casosAbiertos, resueltosMes };
  }, [all]);
  const Card = ({ label, value, icon, tone = 'slate' }) => {
    const tones = {
      slate: 'text-slate-900', amber: 'text-amber-700', indigo: 'text-indigo-700',
      blue: 'text-blue-700', emerald: 'text-emerald-700', rose: 'text-rose-700',
    };
    return (
      <div className="bg-white rounded-xl border p-4 flex items-start justify-between">
        <div>
          <div className="text-xs uppercase text-slate-500 tracking-wide">{label}</div>
          <div className={`text-3xl font-bold mt-1 ${tones[tone]}`}>{value}</div>
        </div>
        <span className="text-slate-300 text-2xl leading-none">{icon}</span>
      </div>
    );
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-2 gap-3">
        <Card label="Casos abiertos" value={stats.casosAbiertos} icon="📥" />
        <Card label="Resueltos este mes" value={stats.resueltosMes} icon="✅" tone="emerald" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Card label="En buzon" value={stats.c.en_buzon || 0} icon="📥" tone="amber" />
        <Card label="Con comprador" value={stats.c.con_comprador || 0} icon="👤" tone="indigo" />
        <Card label="Con admin" value={stats.c.con_admin || 0} icon="⚙️" tone="blue" />
        <Card label="Aprobadas" value={stats.c.aprobada || 0} icon="✅" tone="emerald" />
        <Card label="Rechazadas" value={stats.c.rechazada || 0} icon="✕" tone="rose" />
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        <div className="bg-white rounded-xl border p-4">
          <div className="text-xs uppercase text-slate-500 tracking-wide">Aprobadas este mes ({stats.yyyymm})</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{stats.cantMes}</div>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <div className="text-xs uppercase text-slate-500 tracking-wide">Total facturado del mes</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{money(stats.totalMes)}</div>
        </div>
      </div>
    </div>
  );
}

function AdminFacturas({ profile, roles }) {
  const { rows: costCenters } = useCostCenters();
  const { rows: all, reload } = useInvoices();
  const { rows: buyers } = useProfiles();
  const buyersList = buyers.filter(b => (b.user_roles || []).some(r => r.role === 'comprador' || r.role === 'administracion'));
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState('todas');
  const filtered = filter === 'todas' ? all : all.filter(i => i.state === filter);
  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap">{[['todas','Todas'],['en_buzon','En buzon'],['con_comprador','Con comprador'],['con_admin','Con admin'],['aprobada','Aprobadas'],['rechazada','Rechazadas']].map(([k,l]) => <button key={k} onClick={() => setFilter(k)} className={`px-2 py-1 rounded text-xs ${filter === k ? 'bg-slate-800 text-white' : 'bg-white border'}`}>{l}</button>)}</div>
      <InvoiceList rows={filtered} onOpen={setSelected} showState />
      {selected && <InvoiceForm invoice={selected} siblings={filtered} costCenters={costCenters} buyers={buyersList} currentProfile={profile} roles={roles} viewAs="admin" onSave={reload} onClose={() => setSelected(null)} onNavigate={setSelected} />}
    </div>
  );
}

function VerificarOC({ profile, roles }) {
  const { rows: costCenters } = useCostCenters();
  const { rows: allProfiles } = useProfiles();
  const { rows: allInvoices, reload } = useInvoices({ state: 'con_admin' });
  const buyersList = allProfiles.filter(b => (b.user_roles || []).some(r => r.role === 'comprador' || r.role === 'administracion'));
  const [selected, setSelected] = useState(null);
  const [ocResults, setOcResults] = useState({});
  const [checking, setChecking] = useState(null);

  const verificarOC = async (invoice) => {
    if (!invoice.prov_codigo) {
      setOcResults(prev => ({ ...prev, [invoice.id]: { found: false, msg: 'Sin código de proveedor' } }));
      return;
    }
    setChecking(invoice.id);
    const ocs = await buscarOCporProveedor(invoice.prov_codigo);
    const activas = ocs.filter(o => o.estado_oc !== 'AUTORIZADA Y ANULADA');
    setOcResults(prev => ({ ...prev, [invoice.id]: { found: activas.length > 0, ocs: activas, msg: activas.length > 0 ? `${activas.length} OC encontrada(s)` : 'Sin OC' } }));
    setChecking(null);
  };

  return (
    <div className="space-y-4">
      {allInvoices.length === 0 && <div className="text-sm text-slate-500 bg-white rounded-xl border p-6 text-center">No hay facturas pendientes de verificar OC.</div>}
      <div className="bg-white rounded-xl border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2 text-left">Fecha</th><th className="px-3 py-2 text-left">Proveedor</th><th className="px-3 py-2 text-left">Cód.</th><th className="px-3 py-2 text-left">Comprobante</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2 text-center">OC</th><th className="px-3 py-2"></th></tr></thead>
          <tbody>{allInvoices.map(r => {
            const oc = ocResults[r.id];
            return (
              <tr key={r.id} className="border-t hover:bg-slate-50">
                <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.fecha_emision || '-'}</td>
                <td className="px-3 py-2 font-medium">{r.razon_social || r.concepto || '-'}</td>
                <td className="px-3 py-2 text-slate-500 text-xs">{r.prov_codigo || '-'}</td>
                <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.tipo_comprobante ? r.tipo_comprobante + ' ' : ''}{r.nro_comprobante || '-'}</td>
                <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{money(r.total, r.moneda)}</td>
                <td className="px-3 py-2 text-center">
                  {!oc && <button onClick={() => verificarOC(r)} disabled={checking === r.id} className="text-xs px-2 py-1 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">{checking === r.id ? '...' : 'Verificar'}</button>}
                  {oc && oc.found && <span className="text-xs px-2 py-0.5 rounded bg-green-100 text-green-700">{oc.msg}</span>}
                  {oc && !oc.found && <span className="text-xs px-2 py-0.5 rounded bg-red-100 text-red-700">{oc.msg}</span>}
                </td>
                <td className="px-3 py-2 text-right"><button onClick={() => setSelected(r)} className="text-indigo-600 hover:underline text-xs">Abrir</button></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      {selected && (() => {
        const oc = ocResults[selected.id];
        return (
          <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center pt-10 px-4 overflow-auto" onClick={() => setSelected(null)}>
            <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
              <div className="flex justify-between items-start">
                <div>
                  <h3 className="font-bold text-lg">{selected.razon_social || selected.concepto}</h3>
                  <div className="text-sm text-slate-500">{selected.tipo_comprobante} {selected.nro_comprobante} - {money(selected.total, selected.moneda)}</div>
                </div>
                <button onClick={() => setSelected(null)} className="text-slate-400 hover:text-slate-700 text-xl">&times;</button>
              </div>
              {oc && oc.found && (
                <div className="space-y-2">
                  <h4 className="font-semibold text-sm">Órdenes de compra encontradas:</h4>
                  <table className="w-full text-xs border">
                    <thead className="bg-slate-50"><tr><th className="px-2 py-1 text-left">OC</th><th className="px-2 py-1 text-left">Descripción</th><th className="px-2 py-1 text-right">Total</th><th className="px-2 py-1">Estado</th></tr></thead>
                    <tbody>{oc.ocs.map(o => (
                      <tr key={o.id} className="border-t"><td className="px-2 py-1 font-mono">{o.oc_numero}</td><td className="px-2 py-1">{o.descripcion}</td><td className="px-2 py-1 text-right font-mono">{money(o.total_ars)}</td><td className="px-2 py-1 text-center"><span className={`px-1.5 py-0.5 rounded text-[10px] ${o.estado_oc === 'CUMPLIDA' ? 'bg-green-100 text-green-700' : o.estado_oc === 'AUTORIZADA' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{o.estado_oc}</span></td></tr>
                    ))}</tbody>
                  </table>
                  <button onClick={async () => { await supabase.from('invoices').update({ state: 'aprobada', con_oc: true }).eq('id', selected.id); await logEvent(selected.id, profile.id, 'aprobada', 'OC verificada'); reload(); setSelected(null); }} className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm hover:bg-green-700">Aprobar (OC verificada)</button>
                </div>
              )}
              {oc && !oc.found && (
                <div className="space-y-3">
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">No se encontraron órdenes de compra para este proveedor ({selected.prov_codigo || 'sin código'}).</div>
                  <button onClick={async () => {
                    await crearIncidente({ invoice_id: selected.id, proveedor_cod: selected.prov_codigo, proveedor: selected.razon_social || selected.concepto, nro_factura: (selected.tipo_comprobante || '') + ' ' + (selected.nro_comprobante || ''), fecha_factura: selected.fecha_emision, monto: selected.total, moneda: selected.moneda, creado_por: profile.nombre });
                    await logEvent(selected.id, profile.id, 'incidente', 'Sin OC - derivado a Incidentes');
                    reload(); setSelected(null);
                  }} className="px-4 py-2 rounded-lg bg-amber-600 text-white text-sm hover:bg-amber-700">Enviar a Incidentes</button>
                </div>
              )}
              {!oc && <div className="text-sm text-slate-500">Haga clic en "Verificar" en la tabla para buscar OC de este proveedor.</div>}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function IncidentesOC({ profile, roles }) {
  const { rows: allProfiles } = useProfiles();
  const { rows: incidentes, loading, reload } = useIncidentes();
  const buyersList = allProfiles.filter(b => (b.user_roles || []).some(r => r.role === 'comprador' || r.role === 'administracion'));
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState('abiertos');
  const filtered = filter === 'abiertos' ? incidentes.filter(i => i.estado !== 'Cerrada') : filter === 'todos' ? incidentes : incidentes.filter(i => i.estado === filter);
  const [comentario, setComentario] = useState('');
  const [asignarA, setAsignarA] = useState('');
  const [ocNum, setOcNum] = useState('');

  const handleAsignar = async () => {
    if (!selected || !asignarA) return;
    const buyer = buyersList.find(b => b.id === asignarA);
    await actualizarIncidente(selected.id, { estado: 'Asignada', comprador: buyer?.nombre || asignarA, texto: `La asignó a ${buyer?.nombre || asignarA}.`, autor: profile.nombre });
    setAsignarA('');
    reload();
    setSelected(prev => prev ? { ...prev, estado: 'Asignada', comprador: buyer?.nombre } : null);
  };

  const handleComentario = async () => {
    if (!selected || !comentario.trim()) return;
    await actualizarIncidente(selected.id, { texto: comentario.trim(), autor: profile.nombre });
    setComentario('');
    reload();
  };

  const handleInformarOC = async () => {
    if (!selected || !ocNum.trim()) return;
    await actualizarIncidente(selected.id, { oc_numero: ocNum.trim(), texto: `Informó OC`, autor: profile.nombre });
    setOcNum('');
    reload();
  };

  const handleCerrar = async () => {
    if (!selected) return;
    await actualizarIncidente(selected.id, { estado: 'Cerrada', texto: 'Cerró la factura.', autor: profile.nombre });
    reload();
    setSelected(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap">
        {[['abiertos','Abiertos'],['Sin asignar','Sin asignar'],['Asignada','Asignadas'],['Cerrada','Cerradas'],['todos','Todos']].map(([k,l]) => (
          <button key={k} onClick={() => setFilter(k)} className={`px-2 py-1 rounded text-xs ${filter === k ? 'bg-slate-800 text-white' : 'bg-white border'}`}>{l}</button>
        ))}
      </div>
      {loading && <div className="text-sm text-slate-500">Cargando...</div>}
      {!loading && filtered.length === 0 && <div className="text-sm text-slate-500 bg-white rounded-xl border p-6 text-center">No hay incidentes en esta vista.</div>}
      {!loading && filtered.length > 0 && (
        <div className="bg-white rounded-xl border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2 text-left">Fecha</th><th className="px-3 py-2 text-left">Proveedor</th><th className="px-3 py-2 text-left">Factura</th><th className="px-3 py-2 text-right">Monto</th><th className="px-3 py-2">Asignado a</th><th className="px-3 py-2">Estado</th><th className="px-3 py-2"></th></tr></thead>
            <tbody>{filtered.map(r => (
              <tr key={r.id} className="border-t hover:bg-slate-50 cursor-pointer" onClick={() => setSelected(r)}>
                <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.fecha_factura || '-'}</td>
                <td className="px-3 py-2 font-medium">{r.proveedor || '-'}{r.proveedor_cod && <span className="ml-1 text-xs text-slate-400">({r.proveedor_cod})</span>}</td>
                <td className="px-3 py-2 text-slate-600">{r.nro_factura || '-'}</td>
                <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{money(r.monto, r.moneda)}</td>
                <td className="px-3 py-2 text-center text-xs">{r.comprador || <span className="text-slate-400">-</span>}</td>
                <td className="px-3 py-2 text-center"><span className={`text-xs px-1.5 py-0.5 rounded ${r.estado === 'Cerrada' ? 'bg-green-100 text-green-700' : r.estado === 'Asignada' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>{r.estado}</span></td>
                <td className="px-3 py-2 text-right"><span className="text-indigo-600 hover:underline text-xs">Abrir</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center pt-10 px-4 overflow-auto" onClick={() => setSelected(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start">
              <div>
                <h3 className="font-bold text-lg">{selected.proveedor}</h3>
                <div className="text-sm text-slate-500">{selected.nro_factura} - {money(selected.monto, selected.moneda)}{selected.proveedor_cod && ` - Cód: ${selected.proveedor_cod}`}</div>
              </div>
              <button onClick={() => setSelected(null)} className="text-slate-400 hover:text-slate-700 text-xl">&times;</button>
            </div>
            <div className="flex gap-2 items-center text-sm">
              <span className={`px-2 py-0.5 rounded text-xs font-medium ${selected.estado === 'Cerrada' ? 'bg-green-100 text-green-700' : selected.estado === 'Asignada' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>{selected.estado}</span>
              {selected.comprador && <span className="text-slate-600">Asignado a: {selected.comprador}</span>}
              {selected.oc_numero && <span className="text-indigo-600 font-medium">OC: {selected.oc_numero}</span>}
            </div>
            <div className="border rounded-lg max-h-60 overflow-auto">
              <div className="p-3 space-y-2">
                {(selected.historial || []).map((h, i) => (
                  <div key={i} className="text-sm">
                    <div className="flex gap-2 items-baseline">
                      <span className="font-medium text-slate-700">{h.autor}</span>
                      <span className="text-xs text-slate-400">{new Date(h.fecha).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                      {h.estado_nuevo && <span className={`text-[10px] px-1.5 py-0.5 rounded ${h.estado_nuevo === 'Cerrada' ? 'bg-green-100 text-green-700' : h.estado_nuevo === 'Asignada' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{h.estado_nuevo}</span>}
                    </div>
                    {h.texto && <div className="text-slate-600 mt-0.5">{h.texto}</div>}
                  </div>
                ))}
                {(!selected.historial || selected.historial.length === 0) && <div className="text-xs text-slate-400">Sin historial</div>}
              </div>
            </div>
            {selected.estado !== 'Cerrada' && (
              <div className="space-y-3 border-t pt-3">
                <div className="flex gap-2">
                  <input value={comentario} onChange={e => setComentario(e.target.value)} placeholder="Agregar comentario..." className="flex-1 border rounded-lg px-3 py-1.5 text-sm" onKeyDown={e => e.key === 'Enter' && handleComentario()} />
                  <button onClick={handleComentario} disabled={!comentario.trim()} className="px-3 py-1.5 rounded-lg bg-slate-100 text-sm hover:bg-slate-200 disabled:opacity-50">Enviar</button>
                </div>
                <div className="flex gap-2 items-center">
                  <select value={asignarA} onChange={e => setAsignarA(e.target.value)} className="border rounded-lg px-3 py-1.5 text-sm flex-1">
                    <option value="">Asignar a...</option>
                    {buyersList.map(b => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                  </select>
                  <button onClick={handleAsignar} disabled={!asignarA} className="px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-sm hover:bg-blue-100 disabled:opacity-50">Asignar</button>
                </div>
                <div className="flex gap-2 items-center">
                  <input value={ocNum} onChange={e => setOcNum(e.target.value)} placeholder="Nro OC..." className="border rounded-lg px-3 py-1.5 text-sm w-32" />
                  <button onClick={handleInformarOC} disabled={!ocNum.trim()} className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-sm hover:bg-indigo-100 disabled:opacity-50">Informar OC</button>
                  <div className="flex-1" />
                  <button onClick={handleCerrar} className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-sm hover:bg-green-700">Cerrar incidente</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Normaliza el texto de un concepto para comparar y guardar reglas: minusculas,
// trim, colapsa espacios y saca el prefijo tipo "10 - " o "IU - " (codigos AFIP)
// para que "10 - Impuesto Interno" y "Impuesto interno" queden como la misma clave.
function normConcepto(t) {
  return (t || '')
    .toString()
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[0-9a-z]{1,4}\s*-\s*/i, '');
}

function AdminConceptos() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from('learning_inbox').select('*, invoice:invoice_id(razon_social, nro_comprobante)').eq('status', 'new').order('created_at', { ascending: false });
    setItems(data || []);
    setLoading(false);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const groups = useMemo(() => {
    const g = {};
    for (const it of items) {
      const k = normConcepto(it.concepto_texto);
      if (!g[k]) g[k] = { texto: it.concepto_texto, key: k, items: [] };
      g[k].items.push(it);
    }
    return Object.values(g);
  }, [items]);
  const FIELDS = [['iva','IVA 21%'],['iva_105','IVA 10.5%'],['iva_27','IVA 27%'],['percepcion_iva','Percepcion IVA'],['iibb_bsas','IIBB Bs As'],['iibb_caba','IIBB CABA'],['no_gravado','No gravado'],['subtotal_gravado','Subtotal gravado']];

  async function ignorar(group) {
    await supabase.from('learned_concepts').upsert({ concepto_texto: group.key, action: 'ignore', field_key: null }, { onConflict: 'concepto_texto' });
    await supabase.from('learning_inbox').update({ status: 'ignored' }).in('id', group.items.map(i => i.id));
    reload();
  }
  async function mapear(group, fieldKey) {
    if (!fieldKey) return;
    await supabase.from('learned_concepts').upsert({ concepto_texto: group.key, action: 'map', field_key: fieldKey }, { onConflict: 'concepto_texto' });
    // Aplicar el mapeo a las facturas de las que salieron estos items:
    // sumar el monto al campo destino en cada invoice afectada.
    const porInvoice = {};
    for (const it of group.items) {
      if (!it.invoice_id) continue;
      porInvoice[it.invoice_id] = (porInvoice[it.invoice_id] || 0) + (Number(it.monto) || 0);
    }
    const invoiceIds = Object.keys(porInvoice);
    if (invoiceIds.length) {
      const { data: invs } = await supabase.from('invoices').select(`id, ${fieldKey}`).in('id', invoiceIds);
      for (const inv of invs || []) {
        const nuevo = Math.round(((Number(inv[fieldKey]) || 0) + porInvoice[inv.id]) * 100) / 100;
        await supabase.from('invoices').update({ [fieldKey]: nuevo }).eq('id', inv.id);
      }
    }
    await supabase.from('learning_inbox').update({ status: 'mapped', mapped_to_field: fieldKey }).in('id', group.items.map(i => i.id));
    reload();
  }

  if (loading) return <div className="text-slate-500">Cargando conceptos...</div>;
  return (
    <div className="space-y-3">
      <div className="text-sm text-slate-600 bg-blue-50 border border-blue-200 rounded-lg p-3">El OCR encontro estos conceptos en las facturas y no supo donde encajarlos. Ensenale al sistema como tratarlos - se aplica a las que vengan.</div>
      {groups.length === 0 ? <div className="bg-white rounded-xl border p-6 text-center text-slate-400 text-sm">No hay conceptos pendientes de clasificar</div> : groups.map((g, i) => (
        <div key={i} className="bg-white rounded-xl border p-4 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="font-medium text-slate-900">{g.texto}</div>
            <div className="text-xs text-slate-500">{g.items.length} aparicion{g.items.length !== 1 ? 'es' : ''} - montos: {g.items.slice(0,3).map(x => money(x.monto)).join(', ')}{g.items.length > 3 ? '...' : ''}</div>
          </div>
          <div className="flex items-center gap-2">
            <select onChange={e => mapear(g, e.target.value)} className="border rounded px-2 py-1 text-sm"><option value="">Mapear a campo...</option>{FIELDS.map(([k,l]) => <option key={k} value={k}>{l}</option>)}</select>
            <button onClick={() => ignorar(g)} className="px-3 py-1 bg-slate-200 rounded text-sm">Ignorar</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function AdminUsuarios() {
  const { rows: users, reload } = useProfiles();
  const { rows: allTarjetas, reload: reloadTarjetas } = useTarjetas();
  const tarjetasDeUsuario = (userId) => allTarjetas.filter(t => t.titular_id === userId).map(t => t.alias);
  const toggleTarjeta = async (userId, alias, tiene) => {
    const actuales = tarjetasDeUsuario(userId);
    const nuevas = tiene ? actuales.filter(a => a !== alias) : [...actuales, alias];
    await asignarTarjetas(userId, nuevas);
    reloadTarjetas();
  };
  const ALL_ROLES = ['cargador', 'comprador', 'facturacion', 'cobranzas', 'administracion'];
  const [newNombre, setNewNombre] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newRoles, setNewRoles] = useState(['cargador']);
  const [newTarjetas, setNewTarjetas] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function toggleRole(userId, role, currentlyHas) {
    if (currentlyHas) await supabase.from('user_roles').delete().eq('user_id', userId).eq('role', role);
    else await supabase.from('user_roles').insert({ user_id: userId, role });
    reload();
  }
  function toggleNewRole(r) {
    setNewRoles(rs => rs.includes(r) ? rs.filter(x => x !== r) : [...rs, r]);
  }
  async function crear(e) {
    e.preventDefault();
    if (!newNombre || !newEmail || !newPass) return;
    if (newPass.length < 8) { setMsg('La contrasenia debe tener al menos 8 caracteres.'); return; }
    setBusy(true); setMsg('');
    try {
      const result = await adminCreateUser({ email: newEmail.trim(), password: newPass, nombre: newNombre.trim(), roles: newRoles });
      if (newTarjetas.length > 0 && result?.user_id) await asignarTarjetas(result.user_id, newTarjetas);
      setMsg(`Usuario ${newEmail} creado. Anota la contrasenia: ${newPass}`);
      setNewNombre(''); setNewEmail(''); setNewPass(''); setNewRoles(['cargador']); setNewTarjetas([]);
      reload();
    } catch (err) { setMsg('Error: ' + err.message); }
    finally { setBusy(false); }
  }
  async function resetear(u) {
    const nueva = window.prompt(`Nueva contrasenia para ${u.nombre} (${u.email})\n\nMinimo 8 caracteres. Anota esta contrasenia y pasasela.`);
    if (!nueva) return;
    if (nueva.length < 8) { alert('Minimo 8 caracteres.'); return; }
    try {
      await adminResetPassword(u.id, nueva);
      alert(`Listo. La nueva contrasenia de ${u.nombre} es:\n\n${nueva}\n\nPasasela y que la cambie despues si quiere.`);
    } catch (err) { alert('Error: ' + err.message); }
  }
  async function borrar(u) {
    if (!window.confirm(`Borrar definitivamente al usuario ${u.nombre} (${u.email})?\nEsto no se puede deshacer.`)) return;
    try {
      await adminDeleteUser(u.id);
      reload();
    } catch (err) { alert('Error: ' + err.message); }
  }
  return (
    <div className="space-y-4">
      <form onSubmit={crear} className="bg-white rounded-xl border p-4 space-y-3">
        <div className="font-semibold text-slate-900">Nuevo usuario</div>
        <div className="grid md:grid-cols-3 gap-3">
          <div><label className="text-xs text-slate-500 block mb-1">Nombre</label><input value={newNombre} onChange={e => setNewNombre(e.target.value)} required className="w-full border rounded px-2 py-1" placeholder="Nombre y apellido" /></div>
          <div><label className="text-xs text-slate-500 block mb-1">Email</label><input type="email" value={newEmail} onChange={e => setNewEmail(e.target.value)} required className="w-full border rounded px-2 py-1" placeholder="usuario@dominio.com" /></div>
          <div><label className="text-xs text-slate-500 block mb-1">Contrasenia inicial</label><input type="text" value={newPass} onChange={e => setNewPass(e.target.value)} required minLength={8} className="w-full border rounded px-2 py-1 font-mono" placeholder="minimo 8 caracteres" /></div>
        </div>
        <div className="flex items-center gap-4 flex-wrap">
          <span className="text-xs text-slate-500">Tarjetas:</span>
          {TARJETAS.map(t => <label key={t} className="text-sm flex items-center gap-1"><input type="checkbox" checked={newTarjetas.includes(t)} onChange={() => setNewTarjetas(ts => ts.includes(t) ? ts.filter(x => x !== t) : [...ts, t])} /> {t}</label>)}
        </div>
        <div className="flex items-center gap-4 flex-wrap">
          <span className="text-xs text-slate-500">Roles iniciales:</span>
          {ALL_ROLES.map(r => <label key={r} className="text-sm flex items-center gap-1"><input type="checkbox" checked={newRoles.includes(r)} onChange={() => toggleNewRole(r)} /> {r}</label>)}
          <button disabled={busy} className="ml-auto px-4 py-1.5 bg-slate-900 text-white rounded disabled:opacity-50">{busy ? 'Creando...' : 'Crear usuario'}</button>
        </div>
        {msg && <div className={`text-sm p-2 rounded ${msg.startsWith('Error') ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{msg}</div>}
      </form>

      <div className="bg-white rounded-xl border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50"><tr><th className="text-left px-4 py-2">Nombre</th><th className="text-left px-4 py-2">Email</th><th className="px-2 py-2">Tarjetas</th>{ALL_ROLES.map(r => <th key={r} className="px-2 py-2 capitalize text-xs">{r === 'administracion' ? 'Admin' : r}</th>)}<th className="px-2 py-2">Acciones</th></tr></thead>
          <tbody>{users.map(u => { const rs = (u.user_roles || []).map(r => r.role); return (
            <tr key={u.id} className="border-t">
              <td className="px-4 py-2">{u.nombre}</td>
              <td className="px-4 py-2 text-slate-500">{u.email}</td>
              <td className="px-2 py-2">
                <div className="flex flex-wrap gap-1">{TARJETAS.map(t => { const tiene = tarjetasDeUsuario(u.id).includes(t); return (
                  <label key={t} className={`text-[10px] px-1.5 py-0.5 rounded cursor-pointer ${tiene ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-400'}`}>
                    <input type="checkbox" checked={tiene} onChange={() => toggleTarjeta(u.id, t, tiene)} className="hidden" />{t.replace('Visa ', 'V.')}
                  </label>);
                })}</div>
              </td>
              {ALL_ROLES.map(role => <td key={role} className="px-2 py-2 text-center"><input type="checkbox" checked={rs.includes(role)} onChange={() => toggleRole(u.id, role, rs.includes(role))} /></td>)}
              <td className="px-2 py-2 whitespace-nowrap">
                <button onClick={() => resetear(u)} className="text-xs px-2 py-1 border border-slate-300 rounded hover:bg-slate-50">Cambiar contrasenia</button>
                <button onClick={() => borrar(u)} className="text-xs px-2 py-1 ml-1 border border-rose-300 text-rose-700 rounded hover:bg-rose-50">Borrar</button>
              </td>
            </tr>
          );})}</tbody>
        </table>
      </div>
      <div className="text-xs text-slate-500">Por seguridad, Supabase no permite ver las contrasenias existentes. Si un usuario la olvida, uses "Cambiar contrasenia" para definirle una nueva y pasarsela.</div>
    </div>
  );
}

function AdminCentros() {
  const { rows, reload } = useCostCenters();
  const [codigo, setCodigo] = useState(''); const [nombre, setNombre] = useState('');
  async function add(e) { e.preventDefault(); await supabase.from('cost_centers').insert({ codigo, nombre }); setCodigo(''); setNombre(''); reload(); }
  return (
    <div className="space-y-4">
      <form onSubmit={add} className="bg-white rounded-xl border p-4 flex gap-2 items-end">
        <div><label className="text-xs text-slate-500">Codigo</label><input value={codigo} onChange={e => setCodigo(e.target.value)} required className="block border rounded px-2 py-1" /></div>
        <div className="flex-1"><label className="text-xs text-slate-500">Nombre</label><input value={nombre} onChange={e => setNombre(e.target.value)} required className="block w-full border rounded px-2 py-1" /></div>
        <button className="px-4 py-1.5 bg-slate-900 text-white rounded">Agregar</button>
      </form>
      <div className="bg-white rounded-xl border">{rows.map(cc => <div key={cc.id} className="px-4 py-2 border-t first:border-t-0"><b>{cc.codigo}</b> - {cc.nombre}</div>)}</div>
    </div>
  );
}

function InvoiceList({ rows, onOpen, showState, compact }) {
  if (!rows.length) return <div className="bg-white rounded-xl border p-6 text-center text-slate-400 text-sm">Sin facturas</div>;
  return (
    <div className={`bg-white ${compact ? '' : 'rounded-xl border'} overflow-hidden`}>
      <table className="w-full text-sm">
        {!compact && <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2 text-left">Fecha</th><th className="px-3 py-2 text-left">Proveedor</th><th className="px-3 py-2 text-left">Comprobante</th><th className="px-3 py-2 text-right">Total</th>{showState && <th className="px-3 py-2">Estado</th>}<th className="px-3 py-2"></th></tr></thead>}
        <tbody>{rows.map(r => (
          <tr key={r.id} className="border-t hover:bg-slate-50 cursor-pointer" onClick={() => onOpen(r)}>
            <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.fecha_emision || r.fecha_gasto || '-'}</td>
            <td className="px-3 py-2 font-medium">{r.razon_social || r.concepto || '-'}{r.prov_codigo && <span className="ml-1 text-xs text-slate-400">({r.prov_codigo})</span>} {r.con_oc && <span className="ml-1 text-xs px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded">OC</span>}</td>
            <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.tipo_comprobante ? r.tipo_comprobante + ' ' : ''}{r.nro_comprobante || '-'}</td>
            <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{money(r.total, r.moneda)}</td>
            {showState && <td className="px-3 py-2 text-xs text-center"><StateBadge state={r.state} /></td>}
            <td className="px-3 py-2 text-right"><span className="text-indigo-600 hover:underline text-xs">Abrir</span></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function StateBadge({ state }) {
  const c = { en_buzon: 'bg-amber-100 text-amber-800', con_comprador: 'bg-indigo-100 text-indigo-800', con_admin: 'bg-blue-100 text-blue-800', aprobada: 'bg-emerald-100 text-emerald-800', rechazada: 'bg-rose-100 text-rose-800' };
  return <span className={`px-2 py-0.5 rounded whitespace-nowrap ${c[state] || 'bg-slate-100'}`}>{state}</span>;
}

const TARJETAS = ['Visa Macro', 'Visa Santander', 'Visa Galicia', 'Visa Provincia', 'Amex'];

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
  const [bulkProgress, setBulkProgress] = useState({}); // { name: {state, error} }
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

  // Procesa UN archivo: sube foto, corre OCR, aplica learned_concepts, inserta invoice,
  // registra evento, guarda learning_inbox restantes. Devuelve {ok, invoice_id?, error?}.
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
      // Concurrencia limitada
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

    // Single-file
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

// ============ CASH FLOW ============
// Impuesto a los debitos y creditos (ley 25.413). Grava tanto debitos como
// creditos, asi que el costo es siempre positivo sin importar el signo del
// movimiento. Es editable por fila porque hay conceptos exentos o con
// alicuota reducida (acreditacion de sueldos, transferencias entre cuentas
// propias del mismo titular).
const IDC_TASA = 0.006;
const calcIDC = (importe) => Math.round(Math.abs(Number(importe) || 0) * IDC_TASA * 100) / 100;

function AdminCashFlow({ roles = [] }) {
  const [subtab, setSubtab] = useState('subir');
  const { rows: pendientes } = useExcepciones('abierta');
  const tabs = [
    ['subir', 'Subir reportes'],
    ['flujo', 'Banco Macro'],
    ['excepciones', 'Bandeja'],
    ['batches', 'Historial de subidas'],
  ];
  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap">
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => setSubtab(k)} className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 ${subtab === k ? 'bg-slate-900 text-white' : 'bg-white border text-slate-700'}`}>
            {l}
            {k === 'excepciones' && pendientes.length > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-xs font-semibold ${subtab === k ? 'bg-white text-slate-900' : 'bg-rose-100 text-rose-700'}`}>{pendientes.length}</span>
            )}
          </button>
        ))}
      </div>
      {subtab === 'subir'       && <TangoUploader roles={roles} />}
      {subtab === 'flujo'       && <BancoMacroSheet />}
      {subtab === 'excepciones' && <ExcepcionesPane />}
      {subtab === 'batches'     && <ImportBatchList />}
    </div>
  );
}

// Todo lo que la app no pudo resolver sola cae aca. Nada entra al
// cash flow por las suyas si hay ambiguedad.
function ExcepcionesPane() {
  const [verEstado, setVerEstado] = useState('abierta');
  const { rows, loading, reload } = useExcepciones(verEstado);
  const [nota, setNota] = useState({});
  const [busy, setBusy] = useState(null);
  const ETIQUETAS = {
    tra_sin_direccion:    ['Transferencia sin direccion', 'bg-blue-100 text-blue-800'],
    reverso_sin_origen:   ['Reverso a confirmar',          'bg-amber-100 text-amber-800'],
    comprobante_nuevo:    ['Tipo sin mapeo',               'bg-violet-100 text-violet-800'],
    vigencia_sin_confirmar:['Vigencia estimada',           'bg-amber-100 text-amber-800'],
    pedido_agotado:       ['Pedido agotado',               'bg-rose-100 text-rose-800'],
    sin_padron:           ['Fuera del padron',             'bg-slate-200 text-slate-700'],
    match_ambiguo:        ['Match ambiguo',                'bg-rose-100 text-rose-800'],
    sin_match:            ['Sin match',                    'bg-rose-100 text-rose-800'],
  };
  const fmt = (n) => n == null ? '' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(Number(n) || 0);
  async function cerrar(id, estado) {
    setBusy(id);
    try { await resolverExcepcion(id, { estado, nota: nota[id] }); reload(); }
    catch (e) { alert('Error: ' + e.message); }
    finally { setBusy(null); }
  }
  return (
    <div className="space-y-3">
      <div className="flex gap-2 items-center flex-wrap">
        {[['abierta','Abiertas'],['resuelta','Resueltas'],['descartada','Descartadas']].map(([k,l]) => (
          <button key={k} onClick={() => setVerEstado(k)} className={`px-2 py-1 rounded text-xs ${verEstado === k ? 'bg-slate-800 text-white' : 'bg-white border'}`}>{l}</button>
        ))}
        <button onClick={reload} className="ml-auto text-sm text-slate-600 hover:text-slate-900">Actualizar</button>
      </div>
      {loading && <div className="bg-white rounded-xl border p-6 text-center text-slate-500">Cargando...</div>}
      {!loading && rows.length === 0 && (
        <div className="bg-white rounded-xl border p-8 text-center">
          <div className="text-slate-800 font-medium">No hay nada pendiente</div>
          <div className="text-sm text-slate-500 mt-1">Cuando un movimiento no cierre contra nada, o una transferencia no diga su direccion, aparece aca.</div>
        </div>
      )}
      {rows.map(x => {
        const [etq, cls] = ETIQUETAS[x.tipo] || [x.tipo, 'bg-slate-200 text-slate-700'];
        return (
          <div key={x.id} className="bg-white rounded-xl border p-4 space-y-3">
            <div className="flex items-start gap-3 flex-wrap">
              <span className={`px-2 py-0.5 rounded text-xs font-semibold ${cls}`}>{etq}</span>
              {x.fecha && <span className="text-xs text-slate-500">{x.fecha}</span>}
              {x.importe != null && Number(x.importe) !== 0 && <span className="text-sm font-mono font-semibold ml-auto">{fmt(x.importe)}</span>}
            </div>
            <div className="text-sm text-slate-800">{x.descripcion}</div>
            {x.detalle && Object.keys(x.detalle).length > 0 && (
              <div className="text-xs text-slate-500 font-mono bg-slate-50 rounded p-2 overflow-x-auto">
                {Object.entries(x.detalle).map(([k, v]) => <div key={k}>{k}: {String(v)}</div>)}
              </div>
            )}
            {x.estado === 'abierta' ? (
              <div className="flex gap-2 items-center flex-wrap">
                <input value={nota[x.id] || ''} onChange={e => setNota(n => ({ ...n, [x.id]: e.target.value }))} placeholder="Que se decidio y por que" className="flex-1 min-w-48 border rounded px-2 py-1 text-sm" />
                <button disabled={busy === x.id} onClick={() => cerrar(x.id, 'resuelta')} className="px-3 py-1.5 bg-slate-900 text-white rounded text-sm disabled:opacity-50">Resuelta</button>
                <button disabled={busy === x.id} onClick={() => cerrar(x.id, 'descartada')} className="px-3 py-1.5 border rounded text-sm disabled:opacity-50">Descartar</button>
              </div>
            ) : (
              <div className="text-xs text-slate-500 border-t pt-2">
                {x.estado === 'resuelta' ? 'Resuelta' : 'Descartada'}
                {x.resuelta_at ? ' el ' + new Date(x.resuelta_at).toLocaleDateString('es-AR') : ''}
                {x.nota ? ' · ' + x.nota : ''}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Los pedidos de venta se facturan por partes a lo largo de meses. El
// reporte de Tango no dice cuantos, asi que la app proyecta con un
// default y aca se corrige.
function PedidosAbiertosPane() {
  const { rows, loading, reload } = usePedidosAbiertos();
  const [busy, setBusy] = useState(null);
  const fmt = (n) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(Number(n) || 0);
  async function guardarVigencia(id, meses) {
    setBusy(id);
    try { await actualizarVigenciaPedido(id, meses); reload(); }
    catch (e) { alert('Error: ' + e.message); }
    finally { setBusy(null); }
  }
  if (loading) return <div className="bg-white rounded-xl border p-6 text-center text-slate-500">Cargando...</div>;
  if (rows.length === 0) return (
    <div className="bg-white rounded-xl border p-8 text-center">
      <div className="text-slate-800 font-medium">No hay pedidos abiertos</div>
      <div className="text-sm text-slate-500 mt-1">Suba el reporte de pedidos pendientes de facturar para verlos aca.</div>
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="text-sm text-slate-600 bg-amber-50 border border-amber-200 rounded-lg p-3">
        Al cambiar los meses de vigencia hay que volver a subir el reporte de pedidos para que se regeneren las cuotas proyectadas del cash flow.
      </div>
      <div className="bg-white rounded-xl border overflow-x-auto">
        <table className="w-full text-sm" style={{ minWidth: '900px' }}>
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="px-3 py-2 text-left">Pedido</th>
              <th className="px-3 py-2 text-left">Cliente</th>
              <th className="px-3 py-2 text-left">Vendedor</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2 text-right">Facturado</th>
              <th className="px-3 py-2 text-right">Saldo</th>
              <th className="px-3 py-2 text-center">Meses</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(p => {
              const saldo = Number(p.total_original || 0) - Number(p.facturado_acum || 0);
              const pct = Number(p.total_original) > 0 ? Math.round(Number(p.facturado_acum) / Number(p.total_original) * 100) : 0;
              return (
                <tr key={p.id} className="border-t">
                  <td className="px-3 py-2 font-mono text-xs">{p.nro_pedido}</td>
                  <td className="px-3 py-2">{p.razon_social}</td>
                  <td className="px-3 py-2 text-slate-500 text-xs">{p.vendedor || '-'}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmt(p.total_original)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-500">{fmt(p.facturado_acum)} <span className="text-xs">({pct}%)</span></td>
                  <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(saldo)}</td>
                  <td className="px-3 py-2 text-center">
                    <input type="number" min="1" max="60" defaultValue={p.meses_vigencia}
                      onBlur={e => Number(e.target.value) !== Number(p.meses_vigencia) && guardarVigencia(p.id, e.target.value)}
                      disabled={busy === p.id}
                      className={`w-16 border rounded px-1 py-0.5 text-center text-sm ${p.vigencia_confirmada ? '' : 'bg-amber-50 border-amber-300'}`} />
                    {!p.vigencia_confirmada && <div className="text-xs text-amber-700 mt-0.5">estimado</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TangoUploader({ roles = [] }) {
  const isAdmin = roles.includes('administracion');
  const puede = (t) => {
    if (isAdmin) return true;
    if (t === 'cobranzas') return roles.includes('cobranzas');
    if (t === 'pedidos_ventas') return roles.includes('facturacion');
    return false;
  };
  const grupos = [
    { titulo: 'Compras', zonas: [
      { tipo: 'pagos', label: 'Pagos a realizar',
        hint: 'Facturas de proveedor pendientes. Entran como G-Pago a Proveedores, con vencimiento.' },
      { tipo: 'pendientes', label: 'Pendientes de facturar',
        hint: 'OCs sin factura del proveedor. Se proyectan como H-Pago Proyectado a 30 o 60 dias segun la condicion de compra.' },
    ]},
  ];
  return (
    <div className="space-y-5">
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-xs text-slate-700">
        <div className="font-medium text-slate-900 mb-1">Como funciona</div>
        Cada reporte se baja de Tango y se sube aca tal cual, sin tocarlo. La app detecta el encabezado sola, resuelve proveedores y clientes contra el padron, y arma las filas del cash flow. Subir dos veces el mismo archivo no duplica nada: las filas repetidas se omiten.
      </div>
      {grupos.map(g => (
        <div key={g.titulo}>
          <div className="text-xs uppercase tracking-wide text-slate-500 font-semibold mb-2">{g.titulo}</div>
          <div className="grid md:grid-cols-2 gap-4">
            {g.zonas.map(z => puede(z.tipo)
              ? <TangoDropZone key={z.tipo} tipo={z.tipo} label={z.label} hint={z.hint} />
              : <div key={z.tipo} className="bg-slate-50 rounded-xl border border-dashed p-4 text-sm text-slate-400">
                  <div className="font-medium text-slate-500">{z.label}</div>
                  <div className="text-xs mt-1">Su rol no puede subir este reporte.</div>
                </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function TangoDropZone({ tipo, label, hint }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [notas, setNotas] = useState([]);
  async function onFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true); setMsg(null); setErr(null); setNotas([]);
    try {
      const b64 = await fileToBase64(f);
      const b64clean = String(b64).split(',').pop();
      const r = await adminTangoImport({ tipo, filename: f.name, file_b64: b64clean });
      const partes = [`${r.rows_created} filas cargadas`];
      if (r.rows_skipped)  partes.push(`${r.rows_skipped} descartadas`);
      if (r.duplicados)    partes.push(`${r.duplicados} ya estaban`);
      if (r.excepciones)   partes.push(`${r.excepciones} a revisar en la bandeja`);
      setMsg('OK · ' + partes.join(' · '));
      setNotas(r.warnings || []);
    } catch (ex) {
      setErr(ex.message || String(ex));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="bg-white rounded-xl border p-4 space-y-2">
      <div className="font-medium text-slate-800">{label}</div>
      <div className="text-xs text-slate-500">{hint}</div>
      <label className={`block border-2 border-dashed rounded-lg p-6 text-center text-sm cursor-pointer ${busy ? 'bg-slate-50 text-slate-400' : 'hover:bg-slate-50 text-slate-700'}`}>
        <input type="file" accept=".xlsx,.xls" onChange={onFile} disabled={busy} className="hidden" />
        {busy ? 'Procesando...' : 'Arrastre el archivo o toque para elegir'}
      </label>
      {msg && <div className="text-sm p-2 rounded bg-emerald-50 text-emerald-800">{msg}</div>}
      {notas.length > 0 && <ul className="text-xs text-slate-600 bg-slate-50 rounded p-2 space-y-0.5 list-disc list-inside">{notas.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {err && <div className="text-sm p-2 rounded bg-rose-50 text-rose-800">Error: {err}</div>}
    </div>
  );
}

function CashFlowTable() {
  const [concepto, setConcepto] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [soloPend, setSoloPend] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const filters = useMemo(() => {
    const f = {};
    if (concepto) f.concepto = concepto;
    if (desde) f.desde = desde;
    if (hasta) f.hasta = hasta;
    return f;
  }, [concepto, desde, hasta]);
  const { rows, loading, legacy, reload } = useCashFlowRows(filters);
  const conceptos = ['G-Pago a Proveedores','H-Pago a Prov Proyectados','I-Pago a Prov SIN OC','A-Ds por Ventas','D-Ing Proyectado','B-Trans','C-Cobro Prov','D-Ing Fin','J-Sueldos','K-Cargas Soc','L-Impuestos','F-Cheque','P-Otros Egr','Q-Trans e/ Cuentas'];
  const controlOpts = ['SI','NO','parcial'];
  // proyeccion  estimada a mano, sin comprobante
  // compromiso  hay factura u OC, todavia no hay orden de pago
  // comprobante hay O/P o REC con fecha valor, el banco no lo movio
  // conciliado  matcheo contra el extracto
  const ESTADOS = {
    proyeccion:  ['Proyeccion',  'bg-slate-100 text-slate-600'],
    compromiso:  ['Compromiso',  'bg-blue-100 text-blue-800'],
    comprobante: ['Comprobante', 'bg-amber-100 text-amber-800'],
    conciliado:  ['Conciliado',  'bg-emerald-100 text-emerald-800'],
  };
  const hoy = new Date().toISOString().slice(0, 10);
  const rowsWithSaldo = useMemo(() => {
    let s = 0;
    return rows.map(r => {
      const m = Number(r.importe||0), i = Number(r.idc||0), b = Number(r.iibb||0), b2 = Number(r.iibb_l156||0), va = Number(r.vac||0), iv = Number(r.iva_ret||0), i2 = Number(r.idc2||0), i3 = Number(r.idc3||0);
      const retenciones = i + b + b2 + va + iv + i2 + i3;
      s = s + m - retenciones;
      const vencida = !!r.fecha_vto && r.fecha_vto < hoy && (r.control || 'NO') !== 'SI';
      return { ...r, retenciones, saldo_final: s, vencida };
    });
  }, [rows, hoy]);
  const displayed = useMemo(() => soloPend ? rowsWithSaldo.filter(r => (r.control || 'NO') !== 'SI') : rowsWithSaldo, [rowsWithSaldo, soloPend]);
  // Los totales se calculan sobre lo que esta a la vista: si filtra, los
  // numeros del encabezado acompanian el filtro.
  const tot = useMemo(() => {
    let ingresos = 0, egresos = 0, retenciones = 0, vencidas = 0;
    for (const r of displayed) {
      const m = Number(r.importe || 0);
      if (m >= 0) ingresos += m; else egresos += m;
      retenciones += Number(r.retenciones || 0);
      if (r.vencida) vencidas++;
    }
    return { ingresos, egresos, retenciones, neto: ingresos + egresos - retenciones, vencidas };
  }, [displayed]);
  const saldoFinal = rowsWithSaldo.length ? rowsWithSaldo[rowsWithSaldo.length - 1].saldo_final : 0;
  const fmt = (n) => n == null ? '-' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(Number(n) || 0);
  async function updateCell(id, field, value) {
    await supabase.from('cash_flow_rows').update({ [field]: value }).eq('id', id);
    reload();
  }
  async function updateNum(id, field, value) {
    const n = Number(String(value).replace(',', '.'));
    if (isNaN(n)) return;
    await updateCell(id, field, n);
  }
  async function exportMacro() {
    try {
      const mod = await import('https://esm.sh/xlsx@0.18.5');
      const XLSX = mod.default || mod;
      const data = [['Control','EMISION','VTO','NUMERO','','PROVEEDOR','COND.','MOVIMIENTO BANCARIO','IF / CC','OC / PE','DETALLE','JURISDICCION','ACCION','MONTO','IDC','IIBB','IIBB L.156 DGR','VAC','IVA','IDC 2','IDC 3','Saldo Final','hoy']];
      for (const r of rowsWithSaldo) {
        data.push([r.control||'NO',r.fecha_emision||'',r.fecha_vto||'',r.nro_comprobante||'',r.codigo_prov||'',r.razon_social||'',r.condicion_compra||'',r.concepto||'',r.if_cc||'',r.oc_pe||'',r.detalle||'',r.jurisdiccion||'',r.accion||'',Number(r.importe)||0,Number(r.idc)||0,Number(r.iibb)||0,Number(r.iibb_l156)||0,Number(r.vac)||0,Number(r.iva_ret)||0,Number(r.idc2)||0,Number(r.idc3)||0,Number(r.saldo_final)||0,new Date().toISOString().slice(0,10)]);
      }
      const ws = XLSX.utils.aoa_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'MACRO');
      XLSX.writeFile(wb, `cash_flow_MACRO_${new Date().toISOString().slice(0,10)}.xlsx`);
    } catch (e) { alert('Error exportando: ' + e.message); }
  }
  return (
    <div className="space-y-3">
      <div className="bg-white rounded-xl border p-3 flex gap-3 items-end flex-wrap">
        <div>
          <label className="block text-xs text-slate-500">Concepto</label>
          <select value={concepto} onChange={e => setConcepto(e.target.value)} className="border rounded px-2 py-1 text-sm">
            <option value="">Todos</option>
            {conceptos.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div><label className="block text-xs text-slate-500">Desde VTO</label><input type="date" value={desde} onChange={e => setDesde(e.target.value)} className="border rounded px-2 py-1 text-sm" /></div>
        <div><label className="block text-xs text-slate-500">Hasta VTO</label><input type="date" value={hasta} onChange={e => setHasta(e.target.value)} className="border rounded px-2 py-1 text-sm" /></div>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={soloPend} onChange={e => setSoloPend(e.target.checked)} /> Solo Control=NO</label>
        <button onClick={reload} className="px-3 py-1.5 bg-slate-900 text-white rounded text-sm">Actualizar</button>
        <button onClick={() => setShowNew(true)} className="px-3 py-1.5 bg-indigo-600 text-white rounded text-sm">+ Nueva fila</button>
        <button onClick={exportMacro} className="px-3 py-1.5 bg-emerald-600 text-white rounded text-sm">Exportar Excel MACRO</button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-px bg-slate-200 rounded-xl overflow-hidden border">
        <div className="bg-white p-3"><div className="text-xs text-slate-500">Ingresos</div><div className="text-base font-bold text-emerald-700 font-mono">{fmt(tot.ingresos)}</div></div>
        <div className="bg-white p-3"><div className="text-xs text-slate-500">Egresos</div><div className="text-base font-bold text-rose-700 font-mono">{fmt(tot.egresos)}</div></div>
        <div className="bg-white p-3"><div className="text-xs text-slate-500">Retenciones banco</div><div className="text-base font-bold text-slate-600 font-mono">{fmt(-tot.retenciones)}</div></div>
        <div className="bg-white p-3"><div className="text-xs text-slate-500">Neto del filtro ({displayed.length} filas)</div><div className={`text-base font-bold font-mono ${tot.neto >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{fmt(tot.neto)}</div></div>
        <div className="bg-white p-3"><div className="text-xs text-slate-500">Saldo final acumulado</div><div className="text-base font-bold text-slate-900 font-mono">{fmt(saldoFinal)}</div></div>
      </div>
      {legacy && (
        <div className="px-3 py-2 bg-amber-50 border border-amber-300 rounded-lg text-sm text-amber-900">
          Falta correr la migracion <span className="font-mono text-xs">05_ventas_schema.sql</span> en Supabase. Mientras tanto la tabla no muestra estado ni fecha valor, y ordena por vencimiento.
        </div>
      )}
      {tot.vencidas > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-900">
          <span className="font-semibold">{tot.vencidas}</span>
          <span>{tot.vencidas === 1 ? 'fila vencida sin conciliar' : 'filas vencidas sin conciliar'} (VTO anterior a hoy y Control distinto de SI).</span>
          {!soloPend && <button onClick={() => setSoloPend(true)} className="ml-auto underline font-medium">Ver solo pendientes</button>}
        </div>
      )}
      <div className="bg-white rounded-xl border overflow-x-auto">
        {loading ? <div className="p-6 text-center text-slate-500">Cargando...</div> : (
          <table className="text-xs" style={{minWidth: '2400px'}}>
            <thead className="bg-slate-100 text-slate-600 uppercase">
              <tr>
                {['Control','ESTADO','EMISION','VTO','F. VALOR','NUMERO','Cod','PROVEEDOR','COND.','MOVIMIENTO','IF/CC','OC/PE','DETALLE','JURISDICCION','ACCION','MONTO','IDC','IIBB','IIBB L.156','VAC','IVA','IDC 2','IDC 3','Saldo Final'].map((h,i) => <th key={i} className={`px-2 py-1 ${i >= 15 ? 'text-right' : 'text-left'}`}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {displayed.map(r => (
                <tr key={r.id} className={`border-t hover:bg-slate-50 ${r.vencida ? 'bg-rose-50/60' : ''}`}>
                  <td className="px-2 py-1">
                    <select value={r.control || 'NO'} onChange={e => updateCell(r.id, 'control', e.target.value)} className={`border rounded px-1 text-xs font-medium ${r.control === 'SI' ? 'bg-emerald-100 text-emerald-800' : r.control === 'parcial' ? 'bg-amber-100 text-amber-800' : 'bg-rose-50 text-rose-800'}`}>
                      {controlOpts.map(o => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap">
                    {(() => { const [t, cls] = ESTADOS[r.estado] || ['-', 'bg-slate-100 text-slate-500']; return <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${cls}`}>{t}</span>; })()}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.fecha_emision || '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.fecha_vto || '-'}</td>
                  <td className={`px-2 py-1 whitespace-nowrap ${r.vencida ? 'text-rose-700 font-semibold' : ''}`}>{r.fecha_valor || r.fecha_vto || '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.nro_comprobante || '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap font-mono">{r.codigo_prov || '-'}</td>
                  <td className="px-2 py-1">{r.razon_social}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.condicion_compra || '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.concepto}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.if_cc || '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.oc_pe || '-'}</td>
                  <td className="px-2 py-1">{r.detalle || '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.jurisdiccion || '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{r.accion || '-'}</td>
                  <td className="px-2 py-1 text-right whitespace-nowrap font-mono">{fmt(Number(r.importe))}</td>
                  <NumCell val={r.idc} onSave={v => updateNum(r.id, 'idc', v)} />
                  <NumCell val={r.iibb} onSave={v => updateNum(r.id, 'iibb', v)} />
                  <NumCell val={r.iibb_l156} onSave={v => updateNum(r.id, 'iibb_l156', v)} />
                  <NumCell val={r.vac} onSave={v => updateNum(r.id, 'vac', v)} />
                  <NumCell val={r.iva_ret} onSave={v => updateNum(r.id, 'iva_ret', v)} />
                  <NumCell val={r.idc2} onSave={v => updateNum(r.id, 'idc2', v)} />
                  <NumCell val={r.idc3} onSave={v => updateNum(r.id, 'idc3', v)} />
                  <td className="px-2 py-1 text-right whitespace-nowrap font-mono font-semibold">{fmt(r.saldo_final)}</td>
                </tr>
              ))}
              {displayed.length === 0 && <tr><td colSpan={24} className="px-3 py-6 text-center text-slate-500">{rows.length === 0 ? 'Sin filas' : 'Todas las filas del filtro estan conciliadas.'}</td></tr>}
            </tbody>
            {displayed.length > 0 && (
              <tfoot className="bg-slate-100 font-semibold border-t-2 border-slate-300">
                <tr>
                  <td className="px-2 py-2" colSpan={15}>Totales de lo que esta a la vista</td>
                  <td className="px-2 py-2 text-right font-mono">{fmt(tot.ingresos + tot.egresos)}</td>
                  <td className="px-2 py-2 text-right font-mono text-slate-600" colSpan={7}>Retenciones {fmt(-tot.retenciones)}</td>
                  <td className="px-2 py-2 text-right font-mono">{fmt(saldoFinal)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        )}
      </div>
      {showNew && <NewRowForm onClose={() => setShowNew(false)} onSaved={() => { setShowNew(false); reload(); }} />}
    </div>
  );
}

function NewRowForm({ onClose, onSaved }) {
  const [concepto, setConcepto] = useState('J-Sueldos');
  const [razon, setRazon] = useState('');
  const [fechaVto, setFechaVto] = useState('');
  const [monto, setMonto] = useState('');
  const [ifcc, setIfcc] = useState('');
  const [detalle, setDetalle] = useState('');
  const [busy, setBusy] = useState(false);
  const conceptos = ['J-Sueldos','K-Cargas Soc','L-Impuestos','M-Ss','N-Fin','P-Otros Egr','Q-Trans e/ Cuentas','F-Cheque','A-Ds por Ventas','B-Trans','C-Cobro Prov','D-Ing Fin','E-Otros Ing','O-Uom','I-Pago a Prov SIN OC'];
  // Conceptos A a E son ingresos; el resto son egresos.
  const esIngreso = /^[A-E]-/.test(concepto);
  const n = Number(String(monto).replace(',', '.'));
  const montoValido = monto !== '' && !isNaN(n) && n !== 0;
  const importePreview = montoValido ? (esIngreso ? Math.abs(n) : -Math.abs(n)) : 0;
  const idcPreview = calcIDC(importePreview);
  async function save() {
    if (!montoValido) { alert('Cargue un monto valido distinto de cero.'); return; }
    // Sin fecha de vencimiento la fila no ordena y rompe el saldo acumulado.
    if (!fechaVto) { alert('La fecha de vencimiento es obligatoria: es la que ordena el cash flow.'); return; }
    setBusy(true);
    const { error } = await supabase.from('cash_flow_rows').insert({
      origen: 'manual', concepto, razon_social: razon || '(manual)',
      fecha_vto: fechaVto, importe: importePreview, idc: idcPreview,
      if_cc: ifcc || null, detalle: detalle || null, control: 'NO',
    });
    setBusy(false);
    if (error) { alert('Error: ' + error.message); return; }
    onSaved();
  }
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl p-6 max-w-lg w-full space-y-3">
        <div className="flex justify-between items-center"><div className="text-lg font-semibold">Nueva fila del cash flow</div><button onClick={onClose} className="text-slate-500 text-xl">✕</button></div>
        <div><label className="block text-xs text-slate-500 mb-1">Concepto (MOVIMIENTO)</label><select value={concepto} onChange={e => setConcepto(e.target.value)} className="w-full border rounded px-2 py-1">{conceptos.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
        <div><label className="block text-xs text-slate-500 mb-1">Razon social / Descripcion</label><input value={razon} onChange={e => setRazon(e.target.value)} className="w-full border rounded px-2 py-1" placeholder="Ej: Sueldos septiembre, IVA DDJJ agosto..." /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="block text-xs text-slate-500 mb-1">Fecha VTO <span className="text-rose-500">*</span></label><input type="date" required value={fechaVto} onChange={e => setFechaVto(e.target.value)} className="w-full border rounded px-2 py-1" /></div>
          <div><label className="block text-xs text-slate-500 mb-1">Monto en positivo <span className="text-rose-500">*</span></label><input type="number" step="0.01" min="0" value={monto} onChange={e => setMonto(e.target.value)} className="w-full border rounded px-2 py-1" /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="block text-xs text-slate-500 mb-1">IF / CC (opcional)</label><input value={ifcc} onChange={e => setIfcc(e.target.value)} className="w-full border rounded px-2 py-1" /></div>
          <div><label className="block text-xs text-slate-500 mb-1">Detalle (opcional)</label><input value={detalle} onChange={e => setDetalle(e.target.value)} className="w-full border rounded px-2 py-1" /></div>
        </div>
        <div className={`rounded-lg p-3 text-sm border ${montoValido ? (esIngreso ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200') : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
          {montoValido ? (
            <div className="flex justify-between items-center gap-3">
              <span className="font-medium">{esIngreso ? 'Entra al banco' : 'Sale del banco'}</span>
              <span className="font-mono font-semibold">{new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(importePreview)}</span>
              <span className="text-xs">IDC {IDC_TASA * 100}%: <span className="font-mono">{new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(idcPreview)}</span></span>
            </div>
          ) : 'Cargue un monto para ver como queda la fila.'}
        </div>
        <div className="text-xs text-slate-500">Conceptos A a E se guardan como ingresos, el resto como egresos. El IDC se precarga al {IDC_TASA * 100}% y despues se puede editar en la tabla: hay movimientos exentos, como la acreditacion de sueldos o las transferencias entre cuentas propias.</div>
        <div className="flex justify-end gap-2"><button onClick={onClose} className="px-3 py-1.5 border rounded">Cancelar</button><button onClick={save} disabled={busy} className="px-3 py-1.5 bg-slate-900 text-white rounded disabled:opacity-50">{busy ? 'Guardando...' : 'Guardar'}</button></div>
      </div>
    </div>
  );
}

function NumCell({ val, onSave }) {
  const [v, setV] = useState(val || 0);
  useEffect(() => { setV(val || 0); }, [val]);
  return (
    <td className="px-1 py-1 text-right whitespace-nowrap">
      <input type="number" step="0.01" value={v} onChange={e => setV(e.target.value)} onBlur={() => Number(v) !== Number(val || 0) && onSave(v)} className="w-24 border rounded px-1 text-right font-mono text-xs" />
    </td>
  );
}

function ImportBatchList() {
  const { rows, reload } = useImportBatches();
  return (
    <div className="bg-white rounded-xl border">
      <div className="p-3 border-b flex justify-between items-center">
        <div className="font-medium">Ultimas subidas</div>
        <button onClick={reload} className="text-sm text-slate-600 hover:text-slate-900">Actualizar</button>
      </div>
      {rows.length === 0 && <div className="p-6 text-center text-slate-500 text-sm">Sin subidas registradas.</div>}
      {rows.map(b => (
        <div key={b.id} className="px-4 py-3 border-t flex gap-4 items-center text-sm">
          <div className="flex-1">
            <div className="font-medium">{b.filename || '(sin nombre)'}</div>
            <div className="text-xs text-slate-500">{b.tipo} · {new Date(b.created_at).toLocaleString('es-AR')}</div>
          </div>
          <div className="text-emerald-700 font-medium">+{b.rows_created}</div>
          <div className="text-slate-500 text-xs">skip {b.rows_skipped}</div>
        </div>
      ))}
    </div>
  );
}
