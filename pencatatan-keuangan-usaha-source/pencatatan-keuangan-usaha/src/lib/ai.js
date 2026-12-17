// Client helper untuk memanggil Netlify Function AI dengan aman.

export async function callAi(action, payload = {}) {
  const res = await fetch('/.netlify/functions/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, payload })
  });

  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(
      res.status === 404
        ? 'Endpoint AI belum aktif. Pastikan deploy lewat Netlify CLI / GitHub (bukan drop folder statis).'
        : `Server AI mengembalikan respon tidak valid (${res.status}).`
    );
  }

  if (!res.ok) {
    throw new Error(json?.error || `Error AI (${res.status})`);
  }
  return json;
}

/** Kompres & ubah file gambar nota jadi base64 agar hemat kuota & cepat dibaca AI. */
export function imageFileToBase64(file, maxWidth = 1024) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file foto.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        const base64 = dataUrl.split(',')[1] || '';
        resolve({ base64, mimeType: 'image/jpeg' });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
