// Dipulihkan dari build yang live (pencatatan-keuangan-usaha.netlify.app)
// supaya cocok dengan main.js & struktur database (jenis: 'masuk'/'keluar', kolom 'jumlah').

const OFFSET_JAKARTA_MS = 7 * 60 * 60 * 1000; // UTC+7
const NAMA_HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const NAMA_BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const pad2 = (x) => String(x).padStart(2, '0');

/** Ubah Date / ISO string jadi 'YYYY-MM-DD' zona Asia/Jakarta. */
export function keTanggalJakarta(input = new Date()) {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) return input.trim();
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const j = new Date(d.getTime() + OFFSET_JAKARTA_MS);
  return `${j.getUTCFullYear()}-${pad2(j.getUTCMonth() + 1)}-${pad2(j.getUTCDate())}`;
}

function tambahHari(tgl, n) {
  const [y, m, d] = tgl.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/** Rentang tanggal untuk filter periode: hari_ini | 7_hari | 30_hari | bulan_ini */
export function rentangPeriode(jenis, acuan = new Date()) {
  const hariIni = keTanggalJakarta(acuan);
  if (!hariIni) return { dari: '', sampai: '' };
  if (jenis === 'hari_ini') return { dari: hariIni, sampai: hariIni };
  if (jenis === '7_hari') return { dari: tambahHari(hariIni, -6), sampai: hariIni };
  if (jenis === '30_hari') return { dari: tambahHari(hariIni, -29), sampai: hariIni };
  if (jenis === 'bulan_ini') {
    const [y, m] = hariIni.split('-');
    return { dari: `${y}-${m}-01`, sampai: hariIni };
  }
  return { dari: hariIni, sampai: hariIni };
}

function cocokUsaha(tx, usaha) {
  return !usaha || usaha === 'semua' ? true : tx.business_id === usaha || tx.business_kode === usaha;
}

function aktif(list) {
  return (Array.isArray(list) ? list : []).filter((x) => x && !x.deleted_at);
}

/** Ringkasan masuk/keluar/laba (dalam periode) dan saldo (kumulatif s.d. 'sampai'). */
export function hitungRingkasan(transaksi, { usaha = 'semua', dari = null, sampai = null } = {}) {
  const list = aktif(transaksi).filter((t) => cocokUsaha(t, usaha));
  let masuk = 0;
  let keluar = 0;
  let saldo = 0;
  for (const t of list) {
    const tgl = keTanggalJakarta(t.tanggal);
    const jumlah = Number(t.jumlah) || 0;
    const isMasuk = t.jenis === 'masuk';
    if (!sampai || tgl <= sampai) saldo += isMasuk ? jumlah : -jumlah;
    if ((!dari || tgl >= dari) && (!sampai || tgl <= sampai)) {
      if (isMasuk) masuk += jumlah;
      else if (t.jenis === 'keluar') keluar += jumlah;
    }
  }
  return { masuk, keluar, laba: masuk - keluar, saldo };
}

/** Data harian untuk grafik (hari kosong tetap muncul dengan nilai 0). */
export function agregasiPerHari(transaksi, { usaha = 'semua', dari = null, sampai = null } = {}) {
  const list = aktif(transaksi).filter((t) => {
    if (!cocokUsaha(t, usaha)) return false;
    const tgl = keTanggalJakarta(t.tanggal);
    return !((dari && tgl < dari) || (sampai && tgl > sampai));
  });
  const map = new Map();
  if (dari && sampai && dari <= sampai) {
    let tgl = dari;
    while (tgl <= sampai) {
      map.set(tgl, { tanggal: tgl, masuk: 0, keluar: 0, laba: 0 });
      tgl = tambahHari(tgl, 1);
    }
  }
  for (const t of list) {
    const tgl = keTanggalJakarta(t.tanggal);
    if (!map.has(tgl)) map.set(tgl, { tanggal: tgl, masuk: 0, keluar: 0, laba: 0 });
    const item = map.get(tgl);
    const jumlah = Number(t.jumlah) || 0;
    if (t.jenis === 'masuk') item.masuk += jumlah;
    else if (t.jenis === 'keluar') item.keluar += jumlah;
    item.laba = item.masuk - item.keluar;
  }
  return Array.from(map.values()).sort((a, b) => a.tanggal.localeCompare(b.tanggal));
}

/** Ringkasan per unit usaha. */
export function bandingkanUsaha(transaksi, { dari = null, sampai = null } = {}) {
  return ['ikan', 'beras', 'parkiran'].map((kode) => ({
    kode,
    ...hitungRingkasan(transaksi, { usaha: kode, dari, sampai }),
  }));
}

/** Sisa bon = jumlah_awal - total pembayaran. */
export function sisaBon(bon, pembayaran = []) {
  if (!bon || bon.deleted_at) return 0;
  const awal = Number(bon.jumlah_awal) || 0;
  const dibayar = (Array.isArray(pembayaran) ? pembayaran : [])
    .filter((p) => p && !p.deleted_at && p.debt_id === bon.id)
    .reduce((acc, p) => acc + (Number(p.jumlah) || 0), 0);
  return Math.max(0, awal - dibayar);
}

export function validasiPembayaranBon(bon, pembayaran = [], bayar = 0) {
  const n = Number(bayar);
  if (!Number.isFinite(n) || n <= 0) {
    return { valid: false, alasan: 'Jumlah pembayaran harus lebih dari Rp 0.' };
  }
  const sisa = sisaBon(bon, pembayaran);
  if (n > sisa) {
    return {
      valid: false,
      alasan: `Jumlah pembayaran (${formatRupiah(n)}) melebihi sisa bon (${formatRupiah(sisa)}).`,
    };
  }
  return { valid: true, alasan: '' };
}

/** 'lunas' | 'belum_lunas' | 'lewat_tempo' */
export function statusBon(bon, pembayaran = [], kontak = null, sekarang = new Date()) {
  if (sisaBon(bon, pembayaran) <= 0) return 'lunas';
  if (kontak && kontak.kelompok === 'keluarga') return 'belum_lunas';
  if (bon && bon.jatuh_tempo) {
    const hariIni = keTanggalJakarta(sekarang);
    const tempo = keTanggalJakarta(bon.jatuh_tempo);
    if (hariIni && tempo && hariIni > tempo) return 'lewat_tempo';
  }
  return 'belum_lunas';
}

export function totalSisaPelanggan(bons = [], pembayaran = [], contactId, tipe = 'piutang') {
  return (Array.isArray(bons) ? bons : [])
    .filter((b) => b && !b.deleted_at && b.contact_id === contactId && (!tipe || b.tipe === tipe))
    .reduce((acc, b) => acc + sisaBon(b, pembayaran), 0);
}

export function melewatiPlafon(kontak, totalSisa = 0, tambahan = 0) {
  if (!kontak || kontak.kelompok === 'keluarga') return false;
  if (kontak.plafon === null || kontak.plafon === undefined || kontak.plafon === '') return false;
  const plafon = Number(kontak.plafon);
  if (!Number.isFinite(plafon)) return false;
  return (Number(totalSisa) || 0) + (Number(tambahan) || 0) > plafon;
}

/** Stok saat ini dari daftar mutasi (masuk +, keluar -, penyesuaian +/-). */
export function stokSaatIni(mutasi = []) {
  const total = (Array.isArray(mutasi) ? mutasi : [])
    .filter((m) => m && !m.deleted_at)
    .reduce((acc, m) => {
      const qty = Number(m.qty) || 0;
      if (m.jenis === 'masuk') return acc + qty;
      if (m.jenis === 'keluar') return acc - qty;
      if (m.jenis === 'penyesuaian') return acc + qty;
      return acc;
    }, 0);
  return Math.round(total * 100) / 100;
}

export function formatRupiah(angka) {
  const n = Number(angka);
  if (!Number.isFinite(n) || n === 0) return 'Rp 0';
  const negatif = n < 0;
  const s = Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negatif ? '−' : ''}Rp ${s}`;
}

/** 'Kam, 17 Des 2026' */
export function formatTanggalIndo(input) {
  const tgl = keTanggalJakarta(input);
  if (!tgl) return '-';
  const [y, m, d] = tgl.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${NAMA_HARI[dt.getUTCDay()]}, ${d} ${NAMA_BULAN[m - 1]} ${y}`;
}

export function formatQty(qty, satuan = '') {
  const n = Math.round((Number(qty) || 0) * 100) / 100;
  const s = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
  return satuan ? `${s} ${satuan}` : s;
}
