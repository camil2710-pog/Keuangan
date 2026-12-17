// Dipulihkan dari build yang live supaya cocok dengan struktur database.
import { keTanggalJakarta } from './finance.js';

function selCsv(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buatCsvTransaksi(
  rows = [],
  { businessesById = {}, categoriesById = {}, contactsById = {}, profilesById = {} } = {}
) {
  const header = ['Tanggal', 'Usaha', 'Jenis', 'Kategori', 'Jumlah (Rp)', 'Kontak', 'Catatan', 'Dicatat Oleh'];
  const lines = rows
    .filter((t) => t && !t.deleted_at)
    .map((t) => {
      const usaha = businessesById[t.business_id]?.nama || t.business_kode || '';
      const jenis = t.jenis === 'masuk' ? 'Masuk' : 'Keluar';
      const kategori = categoriesById[t.category_id]?.nama || '';
      const jumlah = Math.round(Number(t.jumlah) || 0);
      const kontak = (t.contact_id && contactsById[t.contact_id]?.nama) || '';
      const catatan = t.catatan || '';
      const oleh = profilesById[t.created_by]?.nama || '';
      return [keTanggalJakarta(t.tanggal), usaha, jenis, kategori, jumlah, kontak, catatan, oleh]
        .map(selCsv)
        .join(',');
    });
  return '\uFEFF' + [header.join(','), ...lines].join('\r\n');
}

export function unduhCsv(namaFile, isi) {
  const blob = new Blob([isi], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = namaFile;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
