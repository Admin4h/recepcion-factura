// Edge Function: OCR de facturas con Anthropic Claude
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const OWN_CUITS = [
  '30-70923081-2', // 4 COMMERCE SRL
];

const PROMPT = `Sos un OCR especializado en facturas argentinas. Analiza esta imagen de factura y extrae los siguientes campos. Devolve SOLO un JSON valido (sin markdown, sin texto extra) con esta estructura exacta:
{
  "tipoComprobante": "A" o "B" o "C" o null (MIRA CON ATENCION el cuadro/casillero grande arriba a la derecha que dice claramente "A", "B" o "C"),
  "nroComprobante": string o null (formato "PPPPP-NNNNNNNN": 4-5 digitos + guion + 8 digitos. Ej: "07996-00053980"),
  "razonSocial": string o null (razon social del PROVEEDOR/EMISOR, no del cliente),
  "cuit": "xx-xxxxxxxx-x" o null (CUIT del proveedor),
  "fechaEmision": "YYYY-MM-DD" o null,
  "moneda": "ARS" o "USD" o null,
  "tipoCambio": number o null (solo si moneda es USD),
  "subtotalGravado": number o null (busca "Subtotal gravado", "Total gravado", "Neto gravado", "Subtot. Imp. Neto Gravado"),
  "noGravado": number o null,
  "iva": number o null (el IVA al 21% - la alicuota general),
  "iva105": number o null (el IVA al 10,5% - alicuota reducida: carnes, frutas, servicios de construccion, etc.),
  "iva27": number o null (el IVA al 27% - alicuota incrementada: telecom, energia, gas),
  "percepcionIva": number o null ("IVA PER", "PER IVA", "Percepcion IVA"),
  "iibbBsAs": number o null ("IIBB BS AS", "IIBB ARBA", "IIBB Pro Bs As"),
  "iibbCaba": number o null ("IIBB CABA", "IIBB Capital Federal", "IIBB ARCIBA"),
  "total": number o null,
  "cai": string o null,
  "cae": string o null,
  "conceptosNoClasificados": [ { "texto": string, "monto": number o null } ]
}

DISCRIMINACION DE IVA POR ALICUOTA:
En una factura puede haber MAS DE UNA alicuota de IVA aplicada a distintos items. Aparecen como lineas separadas: "ALICUOTA 21,00%", "ALICUOTA 10,50%", "ALICUOTA 27,00%", "IVA 21%", "IVA 10.5%", "IVA 27%" o similares. Poné cada monto en su campo:
- iva → todos los montos etiquetados como 21% (o simplemente "IVA" cuando es la unica alicuota y el subtotal cierra con 21%).
- iva105 → montos etiquetados como 10,5% o 10.5%.
- iva27 → montos etiquetados como 27%.
Si hay una sola alicuota, va al campo que corresponda; los otros dos quedan null. Si NO se puede identificar la alicuota especifica, poné todo en "iva" y dejá los otros en null.

CUITs PROPIOS (somos el CLIENTE, nunca el emisor):
${OWN_CUITS.map(c => '- ' + c).join('\\n')}
Si encontras UNO DE ESTOS CUITs en la factura, esa parte es NUESTRA. El emisor es la OTRA razon social / CUIT que aparece. Nunca devuelvas uno de estos como emisor.

COMPOSICION DEL CAMPO "noGravado":
El campo "noGravado" debe ser LA SUMA de TODOS los tributos e impuestos EXCEPTO:
- Los que sean IIBB (van a iibbBsAs / iibbCaba segun jurisdiccion).
- El IVA (va a iva / iva105 / iva27 segun alicuota).
- Las percepciones de IVA (van a percepcionIva).
Esto incluye — sumalos todos a noGravado:
- Impuestos internos a nivel item ("10 - Impuesto interno", "IU - Impuesto Interno a nivel item").
- IDC (Impuesto sobre Debitos y Creditos).
- Impuestos ambientales ("07 - Imp. al CO2", "Impuesto CO2").
- Tasas municipales, viales, de seguridad e higiene ("Tasa Vial <ciudad>", "Tasa Municipal", etc.).
- Otros tributos varios que no sean IVA/IIBB/percepciones IVA.
Si ademas la factura tiene una linea explicita "No gravado" o "Conceptos no gravados", SUMALA tambien.

En "conceptosNoClasificados" inclui SOLO cosas raras que NO encajen en NINGUN campo de arriba.

REGLAS ANTI DOBLE CONTEO:
- NO repitas en conceptosNoClasificados nada que ya pusiste en un campo.
- IGNORA lineas de SUMAS: "Importe total otros tributos", "Total impuestos", "Total percepciones", "Subtotal tributos", "Total tasas". Tomas los componentes individuales y omitis el total.
- El TOTAL general de la factura va SOLO en "total".

Reglas generales:
- Campo ausente: null. conceptosNoClasificados vacio: [].
- Montos: numeros sin comas ni simbolos, punto decimal.
- Fechas: ISO YYYY-MM-DD.
- Devolve UNICAMENTE el JSON.`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const imageBase64 = body.imageBase64;
    const mimeType = body.mimeType || 'image/jpeg';

    if (!imageBase64) {
      return new Response(
        JSON.stringify({ error: 'imageBase64 requerido' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: 'ANTHROPIC_API_KEY no configurada' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const isPdf = mimeType === 'application/pdf';
    const contentBlock = isPdf
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: imageBase64 } }
      : { type: 'image', source: { type: 'base64', media_type: mimeType, data: imageBase64 } };

    const MODELS = ['claude-sonnet-4-5', 'claude-sonnet-4-20250514', 'claude-haiku-4-20250414'];
    let anthropicData = null;
    let usedModel = MODELS[0];
    let lastError = '';

    for (const model of MODELS) {
      const anthropicRes = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          messages: [{
            role: 'user',
            content: [contentBlock, { type: 'text', text: PROMPT }],
          }],
        }),
      });

      if (anthropicRes.ok) {
        anthropicData = await anthropicRes.json();
        usedModel = model;
        break;
      }
      lastError = await anthropicRes.text();
      if (anthropicRes.status === 401) {
        return new Response(
          JSON.stringify({ error: 'API key invalida o sin credito', details: lastError }),
          { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    if (!anthropicData) {
      return new Response(
        JSON.stringify({ error: 'Todos los modelos fallaron', details: lastError }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const usage = anthropicData.usage || {};
    const textParts = (anthropicData.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text || '');
    const rawText = textParts.join('').trim();

    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();

    let extracted;
    try {
      extracted = JSON.parse(cleaned);
      if (!Array.isArray(extracted.conceptosNoClasificados)) {
        extracted.conceptosNoClasificados = [];
      }
      if (extracted.cuit && OWN_CUITS.includes(extracted.cuit)) {
        extracted.razonSocial = null;
        extracted.cuit = null;
      }
    } catch {
      extracted = { rawText: cleaned, conceptosNoClasificados: [] };
    }

    return new Response(
      JSON.stringify({ ok: true, data: extracted, usage: { input_tokens: usage.input_tokens || 0, output_tokens: usage.output_tokens || 0, model: usedModel } }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message || String(err) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
