// Netlify Function: proxy aman ke Gemini API agar GEMINI_API_KEY tidak bocor ke browser.
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

function extractText(data) {
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.type === 'model_output' && Array.isArray(s.content)) {
      const txt = s.content.map((c) => c?.text || '').join('').trim();
      if (txt) return txt;
    }
  }
  return '';
}

function parseJsonSafe(raw) {
  const cleaned = String(raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('AI tidak mengembalikan format JSON yang valid.');
  }
}

async function callGemini(apiKey, input) {
  let lastErr = 'Gagal menghubungi Gemini API.';
  for (const model of MODELS) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({ model, input }),
        signal: AbortSignal.timeout(20000)
      });
      const text = await res.text();
      if (!res.ok) {
        lastErr = `(${res.status}) ${text.slice(0, 200)}`;
        if (res.status === 503 || res.status === 429 || res.status === 404) continue;
        throw new Error(lastErr);
      }
      const data = JSON.parse(text);
      const out = extractText(data);
      if (out) return out;
    } catch (err) {
      lastErr = err?.message || lastErr;
    }
  }
  throw new Error(lastErr);
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error: 'GEMINI_API_KEY belum diisi di Environment Variables Netlify.'
      })
    };
  }

  try {
    const { action, payload = {} } = JSON.parse(event.body || '{}');

    if (action === 'parse_tx') {
      const today = payload.today || new Date().toISOString().slice(0, 10);
      const cats = Array.isArray(payload.categories) ? payload.categories.join(', ') : '';
      const contacts = Array.isArray(payload.contacts) ? payload.contacts.join(', ') : '';

      const prompt = [
        `Kamu asisten pencatatan keuangan usaha keluarga Indonesia (unit usaha: ikan, beras, parkiran).`,
        `Tanggal hari ini: ${today}.`,
        `Daftar kategori yang tersedia: ${cats || 'Penjualan, Modal, Operasional, Setoran, Lain-lain'}.`,
        `Daftar kontak bon yang ada: ${contacts || '-'}.`,
        `Pahami bahasa santai/slang Indonesia: ceban=10000, gocap=50000, cepek=100000, gopek=500000, sejuta/1jt=1000000, "2 setengah"/"250rb"=250000, "sekilo"/"1kg", "karung".`,
        `Jika input berupa foto nota/struk, baca total akhir (Grand Total), tanggal nota (jika ada, format YYYY-MM-DD, jika tidak pakai ${today}), dan ringkasan item untuk catatan.`,
        `Jika kalimat menyebut hutang/piutang/bon/ngebon/utang (contoh: "Pak Budi ngebon beras 300rb"), set "target": "bon", selain itu "target": "tx".`,
        `Balas HANYA dengan JSON murni tanpa markdown/komentar:`,
        `{"target":"tx|bon","jenis":"masuk|keluar","usaha":"ikan|beras|parkiran","jumlah":angka_integer,"tanggal":"YYYY-MM-DD","kategori_nama":"nama kategori paling cocok","catatan":"ringkasan singkat","contact_nama":"nama kontak jika bon, kosong jika bukan"}`,
        payload.text ? `Input teks: ${payload.text}` : `Baca foto nota terlampir.`
      ].join('\n');

      const input = payload.imageBase64
        ? [
            { type: 'text', text: prompt },
            {
              type: 'image',
              data: payload.imageBase64,
              mime_type: payload.mimeType || 'image/jpeg'
            }
          ]
        : prompt;

      const raw = await callGemini(apiKey, input);
      const parsed = parseJsonSafe(raw);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true, data: parsed })
      };
    }

    if (action === 'ask') {
      const prompt = [
        `Kamu asisten keuangan pribadi untuk usaha keluarga (Ikan, Beras, Parkiran).`,
        `Jawab dalam bahasa Indonesia yang santai, jelas, ringkas, pakai angka Rupiah yang rapi berdasarkan DATA berikut saja (jangan mengarang angka di luar data).`,
        `DATA KEUANGAN:\n${JSON.stringify(payload.context || {})}`,
        `\nPERTANYAAN USER: ${payload.question || ''}`
      ].join('\n');

      const answer = await callGemini(apiKey, prompt);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true, answer })
      };
    }

    if (action === 'insight') {
      const prompt = [
        `Kamu analis keuangan usaha keluarga (Ikan, Beras, Parkiran).`,
        `Berdasarkan ringkasan data berikut, buat TEPAT 3 poin insight singkat & praktis (maksimal 1 kalimat per poin) tentang performa usaha, anomali pengeluaran/setoran, atau bon yang perlu ditagih.`,
        `Balas HANYA JSON: {"insights":["poin 1","poin 2","poin 3"]}`,
        `DATA:\n${JSON.stringify(payload.context || {})}`
      ].join('\n');

      const raw = await callGemini(apiKey, prompt);
      const parsed = parseJsonSafe(raw);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true, insights: Array.isArray(parsed.insights) ? parsed.insights : [] })
      };
    }

    if (action === 'report_audit') {
      const prompt = [
        `Kamu konsultan keuangan UMKM keluarga. Analisa laporan bulanan unit usaha berikut dalam 4 poin singkat (Margin & Laba, Pos Pengeluaran Terbesar, Kondisi Bon/Stok, dan 1 Saran Praktis bulan depan).`,
        `Format teks rapi siap dibaca & dikirim ke WhatsApp keluarga (pakai *tebal* secukupnya).`,
        `DATA LAPORAN:\n${JSON.stringify(payload.context || {})}`
      ].join('\n');

      const report = await callGemini(apiKey, prompt);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true, report })
      };
    }

    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Action AI tidak dikenal.' })
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err?.message || 'Gagal memproses permintaan AI.' })
    };
  }
}
