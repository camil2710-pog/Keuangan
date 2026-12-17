import './styles/main.css';
import { supabase, isSupabaseConfigured } from './lib/supabase.js';
import {
  hitungRingkasan,
  agregasiPerHari,
  bandingkanUsaha,
  sisaBon,
  validasiPembayaranBon,
  statusBon,
  totalSisaPelanggan,
  melewatiPlafon,
  stokSaatIni,
  rentangPeriode,
  keTanggalJakarta,
  formatRupiah,
  formatTanggalIndo,
  formatQty
} from './lib/finance.js';
import { buatCsvTransaksi, unduhCsv } from './lib/csv.js';
import { ICONS } from './lib/icons.js';
import { callAi, imageFileToBase64 } from './lib/ai.js';

const BUSINESS_THEMES = {
  ringkasan: {
    color: '#18181B',
    soft: '#E4E4E7',
    heroStart: '#18181B',
    heroEnd: '#27272A'
  },
  ikan: {
    color: '#0F766E',
    soft: '#CCFBF1',
    heroStart: '#0F766E',
    heroEnd: '#115E59'
  },
  beras: {
    color: '#B45309',
    soft: '#FEF3C7',
    heroStart: '#B45309',
    heroEnd: '#92400E'
  },
  parkiran: {
    color: '#1D4ED8',
    soft: '#DBEAFE',
    heroStart: '#1D4ED8',
    heroEnd: '#1E3A8A'
  },
  riwayat: {
    color: '#4338CA',
    soft: '#E0E7FF',
    heroStart: '#3730A3',
    heroEnd: '#312E81'
  }
};

const AVATAR_COLORS = ['#0F766E', '#B45309', '#1D4ED8', '#6D28D9', '#BE123C'];
const DEFAULT_TARGETS = { ikan: 10000000, beras: 10000000, parkiran: 5000000 };
const DEFAULT_PRESETS = [
  { id: 'p1', label: '🅿️ Setoran Parkir Pagi', usaha: 'parkiran', jenis: 'masuk', jumlah: 200000, catatan: 'Setoran shift pagi' },
  { id: 'p2', label: '🐟 Pakan Ikan', usaha: 'ikan', jenis: 'keluar', jumlah: 350000, catatan: 'Beli pakan ikan' },
  { id: 'p3', label: '🐟 Jual Lele', usaha: 'ikan', jenis: 'masuk', jumlah: 125000, catatan: 'Penjualan lele' },
  { id: 'p4', label: '🌾 Jual Beras 5kg', usaha: 'beras', jenis: 'masuk', jumlah: 75000, catatan: 'Beras 5 kg' }
];

function getTargets() {
  try {
    const raw = JSON.parse(localStorage.getItem('keuangan_targets') || '{}');
    return { ...DEFAULT_TARGETS, ...raw };
  } catch {
    return { ...DEFAULT_TARGETS };
  }
}

function getTxPresets() {
  try {
    const custom = JSON.parse(localStorage.getItem('keuangan_tx_presets') || '[]');
    return Array.isArray(custom) && custom.length > 0 ? custom : DEFAULT_PRESETS;
  } catch {
    return DEFAULT_PRESETS;
  }
}

function warnaAvatar(id = '') {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function inisialNama(nama = '') {
  const parts = String(nama).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function waktuRelatif(iso) {
  if (!iso) return '';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return 'baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} menit lalu`;
  const diffJam = Math.floor(diffMin / 60);
  if (diffJam < 24) return `${diffJam} jam lalu`;
  return formatTanggalIndo(iso);
}

// Global Application State
const state = {
  session: null,
  profile: null,
  loading: true,
  loadError: '',
  authMode: 'login', // 'login' | 'register'

  // Navigation
  menu: 'ringkasan', // ringkasan | ikan | beras | parkiran | riwayat | pengaturan
  subtab: 'transaksi', // transaksi | stok | setoran | bon | laporan
  selectedContactId: null,
  bonTipe: 'piutang',
  showDeletedTx: false,

  // Filters
  periodeJenis: 'bulan_ini',
  customDari: keTanggalJakarta(),
  customSampai: keTanggalJakarta(),
  filterUsahaRingkasan: 'semua',
  filterJenis: 'semua',
  filterKategori: 'semua',
  filterPencatat: 'semua',
  filterCari: '',
  laporanBulan: keTanggalJakarta().slice(0, 7),
  riwayatUser: 'semua',
  riwayatTabel: 'semua',

  // Data from Supabase
  profiles: [],
  businesses: [],
  categories: [],
  contacts: [],
  transactions: [],
  parkingSites: [],
  parkingDetails: [],
  stockItems: [],
  stockMovements: [],
  debts: [],
  debtPayments: [],
  auditLogs: [],

  // Bottom Sheet / Drawer & Live Notifications
  sheet: null,
  toast: null,
  liveNotifs: [],
  unreadNotifCount: 0,
  notifSound: localStorage.getItem('keuangan_notif_sound') !== 'off',
  theme: localStorage.getItem('keuangan_theme') === 'dark' ? 'dark' : 'light',

  // AI State
  aiInsights: [],
  aiInsightLoading: false,
  aiAnswer: '',
  aiAskLoading: false,
  aiReportAudit: '',
  aiReportLoading: false
};

function buildAiContext() {
  const maps = getLookupMaps();
  const { dari, sampai } = getRentangAktif();
  const ring = hitungRingkasan(state.transactions, { usaha: 'semua', dari, sampai });
  const perUsaha = bandingkanUsaha(state.transactions, { dari, sampai }).map((u) => ({
    usaha: u.kode,
    masuk: u.masuk,
    keluar: u.keluar,
    laba: u.laba
  }));
  const bonBelumLunas = state.debts
    .filter((d) => !d.deleted_at && sisaBon(d, state.debtPayments) > 0)
    .map((d) => ({
      kontak: maps.contactsById[d.contact_id]?.nama || 'Kontak',
      tipe: d.tipe,
      sisa: sisaBon(d, state.debtPayments),
      status: statusBon(d, state.debtPayments, maps.contactsById[d.contact_id])
    }))
    .slice(0, 15);
  const recentTx = state.transactions
    .filter((t) => !t.deleted_at)
    .slice(0, 20)
    .map((t) => ({
      tgl: keTanggalJakarta(t.tanggal),
      usaha: t.business_kode,
      jenis: t.jenis,
      kategori: maps.categoriesById[t.category_id]?.nama || '',
      jumlah: Number(t.jumlah) || 0,
      catatan: t.catatan || ''
    }));
  return { periode: { dari, sampai }, ringkasan: ring, perUsaha, bonBelumLunas, transaksiTerbaru: recentTx };
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  state.theme = next;
  localStorage.setItem('keuangan_theme', next);
  document.documentElement.setAttribute('data-theme', next);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#07080B' : '#FFF8EC');
}

function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  render();
}

function sapaanWaktu() {
  const jam = new Date().getHours();
  if (jam < 11) return 'Selamat pagi';
  if (jam < 15) return 'Selamat siang';
  if (jam < 19) return 'Selamat sore';
  return 'Selamat malam';
}

function buildSparklineSvg(kodeUsaha) {
  const { dari, sampai } = rentangPeriode('7_hari', new Date());
  const harian = agregasiPerHari(state.transactions, { usaha: kodeUsaha, dari, sampai });
  const vals = harian.map((d) => d.laba);
  if (vals.length === 0) return '';
  const min = Math.min(...vals, 0);
  const max = Math.max(...vals, 1);
  const span = max - min || 1;
  const pts = vals
    .map((v, idx) => {
      const x = vals.length === 1 ? 50 : Math.round((idx / (vals.length - 1)) * 100);
      const y = Math.round(28 - ((v - min) / span) * 24);
      return `${x},${y}`;
    })
    .join(' ');
  const last = vals[vals.length - 1] || 0;
  const tag = last >= 0 ? 'Tren 7h' : '7h turun';
  return `
    <div class="sparkline-wrap" aria-hidden="true">
      <svg class="sparkline-svg" viewBox="0 0 100 32" preserveAspectRatio="none">
        <polyline points="${pts}" />
      </svg>
      <span class="sparkline-tag">${tag}</span>
    </div>
  `;
}

let lastAnimatedMenuKey = '';
function animateHeroBalance() {
  const el = document.querySelector('.hero-balance-val[data-count-val]');
  if (!el) return;
  const target = Number(el.dataset.countVal);
  if (!Number.isFinite(target)) return;
  const key = `${state.menu}:${state.periodeJenis}:${target}`;
  if (lastAnimatedMenuKey === key) return;
  lastAnimatedMenuKey = key;
  const start = performance.now();
  const dur = 650;
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = formatRupiah(target * eased);
    if (p < 1) requestAnimationFrame(step);
    else el.textContent = formatRupiah(target);
  };
  requestAnimationFrame(step);
}

let activeCharts = [];
let toastTimer = null;
let deferredInstallPrompt = null;
let isAppInstalled =
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator?.standalone === true;
let installBannerDismissed = localStorage.getItem('keuangan_install_dismissed') === '1';

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  render();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  isAppInstalled = true;
  showToast('Aplikasi berhasil dipasang! Sekarang bisa dibuka dari layar utama.');
});

async function triggerInstallApp() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    if (choice?.outcome === 'accepted') {
      isAppInstalled = true;
      showToast('Menginstall aplikasi ke perangkat...');
    } else {
      render();
    }
    return;
  }
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
  showToast(
    isIos
      ? 'Di iPhone/iPad: ketuk ikon Bagikan (Share) di bawah Safari, lalu pilih "Tambah ke Layar Utama".'
      : 'Ketuk menu titik tiga (⋮) di browser, lalu pilih "Pasang aplikasi" / "Install app".'
  );
}

async function testNotification() {
  let perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission();
    } catch (_e) {}
  }

  // Bunyikan suara tes meski mode senyap, supaya user bisa cek speaker HP/laptop
  const prevSound = state.notifSound;
  state.notifSound = true;
  bunyiNotifMasuk();
  state.notifSound = prevSound;

  dorongNotifMasuk(
    'Tes Notifikasi Berhasil ✅',
    perm === 'granted'
      ? 'Suara & notifikasi browser aktif dan siap dipakai.'
      : 'Popup aplikasi & suara aktif. Izin notifikasi browser belum diaktifkan/diblokir.'
  );

  if (perm === 'granted') {
    try {
      new Notification('Keuangan Keluarga — Tes Notifikasi', {
        body: 'Mantap! Notifikasi transaksi keluarga berfungsi normal.',
        icon: '/icon.svg'
      });
    } catch (_e) {}
  }
}

function showToast(pesan, undoCallback = null) {
  if (toastTimer) clearTimeout(toastTimer);
  state.toast = { pesan, undoCallback };
  render();
  toastTimer = setTimeout(() => {
    state.toast = null;
    render();
  }, 8000);
}

function getLookupMaps() {
  const businessesById = Object.fromEntries(state.businesses.map((b) => [b.id, b]));
  const businessesByKode = Object.fromEntries(state.businesses.map((b) => [b.kode, b]));
  const categoriesById = Object.fromEntries(state.categories.map((c) => [c.id, c]));
  const contactsById = Object.fromEntries(state.contacts.map((c) => [c.id, c]));
  const profilesById = Object.fromEntries(state.profiles.map((p) => [p.id, p]));
  const sitesById = Object.fromEntries(state.parkingSites.map((s) => [s.id, s]));
  const itemsById = Object.fromEntries(state.stockItems.map((i) => [i.id, i]));
  const parkingByTxId = Object.fromEntries(state.parkingDetails.map((pd) => [pd.transaction_id, pd]));
  return {
    businessesById,
    businessesByKode,
    categoriesById,
    contactsById,
    profilesById,
    sitesById,
    itemsById,
    parkingByTxId
  };
}

function getRentangAktif() {
  if (state.periodeJenis === 'custom') {
    return { dari: state.customDari, sampai: state.customSampai };
  }
  return rentangPeriode(state.periodeJenis, new Date());
}

async function loadAllData() {
  if (!supabase || !state.session) return;
  state.loading = true;
  state.loadError = '';
  render();

  try {
    const [
      profRes,
      busRes,
      catRes,
      conRes,
      txRes,
      siteRes,
      parkDetRes,
      itemRes,
      moveRes,
      debtRes,
      payRes,
      auditRes
    ] = await Promise.all([
      supabase.from('profiles').select('*').order('nama'),
      supabase.from('businesses').select('*'),
      supabase.from('categories').select('*').order('nama'),
      supabase.from('contacts').select('*').is('deleted_at', null).order('nama'),
      supabase.from('transactions').select('*').order('tanggal', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('parking_sites').select('*').order('nama'),
      supabase.from('parking_details').select('*'),
      supabase.from('stock_items').select('*').order('nama'),
      supabase.from('stock_movements').select('*').order('tanggal', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('debts').select('*').order('tanggal', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('debt_payments').select('*').order('tanggal', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('audit_log').select('*').order('waktu', { ascending: false }).limit(200)
    ]);

    const firstErr = [profRes, busRes, catRes, conRes, txRes, siteRes, parkDetRes, itemRes, moveRes, debtRes, payRes, auditRes].find((r) => r.error);
    if (firstErr) throw firstErr.error;

    state.profiles = profRes.data || [];
    state.profile = state.profiles.find((p) => p.id === state.session.user.id) || null;
    state.businesses = busRes.data || [];
    state.categories = catRes.data || [];
    state.contacts = conRes.data || [];

    const busMap = Object.fromEntries(state.businesses.map((b) => [b.id, b.kode]));
    state.transactions = (txRes.data || []).map((t) => ({
      ...t,
      business_kode: busMap[t.business_id] || ''
    }));
    state.parkingSites = siteRes.data || [];
    state.parkingDetails = parkDetRes.data || [];
    state.stockItems = itemRes.data || [];
    state.stockMovements = moveRes.data || [];
    state.debts = debtRes.data || [];
    state.debtPayments = payRes.data || [];
    state.auditLogs = auditRes.data || [];
  } catch (err) {
    state.loadError = err?.message || 'Gagal memuat data dari server.';
  } finally {
    state.loading = false;
    render();
  }
}

async function initAuth() {
  if (!isSupabaseConfigured) {
    state.loading = false;
    render();
    return;
  }

  const { data } = await supabase.auth.getSession();
  state.session = data?.session || null;
let realtimeChannel = null;

function bunyiNotifMasuk() {
  if (!state.notifSound) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [587.33, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.08, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.26);
    });
  } catch (_e) {}
}

function dorongNotifMasuk(judul, isi) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  state.liveNotifs = [{ id, judul, isi, waktu: new Date().toISOString() }, ...state.liveNotifs].slice(0, 4);
  state.unreadNotifCount += 1;
  bunyiNotifMasuk();

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
    try {
      new Notification(judul, { body: isi });
    } catch (_e) {}
  }

  render();
  setTimeout(() => {
    state.liveNotifs = state.liveNotifs.filter((n) => n.id !== id);
    render();
  }, 9000);
}

function mulaiRealtimeNotif() {
  if (!supabase || !state.session || realtimeChannel) return;

  realtimeChannel = supabase
    .channel('keuangan-keluarga-live')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'transactions' },
      async (payload) => {
        const row = payload.new;
        if (!row) return;
        const isSelf = row.created_by === state.session?.user?.id;
        await loadAllData();
        if (!isSelf) {
          const maps = getLookupMaps();
          const pelaku = maps.profilesById[row.created_by]?.nama || 'Anggota';
          const usaha = maps.businessesById[row.business_id]?.nama || 'Usaha';
          const arah = row.jenis === 'masuk' ? 'Uang Masuk' : 'Uang Keluar';
          dorongNotifMasuk(
            `${pelaku} mencatat ${arah}`,
            `${usaha}: ${formatRupiah(row.jumlah)}${row.catatan ? ` · ${row.catatan}` : ''}`
          );
        }
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'debts' },
      async (payload) => {
        const row = payload.new;
        if (!row || row.created_by === state.session?.user?.id) return;
        await loadAllData();
        const maps = getLookupMaps();
        const pelaku = maps.profilesById[row.created_by]?.nama || 'Anggota';
        const kontak = maps.contactsById[row.contact_id]?.nama || '';
        dorongNotifMasuk(
          `${pelaku} menambah catatan bon`,
          `${kontak ? kontak + ' · ' : ''}${formatRupiah(row.jumlah_awal)}`
        );
      }
    )
    .subscribe();
}

function hentikanRealtimeNotif() {
  if (realtimeChannel && supabase) {
    supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
}

  if (state.session) {
    await loadAllData();
    mulaiRealtimeNotif();
  } else {
    state.loading = false;
    render();
  }

  supabase.auth.onAuthStateChange(async (event, session) => {
    state.session = session;
    if (event === 'PASSWORD_RECOVERY') {
      state.sheet = { mode: 'recovery' };
    }
    if (session) {
      await loadAllData();
      mulaiRealtimeNotif();
    } else {
      hentikanRealtimeNotif();
      state.profile = null;
      render();
    }
  });
}

// ============================================================================
// RENDERING COMPONENTS
// ============================================================================

function renderMissingEnv() {
  return `
    <div class="login-wrap">
      <div class="login-card">
        <div class="brand-mark" style="margin-bottom:14px;">${ICONS.brand}</div>
        <h1 style="margin:0 0 8px 0;font-size:22px;font-weight:800;">Konfigurasi Supabase Belum Diisi</h1>
        <p style="margin:0;color:var(--text-sec);">Salin <code>.env.example</code> menjadi <code>.env</code> lalu isi <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code> sesuai panduan di <code>SETUP.md</code>.</p>
      </div>
    </div>
  `;
}

