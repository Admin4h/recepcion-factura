import { money } from './InvoiceForm';

export const TARJETAS = ['Visa Macro', 'Visa Santander', 'Visa Galicia', 'Visa Provincia', 'Amex'];

export function normConcepto(t) {
  return (t || '')
    .toString()
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[0-9a-z]{1,4}\s*-\s*/i, '');
}

export function StateBadge({ state }) {
  const c = { en_buzon: 'bg-amber-100 text-amber-800', con_comprador: 'bg-indigo-100 text-indigo-800', con_admin: 'bg-blue-100 text-blue-800', aprobada: 'bg-emerald-100 text-emerald-800', rechazada: 'bg-rose-100 text-rose-800' };
  return <span className={`px-2 py-0.5 rounded whitespace-nowrap ${c[state] || 'bg-slate-100'}`}>{state}</span>;
}

export function InvoiceList({ rows, onOpen, showState, compact }) {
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
