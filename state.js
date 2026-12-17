// LGS Word Camp - veri sunucusu (Vercel Serverless Function)
// Veriler Upstash Redis'te durur (Vercel > Storage > Upstash Redis ile ücretsiz bağlanır).

// KOÇ KODUN: Vercel'de COACH_CODE adında ortam değişkeni varsa o kullanılır.
// Yoksa aşağıdaki kod geçerlidir. İstersen '0000' yazan yeri kendi 4 haneli kodunla değiştir.
const COACH_CODE = process.env.COACH_CODE || '0000';

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const KEY = (c) => 'lgsw:s:' + c;
const CODES = 'lgsw:codes';

async function redis(cmd) {
  const r = await fetch(DB_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

async function getStudent(code) {
  const raw = await redis(['GET', KEY(code)]);
  return raw ? JSON.parse(raw) : null;
}
async function putStudent(s) {
  await redis(['SET', KEY(s.code), JSON.stringify(s)]);
  await redis(['SADD', CODES, s.code]);
}

const ok4 = (c) => typeof c === 'string' && /^\d{4}$/.test(c);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(200).json({ ok: true, db: !!DB_URL });
  if (!DB_URL || !DB_TOKEN) {
    return res.status(200).json({ error: 'Veritabanı bağlı değil. Vercel > Storage bölümünden Upstash Redis bağlanmalı.' });
  }
  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }

  try {
    const a = b.action;

    if (a === 'login') {
      if (!ok4(b.code)) return res.status(200).json({ error: 'Kod 4 haneli olmalı.' });
      if (b.code === COACH_CODE) return res.status(200).json({ role: 'coach' });
      const s = await getStudent(b.code);
      if (!s) { await wait(500); return res.status(200).json({ error: 'Bu kod bulunamadı.' }); }
      return res.status(200).json({ role: 'student', data: s.data || {} }); // isim gönderilmez
    }

    if (a === 'save') {
      if (!ok4(b.code)) return res.status(200).json({ error: 'Geçersiz kod.' });
      const s = await getStudent(b.code);
      if (!s) return res.status(200).json({ error: 'Bu kod bulunamadı.' });
      s.data = b.data || {};
      s.updated = Date.now();
      await putStudent(s);
      return res.status(200).json({ ok: true });
    }

    // ---- Buradan sonrası sadece koç ----
    if (b.coach !== COACH_CODE) { await wait(500); return res.status(200).json({ error: 'Koç kodu yanlış.' }); }

    if (a === 'list') {
      const codes = (await redis(['SMEMBERS', CODES])) || [];
      if (!codes.length) return res.status(200).json({ students: [] });
      const raws = await redis(['MGET', ...codes.map(KEY)]);
      const students = raws.filter(Boolean).map((r) => JSON.parse(r));
      return res.status(200).json({ students });
    }

    if (a === 'add') {
      const name = String(b.name || '').trim().slice(0, 40);
      if (!name) return res.status(200).json({ error: 'İsim boş olamaz.' });
      if (!ok4(b.code)) return res.status(200).json({ error: 'Kod 4 haneli olmalı.' });
      if (b.code === COACH_CODE) return res.status(200).json({ error: 'Bu kod koç koduyla aynı.' });
      if (await getStudent(b.code)) return res.status(200).json({ error: 'Bu kod başka öğrencide kullanılıyor.' });
      await putStudent({ name, code: b.code, created: Date.now(), data: {} });
      return res.status(200).json({ ok: true });
    }

    if (a === 'update') {
      const s = await getStudent(b.code);
      if (!s) return res.status(200).json({ error: 'Öğrenci bulunamadı.' });
      const name = String(b.name || s.name).trim().slice(0, 40);
      const newCode = b.newCode || b.code;
      if (!ok4(newCode)) return res.status(200).json({ error: 'Kod 4 haneli olmalı.' });
      if (newCode === COACH_CODE) return res.status(200).json({ error: 'Bu kod koç koduyla aynı.' });
      if (newCode !== b.code) {
        if (await getStudent(newCode)) return res.status(200).json({ error: 'Bu kod başka öğrencide kullanılıyor.' });
        await redis(['DEL', KEY(b.code)]);
        await redis(['SREM', CODES, b.code]);
      }
      s.name = name; s.code = newCode;
      await putStudent(s); // ilerleme (data) olduğu gibi korunur
      return res.status(200).json({ ok: true });
    }

    if (a === 'delete') {
      await redis(['DEL', KEY(b.code)]);
      await redis(['SREM', CODES, b.code]);
      return res.status(200).json({ ok: true });
    }

    return res.status(200).json({ error: 'Bilinmeyen işlem.' });
  } catch (e) {
    return res.status(200).json({ error: 'Sunucu hatası: ' + e.message });
  }
};