function renderLogin() {
  const isRegister = state.authMode === 'register';
  const isForgot = state.authMode === 'forgot';
  return `
    <div class="login-wrap">
      <form id="login-form" class="login-card view-animate">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="brand-mark" style="width:44px;height:44px;border-radius:14px;">${ICONS.brand}</div>
            <div>
              <h1 style="margin:0;font-size:22px;font-weight:800;letter-spacing:-0.02em;">Keuangan Keluarga</h1>
              <p style="margin:2px 0 0 0;font-size:13px;color:var(--text-sec);">Ikan · Beras · Parkiran</p>
            </div>
          </div>
          <button type="button" class="icon-chip-btn js-toggle-theme" aria-label="Ganti mode gelap atau terang" title="Ganti Tema">
            ${state.theme === 'dark' ? ICONS.sun : ICONS.moon}
          </button>
        </div>

        <div class="subtabs" style="width:100%;margin-bottom:18px;">
          <button type="button" class="subtab-btn ${!isRegister && !isForgot ? 'active' : ''}" data-auth-mode="login">Masuk</button>
          <button type="button" class="subtab-btn ${isRegister ? 'active' : ''}" data-auth-mode="register">Daftar Akun</button>
        </div>

        <div id="login-error" class="warning-box" style="display:none;"></div>
        <div id="login-info" class="card" style="display:none;margin-bottom:12px;background:var(--masuk-soft);border-color:var(--masuk-border);color:var(--masuk);font-weight:600;"></div>

        ${
          isForgot
            ? `<p style="font-size:13px;color:var(--text-sec);margin:0 0 12px;">Masukkan email akun Anda. Kami akan mengirimkan link untuk membuat kata sandi baru.</p>`
            : ''
        }

        ${
          isRegister
            ? `<div class="field">
                <label for="login-nama">Nama panggilan</label>
                <input id="login-nama" class="input" type="text" required placeholder="Contoh: Bapak / Ibu / Haikal" />
              </div>`
            : ''
        }
        <div class="field">
          <label for="login-email">Email</label>
          <input id="login-email" class="input" type="email" required autocomplete="email" placeholder="nama@email.com" />
        </div>
        ${
          !isForgot
            ? `<div class="field">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <label for="login-pass">Kata sandi</label>
                  ${!isRegister ? `<button type="button" class="link-btn" data-auth-mode="forgot">Lupa kata sandi?</button>` : ''}
                </div>
                <div style="display:flex;gap:8px;">
                  <input id="login-pass" class="input" type="password" required minlength="6" autocomplete="${isRegister ? 'new-password' : 'current-password'}" />
                  <button type="button" id="toggle-pass" class="btn">Tampilkan</button>
                </div>
              </div>`
            : ''
        }
        <button type="submit" id="login-submit" class="btn btn-primary" style="width:100%;margin-top:8px;min-height:48px;">
          ${isForgot ? 'Kirim Link Reset' : isRegister ? 'Daftar & Masuk' : 'Masuk'}
        </button>
        ${
          isForgot
            ? `<button type="button" class="btn" data-auth-mode="login" style="width:100%;margin-top:8px;">Kembali ke Masuk</button>`
            : ''
        }
      </form>
    </div>
  `;
}

function renderHeroPeriodControls(includeBusinessFilter = false) {
  const { dari, sampai } = getRentangAktif();
  return `
    <div class="hero-controls">
      <select id="sel-periode" class="hero-select" aria-label="Pilih periode">
        <option value="hari_ini" ${state.periodeJenis === 'hari_ini' ? 'selected' : ''}>Hari ini</option>
        <option value="7_hari" ${state.periodeJenis === '7_hari' ? 'selected' : ''}>7 hari</option>
        <option value="30_hari" ${state.periodeJenis === '30_hari' ? 'selected' : ''}>30 hari</option>
        <option value="bulan_ini" ${state.periodeJenis === 'bulan_ini' ? 'selected' : ''}>Bulan ini</option>
        <option value="custom" ${state.periodeJenis === 'custom' ? 'selected' : ''}>Pilih tanggal</option>
      </select>
      ${
        state.periodeJenis === 'custom'
          ? `<input type="date" id="inp-dari" class="hero-date" value="${esc(dari)}" aria-label="Tanggal mulai" />
             <input type="date" id="inp-sampai" class="hero-date" value="${esc(sampai)}" aria-label="Tanggal akhir" />`
          : ''
      }
      ${
        includeBusinessFilter
          ? `<select id="sel-usaha-ringkasan" class="hero-select" aria-label="Filter usaha">
              <option value="semua" ${state.filterUsahaRingkasan === 'semua' ? 'selected' : ''}>Semua usaha</option>
              <option value="ikan" ${state.filterUsahaRingkasan === 'ikan' ? 'selected' : ''}>Ikan</option>
              <option value="beras" ${state.filterUsahaRingkasan === 'beras' ? 'selected' : ''}>Beras</option>
              <option value="parkiran" ${state.filterUsahaRingkasan === 'parkiran' ? 'selected' : ''}>Parkiran</option>
            </select>`
          : ''
      }
      <button type="button" class="btn-hero-cta desktop-catat" data-action="open-catat">${ICONS.plus} Catat</button>
    </div>
  `;
}

