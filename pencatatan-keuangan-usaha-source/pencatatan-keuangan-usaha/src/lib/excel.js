import { formatRupiah, keTanggalJakarta } from './finance.js';

function xmlEsc(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildWorksheetXml(name, rows) {
  const safeName = xmlEsc(name.slice(0, 31));
  const rowsXml = rows
    .map((row) => {
      const cellsXml = row
        .map((cell) => {
          if (cell === null || cell === undefined) {
            return '<Cell><Data ss:Type="String"></Data></Cell>';
          }
          if (typeof cell === 'object' && cell !== null) {
            const styleAttr = cell.style ? ` ss:StyleID="${cell.style}"` : '';
            const type = cell.type || (typeof cell.value === 'number' ? 'Number' : 'String');
            return `<Cell${styleAttr}><Data ss:Type="${type}">${xmlEsc(cell.value)}</Data></Cell>`;
          }
          if (typeof cell === 'number' && Number.isFinite(cell)) {
            return `<Cell><Data ss:Type="Number">${cell}</Data></Cell>`;
          }
          return `<Cell><Data ss:Type="String">${xmlEsc(cell)}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cellsXml}</Row>`;
    })
    .join('\n');

  return `<Worksheet ss:Name="${safeName}"><Table>${rowsXml}</Table></Worksheet>`;
}

export function buatWorkbookExcel(sheets) {
  const worksheetsXml = sheets.map((s) => buildWorksheetXml(s.name, s.rows)).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="11"/>
    </Style>
    <Style ss:ID="Title">
      <Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/>
    </Style>
    <Style ss:ID="Header">
      <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#18181B" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="Total">
      <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>
      <Interior ss:Color="#F4F4F5" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="Currency">
      <NumberFormat ss:Format="#,##0"/>
    </Style>
    <Style ss:ID="CurrencyBold">
      <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>
      <Interior ss:Color="#F4F4F5" ss:Pattern="Solid"/>
      <NumberFormat ss:Format="#,##0"/>
    </Style>
  </Styles>
  ${worksheetsXml}
</Workbook>`;
}

export function unduhExcel(filename, xmlContent) {
  const blob = new Blob(['\uFEFF' + xmlContent], {
    type: 'application/vnd.ms-excel;charset=utf-8;'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buatRekapExcelLengkap({ transactions, businesses, maps, periodeLabel }) {
  const activeTx = transactions.filter((t) => !t.deleted_at);

  // Sheet 1: Ringkasan Per Usaha
  const ringkasanRows = [
    [{ value: `REKAP LAPORAN KEUANGAN USAHA (${periodeLabel})`, style: 'Title' }],
    [],
    [
      { value: 'Usaha', style: 'Header' },
      { value: 'Jumlah Transaksi', style: 'Header' },
      { value: 'Total Masuk (Rp)', style: 'Header' },
      { value: 'Total Keluar (Rp)', style: 'Header' },
      { value: 'Selisih / Laba Bersih (Rp)', style: 'Header' }
    ]
  ];

  let grandCount = 0;
  let grandMasuk = 0;
  let grandKeluar = 0;

  for (const b of businesses) {
    const list = activeTx.filter((t) => t.business_id === b.id);
    const masuk = list.filter((t) => t.jenis === 'masuk').reduce((s, t) => s + Number(t.jumlah || 0), 0);
    const keluar = list.filter((t) => t.jenis === 'keluar').reduce((s, t) => s + Number(t.jumlah || 0), 0);
    grandCount += list.length;
    grandMasuk += masuk;
    grandKeluar += keluar;

    ringkasanRows.push([
      b.nama,
      list.length,
      { value: masuk, style: 'Currency' },
      { value: keluar, style: 'Currency' },
      { value: masuk - keluar, style: 'Currency' }
    ]);
  }

  ringkasanRows.push([
    { value: 'TOTAL GABUNGAN', style: 'Total' },
    { value: grandCount, style: 'Total' },
    { value: grandMasuk, style: 'CurrencyBold' },
    { value: grandKeluar, style: 'CurrencyBold' },
    { value: grandMasuk - grandKeluar, style: 'CurrencyBold' }
  ]);

  // Sheet 2: Rekap Per Kategori
  const katMap = new Map();
  for (const t of activeTx) {
    const bName = maps.businessesById[t.business_id]?.nama || 'Umum';
    const cName = maps.categoriesById[t.category_id]?.nama || 'Lain-lain';
    const key = `${bName}__${t.jenis}__${cName}`;
    if (!katMap.has(key)) {
      katMap.set(key, { usaha: bName, jenis: t.jenis === 'masuk' ? 'Uang Masuk' : 'Uang Keluar', kategori: cName, count: 0, total: 0 });
    }
    const item = katMap.get(key);
    item.count += 1;
    item.total += Number(t.jumlah || 0);
  }

  const kategoriRows = [
    [{ value: `REKAP PER KATEGORI (${periodeLabel})`, style: 'Title' }],
    [],
    [
      { value: 'Usaha', style: 'Header' },
      { value: 'Jenis', style: 'Header' },
      { value: 'Kategori', style: 'Header' },
      { value: 'Jumlah Transaksi', style: 'Header' },
      { value: 'Total Nominal (Rp)', style: 'Header' }
    ],
    ...Array.from(katMap.values())
      .sort((a, b) => a.usaha.localeCompare(b.usaha) || a.jenis.localeCompare(b.jenis))
      .map((k) => [k.usaha, k.jenis, k.kategori, k.count, { value: k.total, style: 'Currency' }])
  ];

  // Sheet 3: Rincian Semua Transaksi
  const detailRows = [
    [{ value: `RINCIAN TRANSAKSI (${periodeLabel})`, style: 'Title' }],
    [],
    [
      { value: 'No', style: 'Header' },
      { value: 'Tanggal', style: 'Header' },
      { value: 'Usaha', style: 'Header' },
      { value: 'Jenis', style: 'Header' },
      { value: 'Kategori', style: 'Header' },
      { value: 'Nominal (Rp)', style: 'Header' },
      { value: 'Kontak / Pelanggan', style: 'Header' },
      { value: 'Catatan', style: 'Header' },
      { value: 'Dicatat Oleh', style: 'Header' }
    ],
    ...activeTx
      .slice()
      .sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)))
      .map((t, idx) => [
        idx + 1,
        keTanggalJakarta(t.tanggal),
        maps.businessesById[t.business_id]?.nama || '',
        t.jenis === 'masuk' ? 'Masuk' : 'Keluar',
        maps.categoriesById[t.category_id]?.nama || '',
        { value: Number(t.jumlah || 0), style: 'Currency' },
        t.contact_id ? maps.contactsById[t.contact_id]?.nama || '' : '',
        t.catatan || '',
        maps.profilesById[t.created_by]?.nama || 'Anggota'
      ])
  ];

  return buatWorkbookExcel([
    { name: 'Ringkasan Usaha', rows: ringkasanRows },
    { name: 'Rekap Kategori', rows: kategoriRows },
    { name: 'Rincian Transaksi', rows: detailRows }
  ]);
}