function renderRingkasan() {
  const maps = getLookupMaps();
  const { dari, sampai } = getRentangAktif();
  const theme = BUSINESS_THEMES.ringkasan;
  const ring = hitungRingkasan(state.transactions, {
    usaha: state.filterUsahaRingkasan,
    dari,
    sampai
  });
  const perbandingan = bandingkanUsaha(state.transactions, { dari, sampai });

  const warnings = [];
  if (ring.keluar > ring.masuk && (ring.masuk > 0 || ring.keluar > 0)) {
    warnings.push('Pengeluaran pada periode ini lebih besar dari pemasukan.');
  }
  if (ring.saldo < 0) {
    warnings.push(`Saldo kas saat ini negatif (${formatRupiah(ring.saldo)}).`);
  }

  let sisaPiutangUmum = 0;
  let sisaPiutangKeluarga = 0;
  let jumlahLewatTempo = 0;

  for (const d of state.debts) {
    if (d.deleted_at || d.tipe !== 'piutang') continue;
    const sisa = sisaBon(d, state.debtPayments);
    if (sisa <= 0) continue;
    const contact = maps.contactsById[d.contact_id];
    if (contact?.kelompok === 'keluarga') {
      sisaPiutangKeluarga += sisa;
    } else {
      sisaPiutangUmum += sisa;
      if (statusBon(d, state.debtPayments, contact) === 'lewat_tempo') {
        jumlahLewatTempo += 1;
      }
    }
  }

  if (jumlahLewatTempo > 0) {
    warnings.push(`Ada ${jumlahLewatTempo} bon pelanggan umum yang melewati jatuh tempo.`);
  }

  const totalUtangKita = state.debts
    .filter((d) => !d.deleted_at && d.tipe === 'utang')
    .reduce((acc, d) => acc + sisaBon(d, state.debtPayments), 0);

  const recentLogs = state.auditLogs.slice(0, 5);

  const namaSapaan = (state.profile?.nama || 'Keluarga').split(' ')[0];
  return `
    <div class="view-animate">
      <div class="greeting-bar">
        <div>
          <div class="greeting-date">${formatTanggalIndo(keTanggalJakarta(new Date()))}</div>
          <h2 class="greeting-title">${sapaanWaktu()}, ${esc(namaSapaan)} 👋</h2>
        </div>
      </div>

      ${
        deferredInstallPrompt && !isAppInstalled && !installBannerDismissed
          ? `<div class="card" style="margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 16px;">
              <div style="font-size:13.5px;font-weight:600;">
                📲 <strong>Pasang jadi Aplikasi HP/Laptop</strong> biar lebih cepat dibuka tanpa lewat browser.
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                <button type="button" class="btn btn-sm btn-primary js-install-app">Pasang Sekarang</button>
                <button type="button" id="btn-dismiss-install" class="btn btn-sm" aria-label="Tutup">×</button>
              </div>
            </div>`
          : ''
      }

      <div class="hero-banner" data-hero-kode="ringkasan" style="--hero-start:${theme.heroStart};--hero-end:${theme.heroEnd};">
        <div class="hero-top">
          <div>
            <span class="hero-kicker">${ICONS.ringkasan} Buku Kas Gabungan</span>
            <h2 class="hero-title">Ringkasan Keuangan</h2>
            <div class="hero-subtitle">${formatTanggalIndo(dari)} s.d. ${formatTanggalIndo(sampai)}</div>
          </div>
          ${renderHeroPeriodControls(true)}
        </div>

        <div class="hero-balance-label">Saldo Kas Aktual</div>
        <div class="hero-balance-val num" data-count-val="${ring.saldo}">${formatRupiah(ring.saldo)}</div>

        <div class="hero-metrics-strip">
          <div class="hero-metric-box">
            <div class="hero-metric-lbl">${ICONS.arrowDownLeft} Uang Masuk</div>
            <div class="hero-metric-num num">+${formatRupiah(ring.masuk)}</div>
          </div>
          <div class="hero-metric-box">
            <div class="hero-metric-lbl">${ICONS.arrowUpRight} Uang Keluar</div>
            <div class="hero-metric-num num">−${formatRupiah(ring.keluar)}</div>
          </div>
          <div class="hero-metric-box" style="grid-column: span 2 / auto;">
            <div class="hero-metric-lbl">Selisih Periode</div>
            <div class="hero-metric-num num">${ring.laba >= 0 ? '+' : ''}${formatRupiah(ring.laba)}</div>
          </div>
        </div>
      </div>

      ${warnings.map((w) => `<div class="warning-box" role="status">${esc(w)}</div>`).join('')}

      <div class="section-heading" style="flex-wrap:wrap;gap:8px;">
        <span>Performa Per Usaha</span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" id="btn-atur-target" class="btn btn-sm">Atur Target</button>
          <button type="button" id="btn-kirim-wa-ringkasan" class="btn btn-sm btn-wa">Kirim ke WA</button>
          <button type="button" id="btn-ekspor-excel-ringkasan" class="btn btn-sm btn-primary">
            ${ICONS.download} Rekap Excel (.xls)
          </button>
        </div>
      </div>

      <div class="grid-3" style="margin-bottom:20px;">
        ${perbandingan
          .map((u) => {
            const nama = u.kode === 'ikan' ? 'Usaha Ikan' : u.kode === 'beras' ? 'Usaha Beras' : 'Usaha Parkiran';
            const t = BUSINESS_THEMES[u.kode];
            const targets = getTargets();
            const targetVal = Number(targets[u.kode]) || 0;
            const pctTarget = targetVal > 0 ? Math.max(0, Math.min(100, Math.round((u.laba / targetVal) * 100))) : 0;
            return `
              <div class="business-card" data-biz="${u.kode}" style="--accent:${t.color};" data-nav-menu="${u.kode}">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                  <div style="display:flex;align-items:center;gap:10px;">
                    <span style="width:36px;height:36px;border-radius:10px;background:${t.soft};color:${t.color};display:inline-flex;align-items:center;justify-content:center;border:1.5px solid var(--border);">
                      ${ICONS[u.kode]}
                    </span>
                    <strong style="font-size:16px;font-weight:800;">${nama}</strong>
                  </div>
                  <span style="opacity:0.7;">${ICONS.chevronRight}</span>
                </div>

                ${buildSparklineSvg(u.kode)}

                <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">
                  <span style="color:var(--text-sec);">Masuk</span>
                  <span class="num masuk-txt">+${formatRupiah(u.masuk)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:10px;">
                  <span style="color:var(--text-sec);">Keluar</span>
                  <span class="num keluar-txt">−${formatRupiah(u.keluar)}</span>
                </div>

                <div style="padding-top:10px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
                  <span style="font-size:13px;font-weight:700;color:var(--text-sec);">Laba / Rugi</span>
                  <span class="num ${u.laba >= 0 ? 'masuk-txt' : 'keluar-txt'}" style="font-size:15px;">
                    ${u.laba >= 0 ? '+' : ''}${formatRupiah(u.laba)}
                  </span>
                </div>
                ${
                  targetVal > 0
                    ? `<div class="target-box">
                        <div class="target-head">
                          <span>Target ${formatRupiah(targetVal)}</span>
                          <span class="num">${pctTarget}%</span>
                        </div>
                        <div class="target-bar">
                          <div class="target-fill ${pctTarget >= 100 ? 'hit' : ''}" style="width:${pctTarget}%;"></div>
                        </div>
                      </div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>

      <div class="card ai-box" style="margin-bottom:20px;">
        <div class="ai-box-head">
          <span style="display:inline-flex;align-items:center;gap:6px;">${ICONS.sparkle} Asisten Keuangan AI</span>
          <button type="button" id="btn-ai-insight" class="btn btn-sm" ${state.aiInsightLoading ? 'disabled' : ''}>
            ${state.aiInsightLoading ? 'Menganalisa...' : '✨ Analisa Insight'}
          </button>
        </div>
        ${
          state.aiInsights.length > 0
            ? `<ul class="ai-insight-list" style="margin-bottom:12px;">
                ${state.aiInsights.map((i) => `<li>${esc(i)}</li>`).join('')}
              </ul>`
            : `<div style="font-size:13px;color:var(--text-sec);margin-bottom:10px;">Klik <strong>Analisa Insight</strong> atau tanya langsung soal keuangan usaha lo di bawah ini.</div>`
        }
        <form id="form-ai-ask" class="ai-input-row">
          <input type="text" id="inp-ai-ask" class="input" placeholder="Tanya AI: misal 'bulan ini untung paling gede dari mana?'" required />
          <button type="submit" class="btn btn-primary" ${state.aiAskLoading ? 'disabled' : ''}>
            ${state.aiAskLoading ? 'Mikir...' : 'Tanya AI'}
          </button>
        </form>
        ${state.aiAnswer ? `<div class="ai-answer">${esc(state.aiAnswer)}</div>` : ''}
      </div>

      <div class="grid-2" style="margin-bottom:20px;">
        <div class="card">
          <div class="section-heading"><span>Arus Kas Harian</span></div>
          <div style="height:230px;"><canvas id="chart-harian"></canvas></div>
        </div>
        <div class="card">
          <div class="section-heading"><span>Perbandingan Antar Usaha</span></div>
          <div style="height:230px;"><canvas id="chart-usaha"></canvas></div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="section-heading"><span>Posisi Bon Belum Lunas</span></div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);">
            <span style="font-weight:600;">Piutang Pelanggan Umum</span>
            <strong class="num" style="font-size:15px;">${formatRupiah(sisaPiutangUmum)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);">
            <span style="font-weight:600;">Piutang Keluarga <span class="badge badge-keluarga">Keluarga</span></span>
            <strong class="num" style="font-size:15px;">${formatRupiah(sisaPiutangKeluarga)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;">
            <span style="font-weight:600;">Utang Kita ke Pemasok</span>
            <strong class="num keluar-txt" style="font-size:15px;">${formatRupiah(totalUtangKita)}</strong>
          </div>
        </div>

        <div class="card">
          <div class="section-heading">
            <span>Aktivitas Terbaru</span>
            <button type="button" class="btn btn-sm" data-nav-menu="riwayat">Lihat Semua</button>
          </div>
          ${
            recentLogs.length === 0
              ? `<p style="color:var(--text-sec);margin:0;">Belum ada aktivitas tercatat.</p>`
              : recentLogs
                  .map((log) => {
                    const deskripsi = ringkasAudit(log, maps);
                    return `<div style="display:flex;align-items:flex-start;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);font-size:14px;">
                      <span class="avatar" style="width:28px;height:28px;font-size:11px;background:${warnaAvatar(log.user_id || log.nama_user)};">
                        ${inisialNama(log.nama_user)}
                      </span>
                      <div style="flex:1;min-width:0;">
                        <div><strong>${esc(log.nama_user)}</strong> ${esc(deskripsi)}</div>
                        <div style="font-size:12px;color:var(--text-muted);">${waktuRelatif(log.waktu)}</div>
                      </div>
                    </div>`;
                  })
                  .join('')
          }
        </div>
      </div>
    </div>
  `;
}

function ringkasAudit(log, maps) {
  const tblLabel = {
    transactions: 'transaksi',
    debts: 'catatan bon',
    debt_payments: 'pembayaran bon',
    stock_movements: 'stok',
    stock_items: 'barang stok',
    categories: 'kategori',
    contacts: 'kontak',
    parking_sites: 'lokasi parkir',
    profiles: 'anggota keluarga'
  }[log.tabel] || log.tabel;

  const data = log.nilai_baru || log.nilai_lama || {};
  if (log.tabel === 'profiles') {
    const targetNama = data.nama ? ` (${data.nama})` : '';
    if (log.aksi === 'hapus') return `menghapus permanen anggota keluarga${targetNama}`;
    if (log.nilai_lama && log.nilai_baru && log.nilai_lama.aktif !== log.nilai_baru.aktif) {
      return `${log.nilai_baru.aktif ? 'mengaktifkan kembali' : 'menonaktifkan'} anggota keluarga${targetNama}`;
    }
    return `mengubah profil anggota${targetNama}`;
  }

  const nominal = data.jumlah || data.jumlah_awal;
  const usahaKode = data.business_id ? maps.businessesById[data.business_id]?.nama : '';
  const nominalStr = nominal ? ` ${formatRupiah(nominal)}` : '';
  const usahaStr = usahaKode ? ` di ${usahaKode}` : '';

  if (log.aksi === 'tambah') return `menambah ${tblLabel}${nominalStr}${usahaStr}`;
  if (log.aksi === 'ubah') return `mengubah ${tblLabel}${nominalStr}${usahaStr}`;
  if (log.aksi === 'hapus') return `menghapus ${tblLabel}${nominalStr}${usahaStr}`;
  if (log.aksi === 'pulihkan') return `memulihkan ${tblLabel}${nominalStr}${usahaStr}`;
  return `${log.aksi} ${tblLabel}`;
}

function renderUsahaPage(kodeUsaha) {
  const maps = getLookupMaps();
  const business = maps.businessesByKode[kodeUsaha];
  if (!business) return `<div class="card">Usaha tidak ditemukan.</div>`;

  const theme = BUSINESS_THEMES[kodeUsaha];
  const { dari, sampai } = getRentangAktif();
  const ring = hitungRingkasan(state.transactions, { usaha: kodeUsaha, dari, sampai });

  const subtabs =
    kodeUsaha === 'parkiran'
      ? [
          { id: 'transaksi', label: 'Transaksi' },
          { id: 'setoran', label: 'Setoran' },
          { id: 'bon', label: 'Bon' },
          { id: 'laporan', label: 'Laporan' }
        ]
      : [
          { id: 'transaksi', label: 'Transaksi' },
          { id: 'stok', label: 'Stok' },
          { id: 'bon', label: 'Bon' },
          { id: 'laporan', label: 'Laporan' }
        ];

  if (!subtabs.some((s) => s.id === state.subtab)) {
    state.subtab = 'transaksi';
  }

  let bodyHtml = '';
  if (state.subtab === 'transaksi') bodyHtml = renderTabTransaksi(business, maps);
  else if (state.subtab === 'stok') bodyHtml = renderTabStok(business);
  else if (state.subtab === 'setoran') bodyHtml = renderTabSetoranParkir(business);
  else if (state.subtab === 'bon') bodyHtml = renderTabBon(business, maps);
  else if (state.subtab === 'laporan') bodyHtml = renderTabLaporan(business, maps);

  return `
    <div class="view-animate">
      <div class="hero-banner" data-hero-kode="${kodeUsaha}" style="--hero-start:${theme.heroStart};--hero-end:${theme.heroEnd};">
        <div class="hero-top">
          <div>
            <span class="hero-kicker">${ICONS[kodeUsaha]} Unit Usaha</span>
            <h2 class="hero-title">Usaha ${esc(business.nama)}</h2>
            <div class="hero-subtitle">${formatTanggalIndo(dari)} s.d. ${formatTanggalIndo(sampai)}</div>
          </div>
          ${renderHeroPeriodControls(false)}
        </div>

        <div class="hero-metrics-strip" style="margin-top:8px;padding-top:14px;">
          <div class="hero-metric-box">
            <div class="hero-metric-lbl">${ICONS.arrowDownLeft} Uang Masuk</div>
            <div class="hero-metric-num num">+${formatRupiah(ring.masuk)}</div>
          </div>
          <div class="hero-metric-box">
            <div class="hero-metric-lbl">${ICONS.arrowUpRight} Uang Keluar</div>
            <div class="hero-metric-num num">−${formatRupiah(ring.keluar)}</div>
          </div>
          <div class="hero-metric-box" style="grid-column: span 2 / auto;">
            <div class="hero-metric-lbl">Laba / Rugi Periode</div>
            <div class="hero-metric-num num">${ring.laba >= 0 ? '+' : ''}${formatRupiah(ring.laba)}</div>
          </div>
        </div>
      </div>

      <div class="subtabs-wrap">
        <div class="subtabs" role="tablist">
          ${subtabs
            .map(
              (st) => `
            <button type="button" role="tab" aria-selected="${state.subtab === st.id}"
              class="subtab-btn ${state.subtab === st.id ? 'active' : ''}"
              data-subtab="${st.id}">${st.label}</button>
          `
            )
            .join('')}
        </div>
      </div>

      ${bodyHtml}
    </div>
  `;
}

function renderTabTransaksi(business, maps) {
  const { dari, sampai } = getRentangAktif();
  const catsUsaha = state.categories.filter((c) => c.business_id === business.id);

  const list = state.transactions.filter((t) => {
    if (t.business_id !== business.id) return false;
    if (state.showDeletedTx ? !t.deleted_at : Boolean(t.deleted_at)) return false;
    if (!state.showDeletedTx) {
      const tgl = keTanggalJakarta(t.tanggal);
      if (dari && tgl < dari) return false;
      if (sampai && tgl > sampai) return false;
    }
    if (state.filterJenis !== 'semua' && t.jenis !== state.filterJenis) return false;
    if (state.filterKategori !== 'semua' && t.category_id !== state.filterKategori) return false;
    if (state.filterPencatat !== 'semua' && t.created_by !== state.filterPencatat) return false;
    if (state.filterCari.trim()) {
      const q = state.filterCari.toLowerCase();
      const catNama = (maps.categoriesById[t.category_id]?.nama || '').toLowerCase();
      const note = (t.catatan || '').toLowerCase();
      if (!catNama.includes(q) && !note.includes(q)) return false;
    }
    return true;
  });

  return `
    <div class="card" style="margin-bottom:14px;padding:12px;">
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        <div style="position:relative;flex:1;min-width:200px;">
          <span style="position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--text-muted);pointer-events:none;">${ICONS.search}</span>
          <input type="search" id="tx-cari" class="input" style="padding-left:38px;" placeholder="Cari catatan atau kategori..." value="${esc(state.filterCari)}" />
        </div>
        <select id="tx-jenis" class="select" style="width:auto;flex:1;min-width:140px;" aria-label="Filter jenis">
          <option value="semua" ${state.filterJenis === 'semua' ? 'selected' : ''}>Masuk & Keluar</option>
          <option value="masuk" ${state.filterJenis === 'masuk' ? 'selected' : ''}>Masuk saja</option>
          <option value="keluar" ${state.filterJenis === 'keluar' ? 'selected' : ''}>Keluar saja</option>
        </select>
        <select id="tx-kategori" class="select" style="width:auto;flex:1;min-width:140px;" aria-label="Filter kategori">
          <option value="semua">Semua kategori</option>
          ${catsUsaha.map((c) => `<option value="${c.id}" ${state.filterKategori === c.id ? 'selected' : ''}>${esc(c.nama)}</option>`).join('')}
        </select>
        <select id="tx-pencatat" class="select" style="width:auto;flex:1;min-width:140px;" aria-label="Filter pencatat">
          <option value="semua">Semua anggota</option>
          ${state.profiles.map((p) => `<option value="${p.id}" ${state.filterPencatat === p.id ? 'selected' : ''}>${esc(p.nama)}</option>`).join('')}
        </select>
        <button type="button" id="toggle-deleted-tx" class="btn ${state.showDeletedTx ? 'btn-primary' : ''}">
          ${state.showDeletedTx ? 'Kembali ke aktif' : 'Terhapus'}
        </button>
      </div>
    </div>

    ${
      list.length === 0
        ? `<div class="empty-state">
            ${ICONS.emptyLedger}
            <h4>Belum ada catatan di ${esc(business.nama)}</h4>
            <p>Mulai catat uang masuk atau keluar hari ini agar arus kas usaha tercatat rapi dan transparan.</p>
            <button type="button" class="btn btn-primary" data-action="open-catat">${ICONS.plus} Catat yang Pertama</button>
          </div>`
        : `<div class="tx-list">
            ${list
              .map((t) => {
                const cat = maps.categoriesById[t.category_id]?.nama || 'Kategori';
                const pencatat = maps.profilesById[t.created_by]?.nama || 'Anggota';
                const pernahDiubah = t.updated_at && t.created_at && new Date(t.updated_at).getTime() - new Date(t.created_at).getTime() > 2000;
                const isMasuk = t.jenis === 'masuk';
                return `
                  <div class="tx-item" data-tx-detail="${t.id}">
                    <div class="tx-item-left">
                      <div class="tx-dir-icon ${isMasuk ? 'masuk' : 'keluar'}">
                        ${isMasuk ? ICONS.arrowDownLeft : ICONS.arrowUpRight}
                      </div>
                      <div style="min-width:0;">
                        <div class="tx-title">${esc(cat)}${t.catatan ? ` · <span class="tx-note">${esc(t.catatan)}</span>` : ''}</div>
                        <div class="tx-meta">
                          <span>${formatTanggalIndo(t.tanggal)}</span>
                          <span>·</span>
                          <span>${esc(pencatat)}</span>
                          ${pernahDiubah ? '<span class="badge">diubah</span>' : ''}
                          ${t.bukti_path ? '<span class="badge">ada foto</span>' : ''}
                        </div>
                      </div>
                    </div>
                    <div style="text-align:right;flex-shrink:0;">
                      <div class="num ${isMasuk ? 'masuk-txt' : 'keluar-txt'}" style="font-size:16px;">
                        ${isMasuk ? '+' : '−'}${formatRupiah(t.jumlah)}
                      </div>
                      ${
                        t.deleted_at
                          ? `<button type="button" class="btn btn-sm" style="margin-top:6px;" data-restore-tx="${t.id}">Pulihkan</button>`
                          : ''
                      }
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>`
    }
  `;
}

function renderTabStok(business) {
  const items = state.stockItems.filter((i) => i.business_id === business.id && i.aktif);

  return `
    ${
      items.length === 0
        ? `<div class="empty-state">
            ${ICONS.emptyLedger}
            <h4>Belum ada barang stok</h4>
            <p>Tambahkan jenis barang stok (mis. Ikan lele atau Beras 25kg) di menu Pengaturan.</p>
            <button type="button" class="btn btn-primary" data-nav-menu="pengaturan">Buka Pengaturan</button>
          </div>`
        : `<div class="tx-list" style="margin-bottom:20px;">
            ${items
              .map((item) => {
                const moves = state.stockMovements.filter((m) => m.item_id === item.id);
                const sisa = stokSaatIni(moves);
                return `
                  <div class="card">
                    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
                      <div>
                        <div style="font-size:16px;font-weight:800;">${esc(item.nama)}</div>
                        <div class="stat-val num ${sisa < 0 ? 'keluar-txt' : ''}" style="margin-top:4px;font-size:24px;">
                          ${formatQty(sisa, item.satuan)}
                        </div>
                        ${sisa < 0 ? `<div class="badge badge-warn" style="margin-top:6px;">Stok minus, mohon periksa</div>` : ''}
                      </div>
                      <div style="display:flex;flex-wrap:wrap;gap:8px;">
                        <button type="button" class="btn btn-masuk btn-sm" data-stok-move="${item.id}" data-stok-jenis="masuk">+ Masuk</button>
                        <button type="button" class="btn btn-keluar btn-sm" data-stok-move="${item.id}" data-stok-jenis="keluar">− Keluar</button>
                        <button type="button" class="btn btn-sm" data-stok-move="${item.id}" data-stok-jenis="penyesuaian">Koreksi</button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>`
    }

    <div class="section-heading"><span>Riwayat Pergerakan Stok</span></div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Tanggal</th>
            <th>Barang</th>
            <th>Jenis</th>
            <th>Jumlah</th>
            <th>Catatan</th>
          </tr>
        </thead>
        <tbody>
          ${state.stockMovements
            .filter((m) => !m.deleted_at && items.some((i) => i.id === m.item_id))
            .slice(0, 30)
            .map((m) => {
              const item = items.find((i) => i.id === m.item_id);
              return `
                <tr>
                  <td>${formatTanggalIndo(m.tanggal)}</td>
                  <td><strong>${esc(item?.nama || '')}</strong></td>
                  <td><span class="badge">${esc(m.jenis)}</span></td>
                  <td class="num ${m.jenis === 'keluar' ? 'keluar-txt' : 'masuk-txt'}">
                    ${m.jenis === 'keluar' ? '−' : m.jenis === 'masuk' ? '+' : ''}${formatQty(m.qty, item?.satuan || '')}
                  </td>
                  <td>${esc(m.catatan || '-')}</td>
                </tr>
              `;
            })
            .join('') || `<tr><td colspan="5" style="color:var(--text-muted);">Belum ada pergerakan stok.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderTabSetoranParkir() {
  const sites = state.parkingSites.filter((s) => s.aktif);
  const modeLabel = {
    harian: 'Setoran harian (total setoran)',
    kendaraan: 'Per kendaraan (jumlah x tarif)',
    shift: 'Per shift dan petugas'
  };

  return `
    ${
      sites.length === 0
        ? `<div class="empty-state">
            ${ICONS.emptyLedger}
            <h4>Belum ada lokasi parkir</h4>
            <p>Tambahkan titik lokasi parkir beserta mode setorannya di Pengaturan.</p>
            <button type="button" class="btn btn-primary" data-nav-menu="pengaturan">Buka Pengaturan</button>
          </div>`
        : `<div class="tx-list">
            ${sites
              .map(
                (s) => `
              <div class="card" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
                <div>
                  <strong style="font-size:17px;font-weight:800;">${esc(s.nama)}</strong>
                  <div style="font-size:13px;color:var(--text-sec);margin-top:2px;">${modeLabel[s.mode] || s.mode}</div>
                </div>
                <button type="button" class="btn btn-primary" data-catat-parkir="${s.id}">${ICONS.plus} Input Setoran</button>
              </div>
            `
              )
              .join('')}
          </div>`
    }
  `;
}

function renderTabBon(business, maps) {
  if (state.selectedContactId) {
    return renderBukuBonDetail(business, maps, state.selectedContactId);
  }

  const relevantDebts = state.debts.filter(
    (d) => !d.deleted_at && d.business_id === business.id && d.tipe === state.bonTipe
  );

  const grouped = new Map();
  for (const d of relevantDebts) {
    const sisa = sisaBon(d, state.debtPayments);
    if (!grouped.has(d.contact_id)) {
      grouped.set(d.contact_id, { contactId: d.contact_id, totalSisa: 0, lewatTempo: false });
    }
    const g = grouped.get(d.contact_id);
    g.totalSisa += sisa;
    const contact = maps.contactsById[d.contact_id];
    if (statusBon(d, state.debtPayments, contact) === 'lewat_tempo') {
      g.lewatTempo = true;
    }
  }

  for (const c of state.contacts) {
    if (!grouped.has(c.id)) {
      grouped.set(c.id, { contactId: c.id, totalSisa: 0, lewatTempo: false });
    }
  }

  const rows = Array.from(grouped.values()).sort((a, b) => b.totalSisa - a.totalSisa);

  return `
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:14px;">
      <div class="pill-group">
        <button type="button" class="pill-btn ${state.bonTipe === 'piutang' ? 'selected' : ''}" data-bon-tipe="piutang">Orang berutang ke kita</button>
        <button type="button" class="pill-btn ${state.bonTipe === 'utang' ? 'selected' : ''}" data-bon-tipe="utang">Kita berutang</button>
      </div>
    </div>

    <div class="tx-list">
      ${
        rows.length === 0
          ? `<div class="empty-state">
              ${ICONS.emptyLedger}
              <h4>Belum ada kontak</h4>
              <p>Tambahkan nama pelanggan atau pemasok terlebih dahulu di menu Pengaturan.</p>
              <button type="button" class="btn btn-primary" data-nav-menu="pengaturan">Tambah Kontak</button>
            </div>`
          : rows
              .map((r) => {
                const c = maps.contactsById[r.contactId];
                if (!c) return '';
                return `
                  <div class="tx-item" data-open-buku-bon="${c.id}">
                    <div class="tx-item-left">
                      <span class="avatar" style="background:${warnaAvatar(c.id)};">${inisialNama(c.nama)}</span>
                      <div>
                        <div class="tx-title">
                          ${esc(c.nama)}
                          ${c.kelompok === 'keluarga' ? `<span class="badge badge-keluarga" style="margin-left:6px;">Keluarga</span>` : ''}
                        </div>
                        <div class="tx-meta">
                          ${r.totalSisa === 0 ? '<span class="badge badge-lunas">Lunas / Rp 0</span>' : ''}
                          ${r.lewatTempo ? '<span class="badge badge-warn">Lewat jatuh tempo</span>' : ''}
                        </div>
                      </div>
                    </div>
                    <div style="text-align:right;flex-shrink:0;">
                      <div style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;">Sisa bon</div>
                      <div class="num" style="font-size:16px;font-weight:700;">${formatRupiah(r.totalSisa)}</div>
                    </div>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

function renderBukuBonDetail(business, maps, contactId) {
  const contact = maps.contactsById[contactId];
  if (!contact) {
    state.selectedContactId = null;
    return '';
  }

  const isKeluarga = contact.kelompok === 'keluarga';
  const debts = state.debts.filter(
    (d) => !d.deleted_at && d.contact_id === contactId && d.business_id === business.id && d.tipe === state.bonTipe
  );
  const debtIds = new Set(debts.map((d) => d.id));
  const payments = state.debtPayments.filter((p) => !p.deleted_at && debtIds.has(p.debt_id));

  const totalSisa = debts.reduce((acc, d) => acc + sisaBon(d, payments), 0);
  const plafon = !isKeluarga && contact.plafon != null ? Number(contact.plafon) : null;
  const pctPlafon = plafon && plafon > 0 ? Math.min(100, Math.round((totalSisa / plafon) * 100)) : 0;

  const entries = [
    ...debts.map((d) => ({
      kind: 'bon',
      id: d.id,
      tanggal: d.tanggal,
      created_at: d.created_at,
      jumlah: Number(d.jumlah_awal),
      catatan: d.catatan,
      jatuh_tempo: d.jatuh_tempo,
      created_by: d.created_by
    })),
    ...payments.map((p) => ({
      kind: 'bayar',
      id: p.id,
      tanggal: p.tanggal,
      created_at: p.created_at,
      jumlah: Number(p.jumlah),
      catatan: 'Pembayaran / cicilan',
      created_by: p.created_by
    }))
  ].sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.created_at.localeCompare(b.created_at));

  let running = 0;
  const ledgerRows = entries.map((e) => {
    if (e.kind === 'bon') running += e.jumlah;
    else running -= e.jumlah;
    return { ...e, saldoBerjalan: running };
  });

  return `
    <div class="card" style="margin-bottom:16px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;">
        <div>
          <button type="button" class="btn btn-sm" id="btn-kembali-bon" style="margin-bottom:12px;">${ICONS.back} Daftar Buku Bon</button>
          <h3 style="font-size:21px;font-weight:800;margin:0;display:flex;align-items:center;gap:8px;">
            ${esc(contact.nama)}
            ${isKeluarga ? `<span class="badge badge-keluarga">Keluarga</span>` : `<span class="badge">Umum</span>`}
          </h3>
          ${
            plafon !== null
              ? `<div style="font-size:13px;color:var(--text-sec);margin-top:6px;">
                  Plafon ${formatRupiah(plafon)} · Sisa ruang ${formatRupiah(plafon - totalSisa)}
                </div>
                <div class="plafon-meter">
                  <div class="plafon-meter-fill ${totalSisa > plafon ? 'over' : ''}" style="width:${pctPlafon}%;"></div>
                </div>`
              : isKeluarga
                ? `<div style="font-size:13px;color:var(--text-sec);margin-top:4px;">Kelompok keluarga: tanpa plafon & tanpa jatuh tempo</div>`
                : ''
          }
        </div>
        <div style="text-align:right;">
          <div class="stat-label">Sisa Bon</div>
          <div class="num" style="font-size:26px;font-weight:700;">${formatRupiah(totalSisa)}</div>
        </div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;">
        <button type="button" class="btn btn-primary" data-open-bon-baru="${contact.id}">${ICONS.plus} Bon baru</button>
        ${totalSisa > 0 ? `<button type="button" class="btn btn-masuk" data-open-bon-bayar="${contact.id}">Catat bayar</button>` : ''}
        ${
          totalSisa > 0 && state.bonTipe === 'piutang'
            ? `<button type="button" class="btn btn-wa" id="btn-tagih-wa" data-wa-nama="${esc(contact.nama)}" data-wa-sisa="${totalSisa}" data-wa-usaha="${esc(business.nama)}">Tagih via WA</button>`
            : ''
        }
      </div>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Tanggal</th>
            <th>Keterangan</th>
            <th>Bon / Bayar</th>
            <th>Sisa</th>
            <th>Dicatat</th>
          </tr>
        </thead>
        <tbody>
          ${
            ledgerRows.length === 0
              ? `<tr><td colspan="5" style="color:var(--text-muted);">Belum ada catatan bon untuk ${esc(contact.nama)}.</td></tr>`
              : ledgerRows
                  .map((row) => {
                    const pencatat = maps.profilesById[row.created_by]?.nama || 'Anggota';
                    const jtInfo =
                      !isKeluarga && row.jatuh_tempo
                        ? `Jatuh tempo: ${formatTanggalIndo(row.jatuh_tempo)}`
                        : '';
                    return `
                      <tr>
                        <td>${formatTanggalIndo(row.tanggal)}</td>
                        <td>
                          <strong>${row.kind === 'bon' ? 'Bon' : 'Bayar'}</strong>
                          ${row.catatan ? ` — ${esc(row.catatan)}` : ''}
                          ${jtInfo ? `<div style="font-size:12px;color:var(--text-muted);">${esc(jtInfo)}</div>` : ''}
                        </td>
                        <td class="num ${row.kind === 'bayar' ? 'masuk-txt' : 'keluar-txt'}">
                          ${row.kind === 'bayar' ? '− ' : ''}${formatRupiah(row.jumlah)}
                        </td>
                        <td class="num" style="font-weight:700;">${formatRupiah(row.saldoBerjalan)}</td>
                        <td>
                          <div style="font-size:13px;">${esc(pencatat)}</div>
                          ${
                            row.kind === 'bon'
                              ? `<button type="button" class="btn btn-sm" style="margin-top:4px;" data-hapus-bon="${row.id}">Hapus</button>`
                              : ''
                          }
                        </td>
                      </tr>
                    `;
                  })
                  .join('')
          }
        </tbody>
      </table>
    </div>
  `;
}

function renderTabLaporan(business, maps) {
  const txBulan = state.transactions.filter(
    (t) => !t.deleted_at && t.business_id === business.id && keTanggalJakarta(t.tanggal).startsWith(state.laporanBulan)
  );

  const perKategori = new Map();
  let totalMasuk = 0;
  let totalKeluar = 0;

  for (const t of txBulan) {
    const cat = maps.categoriesById[t.category_id];
    const key = t.category_id;
    if (!perKategori.has(key)) {
      perKategori.set(key, {
        nama: cat?.nama || 'Lain-lain',
        jenis: t.jenis,
        total: 0,
        jumlahTx: 0
      });
    }
    const item = perKategori.get(key);
    item.total += Number(t.jumlah) || 0;
    item.jumlahTx += 1;

    if (t.jenis === 'masuk') totalMasuk += Number(t.jumlah) || 0;
    else totalKeluar += Number(t.jumlah) || 0;
  }

  return `
    <div class="card" style="margin-bottom:16px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
      <div style="display:flex;align-items:center;gap:10px;">
        <label for="lap-bulan" style="font-weight:700;font-size:14px;">Bulan Laporan:</label>
        <input type="month" id="lap-bulan" class="input" style="width:auto;" value="${esc(state.laporanBulan)}" />
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" id="btn-ai-report" class="btn" ${state.aiReportLoading ? 'disabled' : ''}>
          ${ICONS.sparkle} ${state.aiReportLoading ? 'Menganalisa...' : 'Analisa Laporan AI'}
        </button>
        <button type="button" id="btn-unduh-excel-usaha" class="btn btn-primary">${ICONS.download} Rekap Excel (.xls)</button>
        <button type="button" id="btn-unduh-csv" class="btn">${ICONS.download} CSV</button>
      </div>
    </div>

    ${
      state.aiReportAudit
        ? `<div class="card ai-box" style="margin-bottom:16px;">
            <div class="ai-box-head">
              <span style="display:inline-flex;align-items:center;gap:6px;">${ICONS.sparkle} Hasil Analisa AI — ${esc(business.nama)}</span>
              <button type="button" id="btn-ai-report-wa" class="btn btn-sm btn-wa">Kirim ke WA</button>
            </div>
            <div class="ai-answer">${esc(state.aiReportAudit)}</div>
          </div>`
        : ''
    }

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Kategori</th>
            <th>Jenis</th>
            <th>Catatan</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          ${
            perKategori.size === 0
              ? `<tr><td colspan="4" style="color:var(--text-muted);">Tidak ada transaksi pada bulan ini.</td></tr>`
              : Array.from(perKategori.values())
                  .map(
                    (k) => `
                  <tr>
                    <td><strong>${esc(k.nama)}</strong></td>
                    <td><span class="badge">${k.jenis === 'masuk' ? 'Uang masuk' : 'Uang keluar'}</span></td>
                    <td class="num">${k.jumlahTx}</td>
                    <td class="num ${k.jenis === 'masuk' ? 'masuk-txt' : 'keluar-txt'}">
                      ${k.jenis === 'masuk' ? '+' : '−'}${formatRupiah(k.total)}
                    </td>
                  </tr>
                `
                  )
                  .join('')
          }
        </tbody>
        <tfoot>
          <tr>
            <th colspan="3">Selisih Bersih Bulan Ini</th>
            <th class="num ${totalMasuk - totalKeluar >= 0 ? 'masuk-txt' : 'keluar-txt'}" style="font-size:15px;">
              ${totalMasuk - totalKeluar >= 0 ? '+' : ''}${formatRupiah(totalMasuk - totalKeluar)}
            </th>
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

function renderRiwayat() {
  const maps = getLookupMaps();
  const logs = state.auditLogs.filter((l) => {
    if (state.riwayatUser !== 'semua' && l.user_id !== state.riwayatUser) return false;
    if (state.riwayatTabel !== 'semua' && l.tabel !== state.riwayatTabel) return false;
    return true;
  });

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h2 class="page-title">Riwayat Perubahan</h2>
          <div style="font-size:13px;color:var(--text-sec);">Jejak audit otomatis yang tidak dapat diubah atau dihapus</div>
        </div>
        <div class="header-actions">
          <select id="riw-user" class="select" style="width:auto;" aria-label="Filter anggota">
            <option value="semua">Semua anggota</option>
            ${state.profiles.map((p) => `<option value="${p.id}" ${state.riwayatUser === p.id ? 'selected' : ''}>${esc(p.nama)}</option>`).join('')}
          </select>
          <select id="riw-tabel" class="select" style="width:auto;" aria-label="Filter bagian">
            <option value="semua">Semua bagian</option>
            <option value="transactions" ${state.riwayatTabel === 'transactions' ? 'selected' : ''}>Transaksi</option>
            <option value="debts" ${state.riwayatTabel === 'debts' ? 'selected' : ''}>Bon</option>
            <option value="debt_payments" ${state.riwayatTabel === 'debt_payments' ? 'selected' : ''}>Pembayaran Bon</option>
            <option value="stock_movements" ${state.riwayatTabel === 'stock_movements' ? 'selected' : ''}>Stok</option>
          </select>
        </div>
      </div>

      <div class="tx-list">
        ${
          logs.length === 0
            ? `<div class="empty-state">
                ${ICONS.emptyLedger}
                <h4>Belum ada catatan riwayat</h4>
                <p>Setiap penambahan, perubahan, atau penghapusan data akan otomatis muncul di sini.</p>
              </div>`
            : logs
                .map((l) => {
                  const desc = ringkasAudit(l, maps);
                  return `
                    <details class="card" style="padding:14px 16px;">
                      <summary style="cursor:pointer;list-style:none;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
                          <div style="display:flex;align-items:center;gap:10px;">
                            <span class="avatar" style="background:${warnaAvatar(l.user_id || l.nama_user)};">${inisialNama(l.nama_user)}</span>
                            <div>
                              <strong>${esc(l.nama_user)}</strong> ${esc(desc)}
                              <div class="tx-meta">${waktuRelatif(l.waktu)} · <span class="badge">${esc(l.aksi.toUpperCase())}</span></div>
                            </div>
                          </div>
                          <span class="badge">Detail</span>
                        </div>
                      </summary>
                      <div class="grid-2" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:13px;">
                        <div>
                          <strong>Nilai lama:</strong>
                          <pre style="white-space:pre-wrap;background:var(--bg-page);padding:10px;border-radius:8px;overflow-x:auto;">${esc(l.nilai_lama ? JSON.stringify(l.nilai_lama, null, 2) : '-')}</pre>
                        </div>
                        <div>
                          <strong>Nilai baru:</strong>
                          <pre style="white-space:pre-wrap;background:var(--bg-page);padding:10px;border-radius:8px;overflow-x:auto;">${esc(l.nilai_baru ? JSON.stringify(l.nilai_baru, null, 2) : '-')}</pre>
                        </div>
                      </div>
                    </details>
                  `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

function renderPengaturan() {
  const maps = getLookupMaps();
  const notifPerm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  const notifStatusText =
    notifPerm === 'granted'
      ? 'Diizinkan ✅'
      : notifPerm === 'denied'
        ? 'Diblokir ❌ (aktifkan di pengaturan browser)'
        : notifPerm === 'default'
          ? 'Belum diminta ⏳'
          : 'Tidak didukung browser ini';

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h2 class="page-title">Pengaturan & Bantuan</h2>
          <div style="font-size:13px;color:var(--text-sec);">Pasang aplikasi, tes notifikasi, panduan pemula, dan kelola data usaha</div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:16px;">
        <div class="card">
          <div class="section-heading"><span>📲 Aplikasi & Uji Coba Notifikasi</span></div>
          <p style="font-size:13px;color:var(--text-sec);margin:0 0 12px;">
            Pasang web ini di layar utama HP biar bukanya langsung seperti aplikasi biasa (tanpa ribet ketik alamat).
          </p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;">
            ${
              isAppInstalled
                ? `<span class="badge badge-lunas">✅ Sudah terpasang sebagai Aplikasi</span>`
                : `<button type="button" class="btn btn-primary js-install-app">${ICONS.download} Download / Pasang Aplikasi</button>`
            }
          </div>

          <div style="padding-top:12px;border-top:1px solid var(--border);">
            <div style="font-size:13px;margin-bottom:8px;">
              <strong>Status Notifikasi Browser:</strong> ${notifStatusText}<br />
              <strong>Suara Notifikasi:</strong> ${state.notifSound ? 'Aktif 🔊' : 'Senyap 🔇'}
            </div>
            <button type="button" id="btn-test-notif" class="btn btn-sm">${ICONS.bell} Uji Coba Notifikasi Sekarang</button>
          </div>
        </div>

        <div class="card">
          <div class="section-heading"><span>👋 Panduan Singkat (Untuk Pemula)</span></div>
          <ol style="margin:0;padding-left:18px;font-size:13.5px;display:flex;flex-direction:column;gap:8px;color:var(--text-sec);">
            <li><strong style="color:var(--text-main);">Catat uang masuk/keluar:</strong> tekan tombol <strong>+ Catat</strong>. Bisa ketik biasa, ngomong (🎙️), atau foto nota belanja (📷).</li>
            <li><strong style="color:var(--text-main);">Pakai pintasan 1-tap:</strong> transaksi harian yang sering diulang bisa disimpan lewat tombol <strong>+ Pintasan</strong>.</li>
            <li><strong style="color:var(--text-main);">Cek & tagih bon:</strong> buka usaha (Ikan/Beras/Parkiran) → tab <strong>Bon</strong> → klik nama pelanggan → <strong>Tagih via WA</strong>.</li>
            <li><strong style="color:var(--text-main);">Ganti mode Gelap/Terang:</strong> ketuk ikon <strong>🌙 / ☀️</strong> di pojok atas atau menu samping.</li>
          </ol>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="section-heading">
            <span>Anggota Keluarga</span>
            ${state.profile?.role === 'admin' ? `<span class="badge badge-keluarga">Mode Admin</span>` : ''}
          </div>
          <form id="form-nama-saya" style="display:flex;gap:8px;margin-bottom:14px;">
            <input type="text" id="inp-nama-saya" class="input" value="${esc(state.profile?.nama || '')}" placeholder="Nama panggilan Anda" required />
            <button type="submit" class="btn btn-primary">Simpan</button>
          </form>
          <div class="tx-list">
            ${[...state.profiles]
              .sort((a, b) => Number(b.aktif) - Number(a.aktif) || a.nama.localeCompare(b.nama))
              .map((p) => {
                const isSelf = p.id === state.session.user.id;
                const isAdmin = state.profile?.role === 'admin';
                const canManage = isAdmin && !isSelf;
                return `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:10px 12px;background:var(--bg-page);border-radius:10px;${!p.aktif ? 'opacity:0.75;' : ''}">
                <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                  <span class="avatar" style="background:${warnaAvatar(p.id)};">${inisialNama(p.nama)}</span>
                  <div style="min-width:0;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <strong>${esc(p.nama)}</strong>
                      ${isSelf ? `<span style="font-size:12px;color:var(--text-sec);">(Anda)</span>` : ''}
                      ${p.role === 'admin' ? `<span class="badge badge-keluarga">Admin</span>` : ''}
                    </div>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span class="badge ${p.aktif ? 'badge-lunas' : 'badge-warn'}">${p.aktif ? 'Aktif' : 'Nonaktif'}</span>
                  ${
                    canManage
                      ? p.aktif
                        ? `<button type="button" class="btn btn-sm btn-danger" data-deactivate-member="${p.id}">Nonaktifkan</button>`
                        : `<button type="button" class="btn btn-sm" data-activate-member="${p.id}">Aktifkan</button>
                           <button type="button" class="btn btn-sm btn-danger" data-delete-member="${p.id}">Hapus Permanen</button>`
                      : ''
                  }
                </div>
              </div>
            `;
              })
              .join('')}
          </div>
          ${
            state.profile?.role === 'admin'
              ? `<div style="margin-top:10px;font-size:12px;color:var(--text-sec);">
                  Anggota yang dinonaktifkan langsung kehilangan akses masuk, namun riwayat transaksinya tetap aman. <strong>Hapus Permanen</strong> hanya tersedia jika anggota tersebut belum pernah mencatat transaksi apa pun.
                </div>`
              : ''
          }
        </div>

        <div class="card">
          <div class="section-heading"><span>Kontak (Pelanggan & Pemasok)</span></div>
          <form id="form-add-contact" style="margin-bottom:14px;">
            <div class="field">
              <label>Nama Kontak</label>
              <input type="text" name="nama" class="input" required placeholder="Contoh: Bu Sari / Pakde Budi" />
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
              <select name="tipe" class="select">
                <option value="pelanggan">Pelanggan</option>
                <option value="pemasok">Pemasok</option>
                <option value="keduanya">Keduanya</option>
              </select>
              <select name="kelompok" class="select">
                <option value="umum">Kelompok Umum</option>
                <option value="keluarga">Kelompok Keluarga</option>
              </select>
            </div>
            <div class="field">
              <label>Plafon bon umum (Rp, opsional — diabaikan jika Keluarga)</label>
              <input type="number" name="plafon" class="input" min="0" step="1000" placeholder="Kosongkan jika tanpa batas" />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;">Tambah Kontak</button>
          </form>
          <div style="max-height:220px;overflow-y:auto;">
            ${state.contacts
              .map(
                (c) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:8px;">
                <div>
                  <strong>${esc(c.nama)}</strong>
                  <div style="font-size:12px;color:var(--text-sec);">${esc(c.tipe)} · ${c.kelompok === 'keluarga' ? 'Keluarga (tanpa batas)' : `Umum${c.plafon ? ` · Plafon ${formatRupiah(c.plafon)}` : ''}`}</div>
                </div>
                <button type="button" class="btn btn-sm" data-toggle-kelompok="${c.id}">Ke ${c.kelompok === 'keluarga' ? 'Umum' : 'Keluarga'}</button>
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div class="card">
          <div class="section-heading"><span>Barang Stok (Ikan & Beras)</span></div>
          <form id="form-add-stock-item" style="margin-bottom:14px;">
            <div class="field">
              <label>Usaha</label>
              <select name="business_id" class="select">
                ${state.businesses
                  .filter((b) => b.kode === 'ikan' || b.kode === 'beras')
                  .map((b) => `<option value="${b.id}">${esc(b.nama)}</option>`)
                  .join('')}
              </select>
            </div>
            <div style="display:flex;gap:8px;margin-bottom:10px;">
              <input type="text" name="nama" class="input" required placeholder="Mis. Ikan lele / Beras 25kg" />
              <select name="satuan" class="select" style="width:120px;">
                <option value="kg">kg</option>
                <option value="karung">karung</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;">Tambah Barang</button>
          </form>
          ${state.stockItems
            .map(
              (i) => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:14px;">
                <strong>${esc(i.nama)}</strong> (${esc(i.satuan)}) — <span class="badge">${esc(maps.businessesById[i.business_id]?.nama || '')}</span>
              </div>`
            )
            .join('')}
        </div>

        <div class="card">
          <div class="section-heading"><span>Lokasi Parkir & Kategori</span></div>
          <form id="form-add-site" style="margin-bottom:14px;">
            <div style="display:flex;gap:8px;margin-bottom:10px;">
              <input type="text" name="nama" class="input" required placeholder="Nama lokasi parkir" />
              <select name="mode" class="select" style="width:auto;">
                <option value="harian">Harian</option>
                <option value="kendaraan">Per kendaraan</option>
                <option value="shift">Per shift</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;">Tambah Lokasi Parkir</button>
          </form>
          ${state.parkingSites
            .map(
              (s) => `<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:14px;">
                <strong>${esc(s.nama)}</strong> · Mode: <span class="badge">${esc(s.mode)}</span>
              </div>`
            )
            .join('')}

          <hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" />
          <div class="section-heading"><span>Tambah Kategori</span></div>
          <form id="form-add-category">
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
              <select name="business_id" class="select" style="width:auto;flex:1;">
                ${state.businesses.map((b) => `<option value="${b.id}">${esc(b.nama)}</option>`).join('')}
              </select>
              <select name="jenis" class="select" style="width:auto;flex:1;">
                <option value="masuk">Masuk</option>
                <option value="keluar">Keluar</option>
              </select>
            </div>
            <div style="display:flex;gap:8px;">
              <input type="text" name="nama" class="input" style="flex:1;" required placeholder="Nama kategori baru" />
              <button type="submit" class="btn btn-primary">Tambah</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// SHEETS (FAST ENTRY + CATAT WITH QUICK CHIPS, DETAIL, BON, STOK)
// ============================================================================

function renderSheet() {
  if (!state.sheet) return '';
  const maps = getLookupMaps();

  if (state.sheet.mode === 'tx') {
    const edit = state.sheet.editTx;
    const defaultUsahaKode =
      edit?.business_kode ||
      state.sheet.presetBusinessKode ||
      (['ikan', 'beras', 'parkiran'].includes(state.menu) ? state.menu : 'ikan');
    const defaultJenis = edit?.jenis || state.sheet.presetJenis || 'masuk';
    const defaultTanggal = edit ? keTanggalJakarta(edit.tanggal) : keTanggalJakarta();

    return `
      <div class="overlay" id="sheet-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="${edit ? 'Ubah Catatan' : 'Tambah Catatan'}">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
            <h3 style="margin:0;font-size:20px;font-weight:800;">${edit ? 'Ubah Catatan' : 'Catat Transaksi'}</h3>
            <button type="button" class="btn btn-sm" id="btn-close-sheet">Batal</button>
          </div>

          <div id="sheet-error" class="warning-box" style="display:none;"></div>

          ${
            !edit
              ? `<div class="ai-box">
                  <div class="ai-box-head">
                    <span style="display:inline-flex;align-items:center;gap:6px;">${ICONS.sparkle} Catat Cepat AI (Ketik / Suara / Nota)</span>
                  </div>
                  <div class="ai-input-row">
                    <input type="text" id="ai-tx-input" class="input" placeholder="Misal: jual lele 5 kg 125rb / beli pakan gocap" />
                    <button type="button" id="btn-ai-mic" class="btn btn-sm ai-mic-btn" title="Catat pakai suara">${ICONS.mic}</button>
                    <button type="button" id="btn-ai-parse" class="btn btn-sm btn-primary">Isi Form</button>
                    <button type="button" id="btn-ai-scan" class="btn btn-sm" title="Scan foto nota/struk">${ICONS.camera} Nota</button>
                  </div>
                  <input type="file" id="ai-scan-file" accept="image/*" capture="environment" style="display:none;" />
                  <div id="ai-tx-status" style="font-size:12px;color:var(--text-sec);margin-top:6px;display:none;"></div>
                  <div id="ai-bon-hint" class="warning-box" style="display:none;margin-top:8px;margin-bottom:0;cursor:pointer;"></div>
                </div>

                <div class="preset-strip">
                  <div class="preset-strip-title">
                    <span>⚡ Pintasan 1-Tap</span>
                  </div>
                  <div class="preset-chips">
                    ${getTxPresets()
                      .map(
                        (p, idx) =>
                          `<button type="button" class="preset-chip" data-preset-idx="${idx}">${esc(p.label)}</button>`
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }

          <form id="form-tx">
            <input type="hidden" name="jenis" id="tx-form-jenis" value="${esc(defaultJenis)}" />
            <input type="hidden" name="business_kode" id="tx-form-usaha" value="${esc(defaultUsahaKode)}" />
            <input type="hidden" name="category_id" id="tx-form-cat" value="${esc(edit?.category_id || '')}" />

            <div class="field">
              <label>1. Jenis Transaksi</label>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <button type="button" class="btn ${defaultJenis === 'masuk' ? 'btn-masuk' : ''}" data-pick-jenis="masuk">${ICONS.arrowDownLeft} Uang Masuk</button>
                <button type="button" class="btn ${defaultJenis === 'keluar' ? 'btn-keluar' : ''}" data-pick-jenis="keluar">${ICONS.arrowUpRight} Uang Keluar</button>
              </div>
            </div>

            <div class="field">
              <label for="tx-form-jumlah">2. Nominal Uang</label>
              <div class="input-nominal-wrap">
                <span class="input-nominal-prefix">Rp</span>
                <input id="tx-form-jumlah" name="jumlah" class="input input-nominal" inputmode="numeric" required
                  value="${edit ? Number(edit.jumlah).toLocaleString('id-ID') : ''}" placeholder="0" />
              </div>
              <div class="quick-chips">
                <button type="button" class="chip-nominal" data-add-nominal="50000">+50 rb</button>
                <button type="button" class="chip-nominal" data-add-nominal="100000">+100 rb</button>
                <button type="button" class="chip-nominal" data-add-nominal="250000">+250 rb</button>
                <button type="button" class="chip-nominal" data-add-nominal="500000">+500 rb</button>
                <button type="button" class="chip-nominal" data-add-nominal="1000000">+1 jt</button>
              </div>
            </div>

            <div class="field">
              <label>3. Unit Usaha</label>
              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
                ${['ikan', 'beras', 'parkiran']
                  .map((k) => {
                    const label = k === 'ikan' ? 'Ikan' : k === 'beras' ? 'Beras' : 'Parkiran';
                    return `<button type="button" class="pill-btn ${defaultUsahaKode === k ? 'selected' : ''}" data-pick-usaha="${k}">${label}</button>`;
                  })
                  .join('')}
              </div>
            </div>

            <div class="field">
              <label>4. Kategori</label>
              <div id="tx-cat-pills" class="pill-group"></div>
            </div>

            <div id="parkir-extra" style="display:none;margin-bottom:14px;" class="card"></div>

            <div class="field">
              <label for="tx-form-tanggal">5. Tanggal</label>
              <input type="date" id="tx-form-tanggal" name="tanggal" class="input" value="${esc(defaultTanggal)}" required />
            </div>

            <div class="field">
              <label for="tx-form-catatan">6. Catatan (opsional)</label>
              <input type="text" id="tx-form-catatan" name="catatan" class="input" value="${esc(edit?.catatan || '')}" placeholder="Keterangan tambahan..." />
            </div>

            <div class="field">
              <label for="tx-form-bukti">${ICONS.camera} Foto bukti (opsional)</label>
              <input type="file" id="tx-form-bukti" name="bukti" accept="image/*" capture="environment" class="input" />
            </div>

            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
              <button type="submit" id="btn-simpan-tx" class="btn btn-primary" style="flex:1;min-height:48px;">Simpan Catatan</button>
              ${!edit ? `<button type="button" id="btn-save-preset" class="btn" style="min-height:48px;" title="Simpan isian ini jadi pintasan 1-tap">+ Pintasan</button>` : ''}
            </div>
          </form>
        </div>
      </div>
    `;
  }

  if (state.sheet.mode === 'tx_detail') {
    const t = state.sheet.tx;
    const cat = maps.categoriesById[t.category_id]?.nama || '';
    const usaha = maps.businessesById[t.business_id]?.nama || '';
    const pencatat = maps.profilesById[t.created_by]?.nama || 'Anggota';
    const relatedLogs = state.auditLogs.filter((l) => l.tabel === 'transactions' && l.row_id === t.id);

    return `
      <div class="overlay" id="sheet-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Rincian Transaksi">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
            <h3 style="margin:0;font-size:20px;font-weight:800;">Rincian Catatan</h3>
            <button type="button" class="btn btn-sm" id="btn-close-sheet">Tutup</button>
          </div>

          <div class="card" style="margin-bottom:16px;">
            <div class="stat-label">${esc(usaha)} · ${esc(cat)}</div>
            <div class="num ${t.jenis === 'masuk' ? 'masuk-txt' : 'keluar-txt'}" style="font-size:28px;font-weight:700;margin:4px 0 12px 0;">
              ${t.jenis === 'masuk' ? '+' : '−'}${formatRupiah(t.jumlah)}
            </div>
            <p style="margin:6px 0;font-size:14px;"><strong>Tanggal:</strong> ${formatTanggalIndo(t.tanggal)}</p>
            <p style="margin:6px 0;font-size:14px;"><strong>Catatan:</strong> ${esc(t.catatan || '-')}</p>
            <p style="margin:6px 0;font-size:14px;"><strong>Dicatat oleh:</strong> ${esc(pencatat)}</p>
            <div id="bukti-preview-box" style="margin-top:10px;"></div>
          </div>

          ${
            !t.deleted_at
              ? `<div style="display:flex;gap:8px;margin-bottom:20px;">
                  <button type="button" class="btn btn-primary" style="flex:1;" data-edit-tx="${t.id}">${ICONS.edit} Ubah</button>
                  <button type="button" class="btn btn-danger" style="flex:1;" data-delete-tx="${t.id}">Hapus</button>
                </div>`
              : `<button type="button" class="btn btn-primary" style="width:100%;margin-bottom:20px;" data-restore-tx="${t.id}">Pulihkan Catatan</button>`
          }

          <div class="section-heading"><span>Riwayat Catatan Ini</span></div>
          ${
            relatedLogs.length === 0
              ? `<p style="color:var(--text-sec);font-size:14px;">Belum ada riwayat perubahan tambahan.</p>`
              : relatedLogs
                  .map(
                    (rl) => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;">
                      <strong>${esc(rl.nama_user)}</strong> (${esc(rl.aksi)}) · ${waktuRelatif(rl.waktu)}
                    </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  }

  if (state.sheet.mode === 'bon_baru') {
    const contact = maps.contactsById[state.sheet.contactId];
    const business = maps.businessesByKode[state.menu] || state.businesses[0];
    const isKeluarga = contact?.kelompok === 'keluarga';
    const stockItemsUsaha = state.stockItems.filter((i) => i.business_id === business.id && i.aktif);

    return `
      <div class="overlay" id="sheet-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Bon Baru">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
            <h3 style="margin:0;font-size:20px;font-weight:800;">Bon Baru — ${esc(contact?.nama || '')}</h3>
            <button type="button" class="btn btn-sm" id="btn-close-sheet">Batal</button>
          </div>
          <div id="bon-plafon-warn" class="warning-box" style="display:none;"></div>
          <div id="sheet-error" class="warning-box" style="display:none;"></div>

          <form id="form-bon-baru">
            <div class="field">
              <label for="bon-jumlah">Jumlah Bon (Rp)</label>
              <input type="number" id="bon-jumlah" name="jumlah_awal" class="input input-nominal" style="padding-left:14px;" min="1" required />
            </div>
            <div class="field">
              <label for="bon-tanggal">Tanggal</label>
              <input type="date" id="bon-tanggal" name="tanggal" class="input" value="${keTanggalJakarta()}" required />
            </div>
            ${
              !isKeluarga
                ? `<div class="field">
                    <label for="bon-jt">Jatuh tempo (opsional)</label>
                    <input type="date" id="bon-jt" name="jatuh_tempo" class="input" />
                  </div>`
                : ''
            }
            ${
              stockItemsUsaha.length > 0 && state.bonTipe === 'piutang'
                ? `<div class="card" style="margin-bottom:14px;background:var(--bg-page);">
                    <div style="font-weight:700;font-size:14px;margin-bottom:8px;">Potong stok otomatis (opsional)</div>
                    <div class="field">
                      <label>Pilih barang</label>
                      <select name="stock_item_id" class="select">
                        <option value="">-- Tidak memotong stok --</option>
                        ${stockItemsUsaha.map((si) => `<option value="${si.id}">${esc(si.nama)} (${esc(si.satuan)})</option>`).join('')}
                      </select>
                    </div>
                    <div class="field" style="margin-bottom:0;">
                      <label>Jumlah keluar (kg / karung)</label>
                      <input type="number" name="stock_qty" class="input" step="0.01" min="0" placeholder="0" />
                    </div>
                  </div>`
                : ''
            }
            <div class="field">
              <label for="bon-catatan">Catatan</label>
              <input type="text" id="bon-catatan" name="catatan" class="input" placeholder="Mis. 2 karung Beras 25kg" />
            </div>
            <button type="submit" id="btn-simpan-bon" class="btn btn-primary" style="width:100%;min-height:48px;">Simpan Bon</button>
          </form>
        </div>
      </div>
    `;
  }

  if (state.sheet.mode === 'bon_bayar') {
    const contact = maps.contactsById[state.sheet.contactId];
    const business = maps.businessesByKode[state.menu] || state.businesses[0];
    const openDebts = state.debts
      .filter(
        (d) =>
          !d.deleted_at &&
          d.contact_id === contact.id &&
          d.business_id === business.id &&
          d.tipe === state.bonTipe &&
          sisaBon(d, state.debtPayments) > 0
      )
      .sort((a, b) => a.tanggal.localeCompare(b.tanggal));

    const totalSisa = openDebts.reduce((acc, d) => acc + sisaBon(d, state.debtPayments), 0);

    return `
      <div class="overlay" id="sheet-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Catat Pembayaran Bon">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
            <h3 style="margin:0;font-size:20px;font-weight:800;">Catat Bayar — ${esc(contact?.nama || '')}</h3>
            <button type="button" class="btn btn-sm" id="btn-close-sheet">Batal</button>
          </div>
          <p style="margin-top:0;font-size:14px;">Total sisa bon saat ini: <strong class="num">${formatRupiah(totalSisa)}</strong></p>
          <div id="sheet-error" class="warning-box" style="display:none;"></div>

          <form id="form-bon-bayar">
            <div class="field">
              <label for="bayar-jumlah">Jumlah Bayar (Rp)</label>
              <div style="display:flex;gap:8px;">
                <input type="number" id="bayar-jumlah" name="jumlah" class="input input-nominal" style="padding-left:14px;" min="1" max="${totalSisa}" required />
                <button type="button" id="btn-lunasi-semua" class="btn">Lunasi semua</button>
              </div>
            </div>
            <div class="field">
              <label for="bayar-tanggal">Tanggal Bayar</label>
              <input type="date" id="bayar-tanggal" name="tanggal" class="input" value="${keTanggalJakarta()}" required />
            </div>
            <button type="submit" class="btn btn-masuk" style="width:100%;min-height:48px;">Simpan Pembayaran</button>
          </form>
        </div>
      </div>
    `;
  }

  if (state.sheet.mode === 'stok_move') {
    const item = maps.itemsById[state.sheet.itemId];
    const jenis = state.sheet.jenis;
    const judul = jenis === 'masuk' ? 'Stok Masuk' : jenis === 'keluar' ? 'Stok Keluar' : 'Koreksi Stok';
    return `
      <div class="overlay" id="sheet-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="${judul}">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
            <h3 style="margin:0;font-size:20px;font-weight:800;">${judul} — ${esc(item?.nama || '')}</h3>
            <button type="button" class="btn btn-sm" id="btn-close-sheet">Batal</button>
          </div>
          <div id="sheet-error" class="warning-box" style="display:none;"></div>
          <form id="form-stok-move">
            <div class="field">
              <label for="stok-qty">Jumlah (${esc(item?.satuan || '')}) ${jenis === 'penyesuaian' ? '(boleh negatif, mis. -1.5)' : ''}</label>
              <input type="number" id="stok-qty" name="qty" class="input input-nominal" style="padding-left:14px;" step="0.01" ${jenis === 'penyesuaian' ? '' : 'min="0.01"'} required />
            </div>
            <div class="field">
              <label for="stok-tgl">Tanggal</label>
              <input type="date" id="stok-tgl" name="tanggal" class="input" value="${keTanggalJakarta()}" required />
            </div>
            <div class="field">
              <label for="stok-cat">Catatan (opsional)</label>
              <input type="text" id="stok-cat" name="catatan" class="input" />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;min-height:48px;">Simpan</button>
          </form>
        </div>
      </div>
    `;
  }

  if (state.sheet.mode === 'targets') {
    const t = getTargets();
    return `
      <div class="overlay" id="sheet-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Atur Target Bulanan">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
            <h3 style="margin:0;font-size:20px;font-weight:800;">Target Laba Bulanan</h3>
            <button type="button" class="btn btn-sm" id="btn-close-sheet">Tutup</button>
          </div>
          <form id="form-targets">
            <div class="field">
              <label for="tgt-ikan">Usaha Ikan (Rp)</label>
              <input type="number" id="tgt-ikan" name="ikan" class="input" min="0" step="100000" value="${Number(t.ikan) || 0}" required />
            </div>
            <div class="field">
              <label for="tgt-beras">Usaha Beras (Rp)</label>
              <input type="number" id="tgt-beras" name="beras" class="input" min="0" step="100000" value="${Number(t.beras) || 0}" required />
            </div>
            <div class="field">
              <label for="tgt-parkiran">Usaha Parkiran (Rp)</label>
              <input type="number" id="tgt-parkiran" name="parkiran" class="input" min="0" step="100000" value="${Number(t.parkiran) || 0}" required />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;min-height:48px;">Simpan Target</button>
          </form>
        </div>
      </div>
    `;
  }

  if (state.sheet.mode === 'recovery') {
    return `
      <div class="overlay" id="sheet-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Buat Kata Sandi Baru">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
            <h3 style="margin:0;font-size:20px;font-weight:800;">Buat Kata Sandi Baru</h3>
            <button type="button" class="btn btn-sm" id="btn-close-sheet">Batal</button>
          </div>
          <div id="sheet-error" class="warning-box" style="display:none;"></div>
          <form id="form-recovery">
            <div class="field">
              <label for="rec-pass">Kata sandi baru (minimal 6 karakter)</label>
              <input type="password" id="rec-pass" name="password" class="input" minlength="6" required autocomplete="new-password" />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;min-height:48px;">Simpan Kata Sandi</button>
          </form>
        </div>
      </div>
    `;
  }

  return '';
}

// ============================================================================
// MAIN RENDER & EVENT BINDING
// ============================================================================

function render() {
  const app = document.getElementById('app');
  if (!app) return;

  if (!isSupabaseConfigured) {
    app.innerHTML = renderMissingEnv();
    return;
  }

  if (!state.session) {
    app.innerHTML = renderLogin();
    bindLoginEvents();
    return;
  }

  const navItems = [
    { id: 'ringkasan', label: 'Ringkasan', icon: ICONS.ringkasan, theme: BUSINESS_THEMES.ringkasan },
    { id: 'ikan', label: 'Ikan', icon: ICONS.ikan, theme: BUSINESS_THEMES.ikan },
    { id: 'beras', label: 'Beras', icon: ICONS.beras, theme: BUSINESS_THEMES.beras },
    { id: 'parkiran', label: 'Parkiran', icon: ICONS.parkiran, theme: BUSINESS_THEMES.parkiran },
    { id: 'riwayat', label: 'Riwayat', icon: ICONS.riwayat, theme: BUSINESS_THEMES.riwayat }
  ];

  const mobileDockLeft = [navItems[0], navItems[1]];
  const mobileDockRight = [navItems[2], navItems[3]];

  let contentHtml = '';
  if (state.loading) {
    contentHtml = `
      <div class="card">
        <div class="skeleton" style="width:35%;"></div>
        <div class="skeleton" style="width:65%;height:38px;"></div>
        <div class="skeleton" style="width:50%;"></div>
      </div>
    `;
  } else if (state.loadError) {
    contentHtml = `
      <div class="warning-box">
        ${esc(state.loadError)}
        <div style="margin-top:8px;"><button type="button" id="btn-retry-load" class="btn">Coba lagi</button></div>
      </div>
    `;
  } else if (!state.profile || !state.profile.aktif) {
    app.innerHTML = `
      <div class="login-wrap">
        <div class="login-card view-animate">
          <div class="brand-mark" style="width:44px;height:44px;border-radius:14px;margin-bottom:14px;">${ICONS.brand}</div>
          <h1 style="margin:0 0 8px 0;font-size:21px;font-weight:800;">Akun Tidak Aktif</h1>
          <p style="margin:0 0 16px 0;font-size:14px;color:var(--text-sec);line-height:1.5;">
            Akses akun Anda telah dinonaktifkan oleh Admin keluarga atau belum terdaftar sebagai anggota aktif. Hubungi Admin keluarga jika Anda memerlukan akses kembali.
          </p>
          <button type="button" id="btn-logout-inactive" class="btn btn-primary" style="width:100%;">Keluar</button>
        </div>
      </div>
    `;
    document.getElementById('btn-logout-inactive')?.addEventListener('click', async () => {
      await supabase.auth.signOut();
    });
    return;
  } else if (state.menu === 'ringkasan') {
    contentHtml = renderRingkasan();
  } else if (['ikan', 'beras', 'parkiran'].includes(state.menu)) {
    contentHtml = renderUsahaPage(state.menu);
  } else if (state.menu === 'riwayat') {
    contentHtml = renderRiwayat();
  } else if (state.menu === 'pengaturan') {
    contentHtml = renderPengaturan();
  }

  const userNama = state.profile?.nama || state.session.user.email || 'Anggota';
  const userId = state.session.user.id;

  app.innerHTML = `
    <div class="app-shell">
      <!-- Mobile Glass Topbar -->
      <header class="topbar">
        <div class="topbar-brand" data-nav-menu="ringkasan" style="cursor:pointer;">
          <div class="brand-mark">${ICONS.brand}</div>
          <div>
            <h1 class="topbar-title">Keuangan Keluarga</h1>
            <div class="topbar-sub">${esc(userNama)}</div>
          </div>
        </div>
        <div class="topbar-actions">
          <button type="button" class="icon-chip-btn js-toggle-theme" aria-label="Ganti mode gelap atau terang" title="Ganti Tema (${state.theme === 'dark' ? 'Terang' : 'Gelap'})">
            ${state.theme === 'dark' ? ICONS.sun : ICONS.moon}
          </button>
          <button type="button" id="btn-notif-bell" class="icon-chip-btn" aria-label="Notifikasi Masuk" title="Notifikasi Masuk" style="position:relative;">
            ${ICONS.bell}
            ${state.unreadNotifCount > 0 ? `<span class="live-notif-badge" style="position:absolute;top:-4px;right:-4px;">${state.unreadNotifCount}</span>` : ''}
          </button>
          <button type="button" class="icon-chip-btn ${state.menu === 'riwayat' ? 'active' : ''}" data-nav-menu="riwayat" aria-label="Riwayat">
            ${ICONS.riwayat}
          </button>
          <button type="button" class="icon-chip-btn ${state.menu === 'pengaturan' ? 'active' : ''}" data-nav-menu="pengaturan" aria-label="Pengaturan">
            ${ICONS.pengaturan}
          </button>
          <button type="button" id="btn-logout-mobile" class="icon-chip-btn" aria-label="Keluar">
            ${ICONS.logout}
          </button>
        </div>
      </header>

      <!-- Desktop Sidebar -->
      <aside class="sidebar" aria-label="Menu Utama">
        <div>
          <div class="sidebar-brand">
            <div class="brand-mark">${ICONS.brand}</div>
            <div>
              <h1>Keuangan Keluarga</h1>
              <p>Ikan · Beras · Parkiran</p>
            </div>
          </div>

          <div class="sidebar-section-label">Menu Utama</div>
          <nav class="sidebar-nav">
            ${navItems
              .map(
                (item) => `
              <button type="button" class="side-btn ${state.menu === item.id ? 'active' : ''}"
                style="--accent:${item.theme.color};--accent-soft:${item.theme.soft};" data-nav-menu="${item.id}">
                <span class="side-btn-left">${item.icon} <span>${item.label}</span></span>
                <span class="side-dot"></span>
              </button>
            `
              )
              .join('')}
          </nav>

          <div class="sidebar-section-label" style="margin-top:12px;">Sistem</div>
          <nav class="sidebar-nav">
            <button type="button" class="side-btn js-toggle-theme">
              <span class="side-btn-left">${state.theme === 'dark' ? ICONS.sun : ICONS.moon} <span>${state.theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span></span>
            </button>
            <button type="button" id="btn-notif-sidebar" class="side-btn">
              <span class="side-btn-left">${ICONS.bell} <span>Notifikasi (${state.notifSound ? 'Aktif' : 'Senyap'})</span></span>
              ${state.unreadNotifCount > 0 ? `<span class="live-notif-badge">${state.unreadNotifCount}</span>` : ''}
            </button>
            <button type="button" class="side-btn ${state.menu === 'pengaturan' ? 'active' : ''}"
              data-nav-menu="pengaturan">
              <span class="side-btn-left">${ICONS.pengaturan} <span>Pengaturan</span></span>
            </button>
          </nav>
        </div>

        <div class="sidebar-footer">
          <div class="user-pill-card">
            <span class="avatar" style="background:${warnaAvatar(userId)};">${inisialNama(userNama)}</span>
            <div style="overflow:hidden;">
              <div style="font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(userNama)}</div>
              <div style="font-size:12px;color:${state.profile?.role === 'admin' ? 'var(--ikan)' : 'var(--text-sec)'};font-weight:${state.profile?.role === 'admin' ? '700' : '400'};">${state.profile?.role === 'admin' ? 'Admin keluarga' : 'Anggota keluarga'}</div>
            </div>
          </div>
          <button type="button" id="btn-logout" class="btn btn-sm" style="width:100%;">${ICONS.logout} Keluar</button>
        </div>
      </aside>

      <main class="main-wrap">
        ${contentHtml}
        <p class="disclaimer">Web ini alat pencatatan, bukan pengganti akuntan atau konsultan pajak.</p>
      </main>

      <!-- Mobile Floating Bottom Dock with Elevated Center + Catat -->
      <nav class="bottom-dock" aria-label="Navigasi Bawah">
        ${mobileDockLeft
          .map(
            (item) => `
          <button type="button" class="dock-btn ${state.menu === item.id ? 'active' : ''}"
            style="--accent:${item.theme.color};--accent-soft:${item.theme.soft};" data-nav-menu="${item.id}">
            <span class="dock-icon-wrap">${item.icon}</span>
            <span>${item.label}</span>
          </button>
        `
          )
          .join('')}

        <button type="button" class="dock-fab" data-action="open-catat" aria-label="Catat transaksi baru">
          ${ICONS.plus}
        </button>

        ${mobileDockRight
          .map(
            (item) => `
          <button type="button" class="dock-btn ${state.menu === item.id ? 'active' : ''}"
            style="--accent:${item.theme.color};--accent-soft:${item.theme.soft};" data-nav-menu="${item.id}">
            <span class="dock-icon-wrap">${item.icon}</span>
            <span>${item.label}</span>
          </button>
        `
          )
          .join('')}
      </nav>
    </div>

    ${renderSheet()}

    ${
      state.liveNotifs.length > 0
        ? `<div class="live-notif-stack" aria-live="polite">
            ${state.liveNotifs
              .map(
                (n) => `
              <div class="live-notif-card">
                <span style="margin-top:2px;color:#34D399;">${ICONS.bell}</span>
                <div style="flex:1;min-width:0;">
                  <div style="font-weight:700;font-size:13px;">${esc(n.judul)}</div>
                  <div style="font-size:12px;color:#D4D4D8;margin-top:2px;">${esc(n.isi)}</div>
                </div>
                <button type="button" data-dismiss-notif="${n.id}" style="background:none;border:none;color:#A1A1AA;cursor:pointer;font-size:16px;line-height:1;">×</button>
              </div>
            `
              )
              .join('')}
          </div>`
        : ''
    }

    ${
      state.toast
        ? `<div class="toast" role="status">
            <span>${esc(state.toast.pesan)}</span>
            ${state.toast.undoCallback ? `<button type="button" id="btn-toast-undo" class="btn btn-sm">Batalkan</button>` : ''}
          </div>`
        : ''
    }
  `;

  bindAppEvents();
  animateHeroBalance();
  if (state.menu === 'ringkasan' && !state.loading && !state.loadError) {
    renderCharts();
  }
}

async function renderCharts() {
  activeCharts.forEach((c) => c.destroy());
  activeCharts = [];

  const canvasHarian = document.getElementById('chart-harian');
  const canvasUsaha = document.getElementById('chart-usaha');
  if (!canvasHarian && !canvasUsaha) return;

  const { default: Chart } = await import('chart.js/auto');

  const isDark = state.theme === 'dark';
  const tickColor = isDark ? '#A1A1AA' : '#44403C';
  const gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.08)';
  const inColor = isDark ? '#4ADE80' : '#15803D';
  const outColor = isDark ? '#F87171' : '#B91C1C';

  const { dari, sampai } = getRentangAktif();

  if (canvasHarian) {
    const dataHarian = agregasiPerHari(state.transactions, {
      usaha: state.filterUsahaRingkasan,
      dari,
      sampai
    });
    activeCharts.push(
      new Chart(canvasHarian, {
        type: 'bar',
        data: {
          labels: dataHarian.map((d) => d.tanggal.slice(5)),
          datasets: [
            { label: 'Masuk', data: dataHarian.map((d) => d.masuk), backgroundColor: inColor, borderRadius: 6 },
            { label: 'Keluar', data: dataHarian.map((d) => d.keluar), backgroundColor: outColor, borderRadius: 6 }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom', labels: { color: tickColor } } },
          scales: {
            x: { ticks: { color: tickColor }, grid: { display: false } },
            y: { ticks: { color: tickColor }, grid: { color: gridColor } }
          }
        }
      })
    );
  }

  if (canvasUsaha) {
    const dataUsaha = bandingkanUsaha(state.transactions, { dari, sampai });
    activeCharts.push(
      new Chart(canvasUsaha, {
        type: 'bar',
        data: {
          labels: ['Ikan', 'Beras', 'Parkiran'],
          datasets: [
            { label: 'Masuk', data: dataUsaha.map((u) => u.masuk), backgroundColor: inColor, borderRadius: 6 },
            { label: 'Keluar', data: dataUsaha.map((u) => u.keluar), backgroundColor: outColor, borderRadius: 6 }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom', labels: { color: tickColor } } },
          scales: {
            x: { ticks: { color: tickColor }, grid: { display: false } },
            y: { ticks: { color: tickColor }, grid: { color: gridColor } }
          }
        }
      })
    );
  }
}

function bindLoginEvents() {
  const form = document.getElementById('login-form');
  const toggleBtn = document.getElementById('toggle-pass');
  const passInput = document.getElementById('login-pass');

  document.querySelectorAll('.js-toggle-theme').forEach((btn) => {
    btn.addEventListener('click', toggleTheme);
  });

  document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.authMode = btn.dataset.authMode;
      render();
    });
  });

  toggleBtn?.addEventListener('click', () => {
    const isPass = passInput.type === 'password';
    passInput.type = isPass ? 'text' : 'password';
    toggleBtn.textContent = isPass ? 'Sembunyikan' : 'Tampilkan';
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = passInput?.value || '';
    const errBox = document.getElementById('login-error');
    const infoBox = document.getElementById('login-info');
    const submitBtn = document.getElementById('login-submit');

    errBox.style.display = 'none';
    infoBox.style.display = 'none';
    submitBtn.disabled = true;

    try {
      if (state.authMode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin
        });
        if (error) {
          errBox.textContent = error.message;
          errBox.style.display = 'block';
        } else {
          infoBox.textContent = 'Link reset kata sandi telah dikirim ke email Anda. Silakan cek kotak masuk / spam.';
          infoBox.style.display = 'block';
        }
        return;
      }

      if (state.authMode === 'register') {
        const nama = document.getElementById('login-nama')?.value.trim() || '';
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { nama } }
        });
        if (error) {
          errBox.textContent = error.message;
          errBox.style.display = 'block';
        } else if (!data?.session) {
          infoBox.textContent = 'Pendaftaran berhasil. Silakan cek email untuk konfirmasi lalu masuk.';
          infoBox.style.display = 'block';
        }
        return;
      }

      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        errBox.textContent = error.message || 'Email atau kata sandi belum cocok.';
        errBox.style.display = 'block';
      }
    } catch (err) {
      errBox.textContent = err?.message || 'Gagal menghubungi server login. Cek koneksi atau pengaturan Supabase.';
      errBox.style.display = 'block';
    } finally {
      submitBtn.disabled = false;
    }
  });
}

function bindAppEvents() {
  document.getElementById('btn-retry-load')?.addEventListener('click', loadAllData);

  const handleLogout = async () => {
    await supabase.auth.signOut();
  };
  document.getElementById('btn-logout')?.addEventListener('click', handleLogout);
  document.getElementById('btn-logout-mobile')?.addEventListener('click', handleLogout);

  document.getElementById('btn-toast-undo')?.addEventListener('click', async () => {
    if (state.toast?.undoCallback) {
      await state.toast.undoCallback();
      state.toast = null;
      render();
    }
  });

  document.querySelectorAll('[data-nav-menu]').forEach((el) => {
    el.addEventListener('click', () => {
      state.menu = el.dataset.navMenu;
      state.selectedContactId = null;
      state.subtab = 'transaksi';
      window.scrollTo({ top: 0, behavior: 'smooth' });
      render();
    });
  });

  document.querySelectorAll('[data-subtab]').forEach((el) => {
    el.addEventListener('click', () => {
      state.subtab = el.dataset.subtab;
      state.selectedContactId = null;
      render();
    });
  });

  document.getElementById('sel-periode')?.addEventListener('change', (e) => {
    state.periodeJenis = e.target.value;
    render();
  });
  document.getElementById('inp-dari')?.addEventListener('change', (e) => {
    state.customDari = e.target.value;
    render();
  });
  document.getElementById('inp-sampai')?.addEventListener('change', (e) => {
    state.customSampai = e.target.value;
    render();
  });
  document.getElementById('sel-usaha-ringkasan')?.addEventListener('change', (e) => {
    state.filterUsahaRingkasan = e.target.value;
    render();
  });

  document.getElementById('tx-cari')?.addEventListener('input', (e) => {
    state.filterCari = e.target.value;
    render();
  });
  document.getElementById('tx-jenis')?.addEventListener('change', (e) => {
    state.filterJenis = e.target.value;
    render();
  });
  document.getElementById('tx-kategori')?.addEventListener('change', (e) => {
    state.filterKategori = e.target.value;
    render();
  });
  document.getElementById('tx-pencatat')?.addEventListener('change', (e) => {
    state.filterPencatat = e.target.value;
    render();
  });
  document.getElementById('toggle-deleted-tx')?.addEventListener('click', () => {
    state.showDeletedTx = !state.showDeletedTx;
    render();
  });

  document.querySelectorAll('[data-action="open-catat"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sheet = { mode: 'tx', editTx: null };
      render();
    });
  });

  document.querySelectorAll('[data-catat-parkir]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sheet = {
        mode: 'tx',
        editTx: null,
        presetBusinessKode: 'parkiran',
        presetJenis: 'masuk',
        presetSiteId: btn.dataset.catatParkir
      };
      render();
    });
  });

  document.querySelectorAll('[data-tx-detail]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-restore-tx]')) return;
      const tx = state.transactions.find((t) => t.id === row.dataset.txDetail);
      if (tx) {
        state.sheet = { mode: 'tx_detail', tx };
        render();
        loadBuktiPreview(tx);
      }
    });
  });

  document.querySelectorAll('[data-restore-tx]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.restoreTx;
      const { error } = await supabase.from('transactions').update({ deleted_at: null }).eq('id', id);
      if (!error) {
        state.sheet = null;
        await loadAllData();
        showToast('Catatan dipulihkan.');
      }
    });
  });

  document.querySelectorAll('[data-bon-tipe]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.bonTipe = btn.dataset.bonTipe;
      state.selectedContactId = null;
      render();
    });
  });

  document.querySelectorAll('[data-open-buku-bon]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedContactId = el.dataset.openBukuBon;
      render();
    });
  });

  document.getElementById('btn-kembali-bon')?.addEventListener('click', () => {
    state.selectedContactId = null;
    render();
  });

  document.querySelectorAll('[data-open-bon-baru]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sheet = { mode: 'bon_baru', contactId: btn.dataset.openBonBaru };
      render();
    });
  });

  document.querySelectorAll('[data-open-bon-bayar]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sheet = { mode: 'bon_bayar', contactId: btn.dataset.openBonBayar };
      render();
    });
  });

  document.querySelectorAll('[data-hapus-bon]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Hapus catatan bon ini? Stok tertaut (jika ada) juga akan dibatalkan.')) return;
      const { error } = await supabase
        .from('debts')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', btn.dataset.hapusBon);
      if (!error) {
        await loadAllData();
        showToast('Bon dihapus.');
      }
    });
  });

  document.querySelectorAll('[data-stok-move]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sheet = { mode: 'stok_move', itemId: btn.dataset.stokMove, jenis: btn.dataset.stokJenis };
      render();
    });
  });

  document.getElementById('lap-bulan')?.addEventListener('change', (e) => {
    state.laporanBulan = e.target.value;
    render();
  });

  document.getElementById('btn-unduh-csv')?.addEventListener('click', () => {
    const maps = getLookupMaps();
    const business = maps.businessesByKode[state.menu];
    const rows = state.transactions.filter(
      (t) => !t.deleted_at && t.business_id === business.id && keTanggalJakarta(t.tanggal).startsWith(state.laporanBulan)
    );
    const csv = buatCsvTransaksi(rows, maps);
    unduhCsv(`laporan-${business.kode}-${state.laporanBulan}.csv`, csv);
  });

  document.getElementById('btn-unduh-excel-usaha')?.addEventListener('click', async () => {
    const maps = getLookupMaps();
    const business = maps.businessesByKode[state.menu];
    const rows = state.transactions.filter(
      (t) => !t.deleted_at && t.business_id === business.id && keTanggalJakarta(t.tanggal).startsWith(state.laporanBulan)
    );
    const { buatRekapExcelLengkap, unduhExcel } = await import('./lib/excel.js');
    const xml = buatRekapExcelLengkap({
      transactions: rows,
      businesses: [business],
      maps,
      periodeLabel: `${business.nama} - ${state.laporanBulan}`
    });
    unduhExcel(`rekap-${business.kode}-${state.laporanBulan}.xls`, xml);
    showToast(`Rekap Excel ${business.nama} berhasil diunduh.`);
  });

  document.getElementById('btn-atur-target')?.addEventListener('click', () => {
    state.sheet = { mode: 'targets' };
    render();
  });

  document.getElementById('btn-ai-insight')?.addEventListener('click', async () => {
    state.aiInsightLoading = true;
    render();
    try {
      const res = await callAi('insight', { context: buildAiContext() });
      state.aiInsights = res.insights || [];
    } catch (err) {
      showToast(err.message);
    } finally {
      state.aiInsightLoading = false;
      render();
    }
  });

  document.getElementById('form-ai-ask')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = document.getElementById('inp-ai-ask')?.value.trim();
    if (!q) return;
    state.aiAskLoading = true;
    render();
    try {
      const res = await callAi('ask', { question: q, context: buildAiContext() });
      state.aiAnswer = res.answer || 'Tidak ada jawaban.';
    } catch (err) {
      showToast(err.message);
    } finally {
      state.aiAskLoading = false;
      render();
    }
  });

  document.getElementById('btn-ai-report')?.addEventListener('click', async () => {
    const maps = getLookupMaps();
    const business = maps.businessesByKode[state.menu];
    if (!business) return;
    const rows = state.transactions.filter(
      (t) => !t.deleted_at && t.business_id === business.id && keTanggalJakarta(t.tanggal).startsWith(state.laporanBulan)
    );
    const ring = hitungRingkasan(rows, { usaha: business.kode });
    const byCat = {};
    for (const t of rows) {
      const c = maps.categoriesById[t.category_id]?.nama || 'Lain-lain';
      byCat[`${t.jenis}:${c}`] = (byCat[`${t.jenis}:${c}`] || 0) + (Number(t.jumlah) || 0);
    }
    state.aiReportLoading = true;
    render();
    try {
      const res = await callAi('report_audit', {
        context: { usaha: business.nama, bulan: state.laporanBulan, ringkasan: ring, perKategori: byCat }
      });
      state.aiReportAudit = res.report || '';
    } catch (err) {
      showToast(err.message);
    } finally {
      state.aiReportLoading = false;
      render();
    }
  });

  document.getElementById('btn-ai-report-wa')?.addEventListener('click', () => {
    if (!state.aiReportAudit) return;
    window.open(`https://wa.me/?text=${encodeURIComponent(state.aiReportAudit)}`, '_blank', 'noopener');
  });

  document.getElementById('btn-kirim-wa-ringkasan')?.addEventListener('click', () => {
    const { dari, sampai } = getRentangAktif();
    const ring = hitungRingkasan(state.transactions, {
      usaha: state.filterUsahaRingkasan,
      dari,
      sampai
    });
    const perUsaha = bandingkanUsaha(state.transactions, { dari, sampai });
    const lines = [
      `*Rekap Keuangan Keluarga*`,
      `Periode: ${formatTanggalIndo(dari)} s.d. ${formatTanggalIndo(sampai)}`,
      ``,
      `Saldo Kas: *${formatRupiah(ring.saldo)}*`,
      `Masuk: +${formatRupiah(ring.masuk)}`,
      `Keluar: -${formatRupiah(ring.keluar)}`,
      `Selisih: ${ring.laba >= 0 ? '+' : ''}${formatRupiah(ring.laba)}`,
      ``,
      `*Per Usaha:*`,
      ...perUsaha.map((u) => {
        const nama = u.kode === 'ikan' ? 'Ikan' : u.kode === 'beras' ? 'Beras' : 'Parkiran';
        return `- ${nama}: ${u.laba >= 0 ? '+' : ''}${formatRupiah(u.laba)}`;
      })
    ];
    window.open(`https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`, '_blank', 'noopener');
  });

  document.getElementById('btn-tagih-wa')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const nama = btn.dataset.waNama || 'Bapak/Ibu';
    const sisa = Number(btn.dataset.waSisa) || 0;
    const usaha = btn.dataset.waUsaha || 'Usaha';
    const pesan = `Halo ${nama}, sekadar mengingatkan catatan bon ${usaha} sebesar *${formatRupiah(sisa)}*. Terima kasih banyak.`;
    window.open(`https://wa.me/?text=${encodeURIComponent(pesan)}`, '_blank', 'noopener');
  });

  document.getElementById('btn-ekspor-excel-ringkasan')?.addEventListener('click', async () => {
    const maps = getLookupMaps();
    const { dari, sampai } = getRentangAktif();
    const rows = state.transactions.filter((t) => {
      if (t.deleted_at) return false;
      const tgl = keTanggalJakarta(t.tanggal);
      if (tgl < dari || tgl > sampai) return false;
      if (state.filterUsahaRingkasan !== 'semua' && t.business_kode !== state.filterUsahaRingkasan) return false;
      return true;
    });
    const targetBusinesses =
      state.filterUsahaRingkasan === 'semua'
        ? state.businesses.filter((b) => ['ikan', 'beras', 'parkiran'].includes(b.kode))
        : state.businesses.filter((b) => b.kode === state.filterUsahaRingkasan);

    const { buatRekapExcelLengkap, unduhExcel } = await import('./lib/excel.js');
    const xml = buatRekapExcelLengkap({
      transactions: rows,
      businesses: targetBusinesses,
      maps,
      periodeLabel: `${dari} s.d. ${sampai}`
    });
    unduhExcel(`rekap-keuangan-${dari}_sd_${sampai}.xls`, xml);
    showToast('Rekap Excel berhasil diunduh (3 sheet: Usaha, Kategori, Rincian).');
  });

  const handleToggleNotif = async () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch (_e) {}
    }
    state.unreadNotifCount = 0;
    state.notifSound = !state.notifSound;
    localStorage.setItem('keuangan_notif_sound', state.notifSound ? 'on' : 'off');
    if (state.notifSound) bunyiNotifMasuk();
    showToast(state.notifSound ? 'Notifikasi suara diaktifkan.' : 'Notifikasi suara dimatikan (senyap).');
  };

  document.querySelectorAll('.js-toggle-theme').forEach((btn) => {
    btn.addEventListener('click', toggleTheme);
  });

  document.getElementById('btn-notif-bell')?.addEventListener('click', handleToggleNotif);
  document.getElementById('btn-notif-sidebar')?.addEventListener('click', handleToggleNotif);

  document.querySelectorAll('[data-dismiss-notif]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.liveNotifs = state.liveNotifs.filter((n) => n.id !== btn.dataset.dismissNotif);
      render();
    });
  });

  document.getElementById('riw-user')?.addEventListener('change', (e) => {
    state.riwayatUser = e.target.value;
    render();
  });
  document.getElementById('riw-tabel')?.addEventListener('change', (e) => {
    state.riwayatTabel = e.target.value;
    render();
  });

  bindPengaturanEvents();
  bindSheetEvents();
}

async function loadBuktiPreview(tx) {
  const box = document.getElementById('bukti-preview-box');
  if (!box || !tx.bukti_path) return;
  const { data } = await supabase.storage.from('bukti').createSignedUrl(tx.bukti_path, 300);
  if (data?.signedUrl) {
    box.innerHTML = `<img src="${data.signedUrl}" alt="Foto bukti transaksi" style="max-width:100%;border-radius:12px;border:1px solid var(--border);" />`;
  }
}

function bindPengaturanEvents() {
  document.querySelectorAll('.js-install-app').forEach((btn) => {
    btn.addEventListener('click', triggerInstallApp);
  });

  document.getElementById('btn-dismiss-install')?.addEventListener('click', () => {
    installBannerDismissed = true;
    localStorage.setItem('keuangan_install_dismissed', '1');
    render();
  });

  document.getElementById('btn-test-notif')?.addEventListener('click', testNotification);

  document.getElementById('form-nama-saya')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nama = document.getElementById('inp-nama-saya').value.trim();
    if (!nama) return;
    const { error } = await supabase.from('profiles').update({ nama }).eq('id', state.session.user.id);
    if (!error) {
      await loadAllData();
      showToast('Nama panggilan diperbarui.');
    }
  });

  document.querySelectorAll('[data-deactivate-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = state.profiles.find((p) => p.id === btn.dataset.deactivateMember);
      if (!target) return;
      if (!confirm(`Nonaktifkan akses "${target.nama}"? Akun ini tidak akan bisa masuk atau mencatat transaksi lagi.`)) return;
      const { error } = await supabase.from('profiles').update({ aktif: false }).eq('id', target.id);
      if (error) {
        alert(error.message);
        return;
      }
      await loadAllData();
      showToast(`Akses ${target.nama} dinonaktifkan.`);
    });
  });

  document.querySelectorAll('[data-activate-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = state.profiles.find((p) => p.id === btn.dataset.activateMember);
      if (!target) return;
      const { error } = await supabase.from('profiles').update({ aktif: true }).eq('id', target.id);
      if (error) {
        alert(error.message);
        return;
      }
      await loadAllData();
      showToast(`Akses ${target.nama} diaktifkan kembali.`);
    });
  });

  document.querySelectorAll('[data-delete-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = state.profiles.find((p) => p.id === btn.dataset.deleteMember);
      if (!target) return;
      if (!confirm(`Hapus permanen akun "${target.nama}"? Tindakan ini tidak bisa dibatalkan.`)) return;
      const { error } = await supabase.rpc('admin_delete_member', { target_user_id: target.id });
      if (error) {
        alert(error.message);
        return;
      }
      await loadAllData();
      showToast(`Akun ${target.nama} dihapus permanen.`);
    });
  });

  document.getElementById('form-add-contact')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const kelompok = fd.get('kelompok');
    const plafonRaw = fd.get('plafon');
    const plafon = kelompok === 'keluarga' || !plafonRaw ? null : Number(plafonRaw);

    const { error } = await supabase.from('contacts').insert({
      nama: String(fd.get('nama')).trim(),
      tipe: fd.get('tipe'),
      kelompok,
      plafon
    });
    if (!error) {
      await loadAllData();
      showToast('Kontak ditambahkan.');
    }
  });

  document.querySelectorAll('[data-toggle-kelompok]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const c = state.contacts.find((x) => x.id === btn.dataset.toggleKelompok);
      if (!c) return;
      const nextKelompok = c.kelompok === 'keluarga' ? 'umum' : 'keluarga';
      const { error } = await supabase.from('contacts').update({ kelompok: nextKelompok }).eq('id', c.id);
      if (!error) {
        await loadAllData();
        showToast(`Kelompok ${c.nama} diubah ke ${nextKelompok}.`);
      }
    });
  });

  document.getElementById('form-add-stock-item')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const { error } = await supabase.from('stock_items').insert({
      business_id: fd.get('business_id'),
      nama: String(fd.get('nama')).trim(),
      satuan: fd.get('satuan'),
      aktif: true
    });
    if (!error) {
      await loadAllData();
      showToast('Barang stok ditambahkan.');
    }
  });

  document.getElementById('form-add-site')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const { error } = await supabase.from('parking_sites').insert({
      nama: String(fd.get('nama')).trim(),
      mode: fd.get('mode'),
      aktif: true
    });
    if (!error) {
      await loadAllData();
      showToast('Lokasi parkir ditambahkan.');
    }
  });

  document.getElementById('form-add-category')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const { error } = await supabase.from('categories').insert({
      business_id: fd.get('business_id'),
      jenis: fd.get('jenis'),
      nama: String(fd.get('nama')).trim(),
      sistem: false,
      aktif: true
    });
    if (!error) {
      await loadAllData();
      showToast('Kategori ditambahkan.');
    }
  });
}

function bindSheetEvents() {
  if (!state.sheet) return;
  const maps = getLookupMaps();

  document.getElementById('btn-close-sheet')?.addEventListener('click', () => {
    state.sheet = null;
    render();
  });

  document.getElementById('sheet-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'sheet-overlay') {
      state.sheet = null;
      render();
    }
  });

  document.querySelectorAll('[data-edit-tx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tx = state.transactions.find((t) => t.id === btn.dataset.editTx);
      if (tx) {
        state.sheet = { mode: 'tx', editTx: tx };
        render();
      }
    });
  });

  document.querySelectorAll('[data-delete-tx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tx = state.transactions.find((t) => t.id === btn.dataset.deleteTx);
      if (!tx) return;
      if (!confirm(`Hapus catatan ${formatRupiah(tx.jumlah)}? Catatan masih bisa dipulihkan.`)) return;
      const { error } = await supabase
        .from('transactions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', tx.id);
      if (!error) {
        state.sheet = null;
        await loadAllData();
        showToast('Catatan dihapus.', async () => {
          await supabase.from('transactions').update({ deleted_at: null }).eq('id', tx.id);
          await loadAllData();
        });
      }
    });
  });

  if (state.sheet.mode === 'tx') {
    const jenisInput = document.getElementById('tx-form-jenis');
    const usahaInput = document.getElementById('tx-form-usaha');
    const catInput = document.getElementById('tx-form-cat');
    const jumlahInput = document.getElementById('tx-form-jumlah');
    const catPillsBox = document.getElementById('tx-cat-pills');
    const parkirBox = document.getElementById('parkir-extra');
    const catatanInput = document.getElementById('tx-form-catatan');

    const aiStatus = document.getElementById('ai-tx-status');
    const aiBonHint = document.getElementById('ai-bon-hint');
    const aiInput = document.getElementById('ai-tx-input');

    async function applyAiResult(aiPayload) {
      if (aiStatus) {
        aiStatus.style.display = 'block';
        aiStatus.textContent = '✨ AI sedang membaca...';
      }
      if (aiBonHint) aiBonHint.style.display = 'none';
      try {
        const catNames = [...new Set(state.categories.filter((c) => c.aktif && !c.sistem).map((c) => c.nama))];
        const contactNames = state.contacts.map((c) => c.nama);
        const res = await callAi('parse_tx', {
          ...aiPayload,
          today: keTanggalJakarta(),
          categories: catNames,
          contacts: contactNames
        });
        const d = res.data || {};
        if (d.jenis === 'masuk' || d.jenis === 'keluar') {
          jenisInput.value = d.jenis;
          document.querySelectorAll('[data-pick-jenis]').forEach((b) => {
            b.className = `btn ${b.dataset.pickJenis === jenisInput.value ? (jenisInput.value === 'masuk' ? 'btn-masuk' : 'btn-keluar') : ''}`;
          });
        }
        if (['ikan', 'beras', 'parkiran'].includes(d.usaha)) {
          usahaInput.value = d.usaha;
          document.querySelectorAll('[data-pick-usaha]').forEach((b) => {
            b.classList.toggle('selected', b.dataset.pickUsaha === usahaInput.value);
          });
        }
        if (d.jumlah && Number(d.jumlah) > 0) {
          jumlahInput.value = Math.round(Number(d.jumlah)).toLocaleString('id-ID');
        }
        const tglInput = document.getElementById('tx-form-tanggal');
        if (tglInput && /^\d{4}-\d{2}-\d{2}$/.test(d.tanggal || '')) {
          tglInput.value = d.tanggal;
        }
        if (catatanInput && d.catatan) {
          catatanInput.value = d.catatan;
        }
        const bus = maps.businessesByKode[usahaInput.value];
        if (d.kategori_nama && bus) {
          const matchCat = state.categories.find(
            (c) =>
              c.business_id === bus.id &&
              c.jenis === jenisInput.value &&
              c.aktif &&
              c.nama.toLowerCase().includes(String(d.kategori_nama).toLowerCase())
          );
          if (matchCat) catInput.value = matchCat.id;
        }
        refreshCategoryPills();

        if (d.target === 'bon' && aiBonHint) {
          const contact = state.contacts.find((c) =>
            c.nama.toLowerCase().includes(String(d.contact_nama || '').toLowerCase())
          );
          aiBonHint.style.display = 'block';
          aiBonHint.innerHTML = contact
            ? `💡 Terdeteksi <strong>Bon untuk ${esc(contact.nama)}</strong> (${formatRupiah(d.jumlah || 0)}). <u>Klik di sini untuk catat ke Buku Bon</u>.`
            : `💡 Terdeteksi catatan <strong>Bon / Utang</strong>. Jika ini bon pelanggan, catat lewat menu Usaha → Bon.`;
          if (contact) {
            aiBonHint.onclick = () => {
              state.menu = usahaInput.value;
              state.subtab = 'bon';
              state.selectedContactId = contact.id;
              state.sheet = { mode: 'bon_baru', contactId: contact.id };
              render();
            };
          }
        }
        if (aiStatus) aiStatus.textContent = '✅ Form terisi otomatis! Cek lagi lalu klik Simpan.';
      } catch (err) {
        if (aiStatus) aiStatus.textContent = `⚠️ ${err.message}`;
      }
    }

    document.getElementById('btn-ai-parse')?.addEventListener('click', () => {
      const txt = aiInput?.value.trim();
      if (!txt) {
        showToast('Ketik transaksi dulu, misal: jual lele 5 kg 125rb');
        return;
      }
      applyAiResult({ text: txt });
    });

    aiInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('btn-ai-parse')?.click();
      }
    });

    document.getElementById('btn-ai-mic')?.addEventListener('click', () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        showToast('Browser ini belum mendukung input suara. Coba Chrome di HP/PC.');
        return;
      }
      const micBtn = document.getElementById('btn-ai-mic');
      const rec = new SR();
      rec.lang = 'id-ID';
      rec.interimResults = false;
      micBtn?.classList.add('listening');
      if (aiStatus) {
        aiStatus.style.display = 'block';
        aiStatus.textContent = '🎙️ Mendengarkan... silakan bicara (misal: jual lele 5 kilo 125 ribu)';
      }
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (aiInput && transcript) {
          aiInput.value = transcript;
          applyAiResult({ text: transcript });
        }
      };
      rec.onerror = () => {
        if (aiStatus) aiStatus.textContent = '⚠️ Suara tidak terdengar atau izin mikrofon ditolak.';
      };
      rec.onend = () => micBtn?.classList.remove('listening');
      rec.start();
    });

    document.getElementById('btn-ai-scan')?.addEventListener('click', () => {
      document.getElementById('ai-scan-file')?.click();
    });

    document.getElementById('ai-scan-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const buktiInput = document.getElementById('tx-form-bukti');
        if (buktiInput && typeof DataTransfer !== 'undefined') {
          const dt = new DataTransfer();
          dt.items.add(file);
          buktiInput.files = dt.files;
        }
      } catch (_e) {}
      try {
        const { base64, mimeType } = await imageFileToBase64(file);
        await applyAiResult({ imageBase64: base64, mimeType });
      } catch (err) {
        if (aiStatus) {
          aiStatus.style.display = 'block';
          aiStatus.textContent = `⚠️ ${err.message}`;
        }
      }
    });

    document.querySelectorAll('[data-preset-idx]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const list = getTxPresets();
        const p = list[Number(chip.dataset.presetIdx)];
        if (!p) return;
        jenisInput.value = p.jenis || 'masuk';
        usahaInput.value = p.usaha || 'ikan';
        if (p.jumlah) jumlahInput.value = Number(p.jumlah).toLocaleString('id-ID');
        if (catatanInput && p.catatan) catatanInput.value = p.catatan;
        document.querySelectorAll('[data-pick-jenis]').forEach((b) => {
          b.className = `btn ${b.dataset.pickJenis === jenisInput.value ? (jenisInput.value === 'masuk' ? 'btn-masuk' : 'btn-keluar') : ''}`;
        });
        document.querySelectorAll('[data-pick-usaha]').forEach((b) => {
          b.classList.toggle('selected', b.dataset.pickUsaha === usahaInput.value);
        });
        refreshCategoryPills();
      });
    });

    document.getElementById('btn-save-preset')?.addEventListener('click', () => {
      const jumlahNum = Number(String(jumlahInput.value || '').replace(/\D/g, '')) || 0;
      const catText = String(catatanInput?.value || '').trim();
      if (!catText && !jumlahNum) {
        showToast('Isi nominal atau catatan dulu sebelum disimpan jadi pintasan.');
        return;
      }
      const list = getTxPresets();
      const icon = usahaInput.value === 'ikan' ? '🐟' : usahaInput.value === 'beras' ? '🌾' : '🅿️';
      const label = `${icon} ${catText || formatRupiah(jumlahNum)}`;
      const next = [
        {
          id: `c-${Date.now()}`,
          label: label.slice(0, 26),
          usaha: usahaInput.value,
          jenis: jenisInput.value,
          jumlah: jumlahNum,
          catatan: catText
        },
        ...list
      ].slice(0, 8);
      localStorage.setItem('keuangan_tx_presets', JSON.stringify(next));
      showToast('Pintasan 1-tap disimpan!');
      render();
    });

    function refreshCategoryPills() {
      const bus = maps.businessesByKode[usahaInput.value];
      const jenis = jenisInput.value;
      const cats = state.categories.filter(
        (c) => c.business_id === bus?.id && c.jenis === jenis && c.aktif && !c.sistem
      );
      if (!cats.some((c) => c.id === catInput.value)) {
        catInput.value = cats[0]?.id || '';
      }
      catPillsBox.innerHTML = cats
        .map(
          (c) => `
          <button type="button" class="pill-btn ${catInput.value === c.id ? 'selected' : ''}" data-pick-cat="${c.id}">
            ${esc(c.nama)}
          </button>
        `
        )
        .join('');

      catPillsBox.querySelectorAll('[data-pick-cat]').forEach((b) => {
        b.addEventListener('click', () => {
          catInput.value = b.dataset.pickCat;
          refreshCategoryPills();
        });
      });

      if (usahaInput.value === 'parkiran' && jenis === 'masuk' && state.parkingSites.filter((s) => s.aktif).length > 0) {
        const activeSites = state.parkingSites.filter((s) => s.aktif);
        const existingPd = state.sheet.editTx ? maps.parkingByTxId[state.sheet.editTx.id] : null;
        const selectedSiteId =
          document.getElementById('parkir-site')?.value ||
          existingPd?.site_id ||
          state.sheet.presetSiteId ||
          activeSites[0].id;
        const site = activeSites.find((s) => s.id === selectedSiteId) || activeSites[0];

        parkirBox.style.display = 'block';
        parkirBox.innerHTML = `
          <div class="field">
            <label for="parkir-site">Lokasi Parkir</label>
            <select id="parkir-site" name="site_id" class="select">
              ${activeSites.map((s) => `<option value="${s.id}" ${s.id === site.id ? 'selected' : ''}>${esc(s.nama)} (${esc(s.mode)})</option>`).join('')}
            </select>
          </div>
          ${
            site.mode === 'kendaraan'
              ? `<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
                  <div class="field" style="margin:0;">
                    <label>Jenis</label>
                    <select name="jenis_kendaraan" class="select">
                      <option value="motor" ${existingPd?.jenis_kendaraan === 'motor' ? 'selected' : ''}>Motor</option>
                      <option value="mobil" ${existingPd?.jenis_kendaraan === 'mobil' ? 'selected' : ''}>Mobil</option>
                      <option value="lainnya" ${existingPd?.jenis_kendaraan === 'lainnya' ? 'selected' : ''}>Lainnya</option>
                    </select>
                  </div>
                  <div class="field" style="margin:0;">
                    <label>Jumlah</label>
                    <input type="number" id="pk-qty" name="jumlah_kendaraan" class="input" min="1" value="${existingPd?.jumlah_kendaraan || ''}" />
                  </div>
                  <div class="field" style="margin:0;">
                    <label>Tarif (Rp)</label>
                    <input type="number" id="pk-tarif" name="tarif" class="input" min="1" value="${existingPd?.tarif || ''}" />
                  </div>
                </div>`
              : site.mode === 'shift'
                ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                    <div class="field" style="margin:0;">
                      <label>Shift</label>
                      <input type="text" name="shift" class="input" value="${esc(existingPd?.shift || '')}" placeholder="Pagi / Sore" />
                    </div>
                    <div class="field" style="margin:0;">
                      <label>Petugas</label>
                      <input type="text" name="petugas" class="input" value="${esc(existingPd?.petugas || '')}" placeholder="Nama petugas" />
                    </div>
                  </div>`
                : `<div style="font-size:13px;color:var(--text-sec);">Mode harian: isi total setoran pada kolom Nominal di atas.</div>`
          }
        `;

        document.getElementById('parkir-site')?.addEventListener('change', refreshCategoryPills);
        const pkQty = document.getElementById('pk-qty');
        const pkTarif = document.getElementById('pk-tarif');
        const recalcParkir = () => {
          const total = (Number(pkQty?.value) || 0) * (Number(pkTarif?.value) || 0);
          if (total > 0) {
            jumlahInput.value = total.toLocaleString('id-ID');
          }
        };
        pkQty?.addEventListener('input', recalcParkir);
        pkTarif?.addEventListener('input', recalcParkir);
      } else {
        parkirBox.style.display = 'none';
        parkirBox.innerHTML = '';
      }
    }

    refreshCategoryPills();

    jumlahInput?.addEventListener('input', () => {
      const digits = jumlahInput.value.replace(/\D/g, '');
      jumlahInput.value = digits ? Number(digits).toLocaleString('id-ID') : '';
    });

    // Quick Nominal Chips (+50rb, +100rb, etc.)
    document.querySelectorAll('[data-add-nominal]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const current = Number(jumlahInput.value.replace(/\D/g, '')) || 0;
        const add = Number(chip.dataset.addNominal) || 0;
        jumlahInput.value = (current + add).toLocaleString('id-ID');
      });
    });

    document.querySelectorAll('[data-pick-jenis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        jenisInput.value = btn.dataset.pickJenis;
        document.querySelectorAll('[data-pick-jenis]').forEach((b) => {
          b.className = 'btn';
        });
        btn.className = jenisInput.value === 'masuk' ? 'btn btn-masuk' : 'btn btn-keluar';
        refreshCategoryPills();
      });
    });

    document.querySelectorAll('[data-pick-usaha]').forEach((btn) => {
      btn.addEventListener('click', () => {
        usahaInput.value = btn.dataset.pickUsaha;
        document.querySelectorAll('[data-pick-usaha]').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        refreshCategoryPills();
      });
    });

    document.getElementById('form-tx')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('sheet-error');
      const saveBtn = document.getElementById('btn-simpan-tx');
      errBox.style.display = 'none';

      const jumlah = Number(jumlahInput.value.replace(/\D/g, ''));
      if (!jumlah || jumlah <= 0) {
        errBox.textContent = 'Isi jumlah uang lebih dari Rp 0.';
        errBox.style.display = 'block';
        return;
      }

      const bus = maps.businessesByKode[usahaInput.value];
      const categoryId = catInput.value;
      if (!bus || !categoryId) {
        errBox.textContent = 'Pilih usaha dan kategori terlebih dahulu.';
        errBox.style.display = 'block';
        return;
      }

      saveBtn.disabled = true;
      const fd = new FormData(e.target);

      let buktiPath = state.sheet.editTx?.bukti_path || null;
      const file = fd.get('bukti');
      if (file && file.size > 0) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
        const path = `${state.session.user.id}/${Date.now()}.${ext}`;
        const upRes = await supabase.storage.from('bukti').upload(path, file, { upsert: true });
        if (upRes.error) {
          saveBtn.disabled = false;
          errBox.textContent = `Gagal mengunggah foto: ${upRes.error.message}`;
          errBox.style.display = 'block';
          return;
        }
        buktiPath = path;
      }

      const payload = {
        tanggal: fd.get('tanggal'),
        jenis: jenisInput.value,
        business_id: bus.id,
        category_id: categoryId,
        jumlah,
        catatan: String(fd.get('catatan') || '').trim() || null,
        bukti_path: buktiPath
      };

      let savedId = state.sheet.editTx?.id || null;
      let dbErr = null;

      if (savedId) {
        const res = await supabase.from('transactions').update(payload).eq('id', savedId);
        dbErr = res.error;
      } else {
        const res = await supabase.from('transactions').insert(payload).select('id').single();
        dbErr = res.error;
        savedId = res.data?.id;
      }

      if (dbErr) {
        saveBtn.disabled = false;
        errBox.textContent = dbErr.message;
        errBox.style.display = 'block';
        return;
      }

      const siteId = fd.get('site_id');
      if (usahaInput.value === 'parkiran' && jenisInput.value === 'masuk' && siteId && savedId) {
        await supabase.from('parking_details').upsert({
          transaction_id: savedId,
          site_id: siteId,
          jenis_kendaraan: fd.get('jenis_kendaraan') || null,
          jumlah_kendaraan: fd.get('jumlah_kendaraan') ? Number(fd.get('jumlah_kendaraan')) : null,
          tarif: fd.get('tarif') ? Number(fd.get('tarif')) : null,
          shift: fd.get('shift') || null,
          petugas: fd.get('petugas') || null
        });
      }

      const wasNew = !state.sheet.editTx;
      state.sheet = null;
      await loadAllData();
      showToast(
        'Tersimpan',
        wasNew && savedId
          ? async () => {
              await supabase.from('transactions').update({ deleted_at: new Date().toISOString() }).eq('id', savedId);
              await loadAllData();
            }
          : null
      );
    });
  }

  if (state.sheet.mode === 'bon_baru') {
    const contact = maps.contactsById[state.sheet.contactId];
    const business = maps.businessesByKode[state.menu];
    const jumlahInp = document.getElementById('bon-jumlah');
    const warnBox = document.getElementById('bon-plafon-warn');

    jumlahInp?.addEventListener('input', () => {
      const totalSisa = totalSisaPelanggan(state.debts, state.debtPayments, contact.id, state.bonTipe);
      const baru = Number(jumlahInp.value) || 0;
      if (state.bonTipe === 'piutang' && melewatiPlafon(contact, totalSisa, baru)) {
        warnBox.textContent = `Peringatan lembut: Bon ini melewati plafon ${formatRupiah(contact.plafon)}. Tetap simpan jika disetujui.`;
        warnBox.style.display = 'block';
      } else {
        warnBox.style.display = 'none';
      }
    });

    document.getElementById('form-bon-baru')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('sheet-error');
      errBox.style.display = 'none';
      const fd = new FormData(e.target);
      const jumlahAwal = Number(fd.get('jumlah_awal'));
      const tanggal = fd.get('tanggal');
      const catatan = String(fd.get('catatan') || '').trim() || null;
      const jatuhTempo = contact.kelompok === 'keluarga' ? null : fd.get('jatuh_tempo') || null;

      let stockMovementId = null;
      const stockItemId = fd.get('stock_item_id');
      const stockQty = Number(fd.get('stock_qty') || 0);

      if (stockItemId && stockQty > 0) {
        const smRes = await supabase
          .from('stock_movements')
          .insert({
            item_id: stockItemId,
            tanggal,
            jenis: 'keluar',
            qty: stockQty,
            catatan: `Bon ${contact.nama}${catatan ? `: ${catatan}` : ''}`
          })
          .select('id')
          .single();

        if (smRes.error) {
          errBox.textContent = smRes.error.message;
          errBox.style.display = 'block';
          return;
        }
        stockMovementId = smRes.data.id;
      }

      const { error } = await supabase.from('debts').insert({
        tipe: state.bonTipe,
        contact_id: contact.id,
        business_id: business.id,
        tanggal,
        jatuh_tempo: jatuhTempo,
        stock_movement_id: stockMovementId,
        jumlah_awal: jumlahAwal,
        catatan
      });

      if (error) {
        errBox.textContent = error.message;
        errBox.style.display = 'block';
        return;
      }

      state.sheet = null;
      await loadAllData();
      showToast('Bon baru dicatat.');
    });
  }

  if (state.sheet.mode === 'bon_bayar') {
    const contact = maps.contactsById[state.sheet.contactId];
    const business = maps.businessesByKode[state.menu];
    const openDebts = state.debts
      .filter(
        (d) =>
          !d.deleted_at &&
          d.contact_id === contact.id &&
          d.business_id === business.id &&
          d.tipe === state.bonTipe &&
          sisaBon(d, state.debtPayments) > 0
      )
      .sort((a, b) => a.tanggal.localeCompare(b.tanggal));

    const totalSisa = openDebts.reduce((acc, d) => acc + sisaBon(d, state.debtPayments), 0);
    const bayarInp = document.getElementById('bayar-jumlah');

    document.getElementById('btn-lunasi-semua')?.addEventListener('click', () => {
      bayarInp.value = String(totalSisa);
    });

    document.getElementById('form-bon-bayar')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('sheet-error');
      errBox.style.display = 'none';
      const fd = new FormData(e.target);
      let sisaBayar = Number(fd.get('jumlah'));
      const tanggal = fd.get('tanggal');

      if (!sisaBayar || sisaBayar <= 0 || sisaBayar > totalSisa) {
        errBox.textContent = `Jumlah bayar harus antara Rp 1 dan ${formatRupiah(totalSisa)}.`;
        errBox.style.display = 'block';
        return;
      }

      for (const d of openDebts) {
        if (sisaBayar <= 0) break;
        const sisaPerBon = sisaBon(d, state.debtPayments);
        const porsi = Math.min(sisaBayar, sisaPerBon);
        const check = validasiPembayaranBon(d, state.debtPayments, porsi);
        if (!check.valid) {
          errBox.textContent = check.alasan;
          errBox.style.display = 'block';
          return;
        }
        const { error } = await supabase.from('debt_payments').insert({
          debt_id: d.id,
          tanggal,
          jumlah: porsi
        });
        if (error) {
          errBox.textContent = error.message;
          errBox.style.display = 'block';
          return;
        }
        sisaBayar -= porsi;
      }

      state.sheet = null;
      await loadAllData();
      showToast('Pembayaran bon dicatat & kas diperbarui.');
    });
  }

  if (state.sheet.mode === 'stok_move') {
    document.getElementById('form-stok-move')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('sheet-error');
      errBox.style.display = 'none';
      const fd = new FormData(e.target);
      const qty = Number(fd.get('qty'));
      if (!qty || qty === 0) {
        errBox.textContent = 'Jumlah stok tidak boleh 0.';
        errBox.style.display = 'block';
        return;
      }

      const { error } = await supabase.from('stock_movements').insert({
        item_id: state.sheet.itemId,
        tanggal: fd.get('tanggal'),
        jenis: state.sheet.jenis,
        qty,
        catatan: String(fd.get('catatan') || '').trim() || null
      });

      if (error) {
        errBox.textContent = error.message;
        errBox.style.display = 'block';
        return;
      }

      state.sheet = null;
      await loadAllData();
      showToast('Pergerakan stok tersimpan.');
    });
  }

  if (state.sheet.mode === 'targets') {
    document.getElementById('form-targets')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const next = {
        ikan: Math.max(0, Number(fd.get('ikan')) || 0),
        beras: Math.max(0, Number(fd.get('beras')) || 0),
        parkiran: Math.max(0, Number(fd.get('parkiran')) || 0)
      };
      localStorage.setItem('keuangan_targets', JSON.stringify(next));
      state.sheet = null;
      render();
      showToast('Target bulanan diperbarui.');
    });
  }

  if (state.sheet.mode === 'recovery') {
    document.getElementById('form-recovery')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('sheet-error');
      errBox.style.display = 'none';
      const fd = new FormData(e.target);
      const password = String(fd.get('password') || '');
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        errBox.textContent = error.message;
        errBox.style.display = 'block';
        return;
      }
      state.sheet = null;
      render();
      showToast('Kata sandi baru berhasil disimpan!');
    });
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

initAuth();
