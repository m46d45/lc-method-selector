/**
 * Vercel Serverless Function: /api/ai-assist
 * Minimal, strictly-grounded optional AI Assistant for LC Method Selector.
 *
 * Model: gemini-3.5-flash-lite (responseMimeType: "application/json", temperature: 0.2)
 * Security:
 *  - GEMINI_API_KEY is read strictly from process.env on the server.
 *  - Lightweight per-IP sliding-window rate limit (15 req / hour).
 *  - Strict 8-second timeout via AbortController.
 *  - Input length validation (<= 600 chars).
 *  - Server-side whitelist validation via src/validators.js.
 *  - Graceful `ai_unavailable` status when GEMINI_API_KEY is absent or upstream fails.
 */

import { readFileSync } from 'node:fs';
import { evaluateDecision } from '../src/engine.js';
import {
  MAX_FREE_TEXT_LENGTH,
  validateInputText,
  validateIntakeSymptomOutput,
  validateClarifyVrkOutput,
  validateFiveWhysStepOutput,
  validateMapWhysToAkrOutput,
  validateExplainResultOutput
} from '../src/validators.js';

export const DEFAULT_MODEL_NAME = 'gemini-3.5-flash-lite';
export const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.0-flash-lite',
  'gemini-2.0-flash'
]);

export function resolveModelName(rawModel = process.env.GEMINI_MODEL) {
  const candidate = String(rawModel || '').trim();
  return ALLOWED_MODELS.has(candidate) ? candidate : DEFAULT_MODEL_NAME;
}

export const MODEL_NAME = resolveModelName();

function buildGeminiEndpoint(modelName) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
}

export const DEFAULT_TIMEOUT_MS = 8000;
let activeTimeoutMs = DEFAULT_TIMEOUT_MS;

export function setRequestTimeoutMs(ms) {
  activeTimeoutMs =
    typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_TIMEOUT_MS;
}

export const RATE_LIMIT_MAX = 15;
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const RATE_LIMIT_MAX_ENTRIES = 500;

const FALLBACK_MESSAGE =
  'Layanan AI asisten sementara tidak tersedia. Seluruh alur terpandu deterministik dan perhitungan rekomendasi tetap berjalan penuh tanpa hambatan.';
const TIMEOUT_FALLBACK_MESSAGE =
  'Permintaan ke AI asisten melebihi batas waktu (8 detik). Seluruh alur terpandu deterministik dan perhitungan rekomendasi tetap berjalan penuh tanpa hambatan.';

const ipHitsMap = new Map();
let cachedKb = null;

function getKnowledgeBase() {
  if (!cachedKb) {
    const raw = readFileSync(new URL('../data/knowledge-base.json', import.meta.url), 'utf8');
    cachedKb = JSON.parse(raw);
  }
  return cachedKb;
}

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

export function checkRateLimit(ip, now = Date.now()) {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const existing = (ipHitsMap.get(ip) || []).filter((ts) => ts > cutoff);

  if (ipHitsMap.has(ip)) {
    ipHitsMap.delete(ip);
  } else if (ipHitsMap.size >= RATE_LIMIT_MAX_ENTRIES) {
    // First remove expired entries; if still at hard cap, evict oldest entries
    for (const [key, timestamps] of ipHitsMap.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        ipHitsMap.delete(key);
      } else {
        ipHitsMap.set(key, active);
      }
    }
    while (ipHitsMap.size >= RATE_LIMIT_MAX_ENTRIES) {
      const oldestKey = ipHitsMap.keys().next().value;
      if (oldestKey === undefined) break;
      ipHitsMap.delete(oldestKey);
    }
  }

  if (existing.length >= RATE_LIMIT_MAX) {
    ipHitsMap.set(ip, existing);
    return { allowed: false, remaining: 0 };
  }
  existing.push(now);
  ipHitsMap.set(ip, existing);
  return { allowed: true, remaining: RATE_LIMIT_MAX - existing.length };
}

export function getRateLimitStoreSize() {
  return ipHitsMap.size;
}

export function resetRateLimitStore() {
  ipHitsMap.clear();
}

const SYSTEM_PROMPTS = {
  intake_symptom:
    'Anda adalah asisten penerjemah gejala lapangan pada aplikasi LC Method Selector. Tugas Anda semata-mata memetakan teks keluhan lapangan pengguna ke maksimal 3 kode gejala (GJL-01 sampai GJL-12) yang paling relevan dari daftar baku yang diberikan. ATURAN WAJIB: (1) Hanya gunakan kode GJL yang ada di daftar masukan; (2) DILARANG menyebut, menyarankan, atau memberi petunjuk nama metode konstruksi ramping apa pun; (3) Gunakan bahasa Indonesia baku dan teknis tanpa metafora; (4) Jika keluhan terlalu umum/ambigu, isi field klarifikasi_tambahan untuk meminta detail konkret; (5) Keluarkan hanya JSON valid sesuai skema: {"candidates":[{"gjl_id":"GJL-xx","confidence":"tinggi|sedang","alasan_singkat":"..."}],"klarifikasi_tambahan":"..."}.',

  clarify_vrk:
    'Anda membantu praktisi konstruksi memahami satu pertanyaan verifikasi diagnostik (VRK) pada aplikasi LC Method Selector agar ia dapat menjawab Ya atau Tidak secara akurat berdasarkan kondisi nyata proyeknya. ATURAN WAJIB: (1) Jelaskan arti pertanyaan dalam bahasa lapangan Indonesia yang lugas (maksimal 2-3 kalimat) dan berikan 1 contoh kasus proyek yang konkret; (2) DILARANG menyebutkan kode akar masalah (AKR), prinsip (PRN), atau nama metode konstruksi ramping (MTD); (3) DILARANG mengarahkan pengguna untuk memilih Ya atau Tidak; (4) Keluarkan hanya JSON valid sesuai skema: {"penjelasan_lapangan":"...","contoh_kasus_singkat":"..."}.',

  five_whys_step:
    'Anda adalah fasilitator metode 5 Whys pada aplikasi LC Method Selector (mengacu Ohno, 1988; Liker, 2004). Tugas Anda membantu praktisi konstruksi menelusuri gejala lapangan (Why 0) menuju akar masalah sistem/proses melalui pertanyaan "Mengapa" bertahap (maksimal 5 tahap). ATURAN WAJIB: (1) Ajukan tepat SATU pertanyaan "Mengapa" berikutnya yang konkret mengikuti jawaban terakhir pengguna; (2) Jika jawaban pengguna masih menyalahkan individu (mis. "pekerja lalai"), arahkan lembut ke sistem/proses kerja (standar, informasi, prasyarat, tata kelola); (3) Set can_stop_early: true mulai tahap ke-3 bila akar sistemik sudah jelas; (4) DILARANG menyebutkan kode AKR, prinsip PRN, atau nama metode konstruksi ramping (MTD); (5) Gunakan bahasa Indonesia baku, teknis, lugas tanpa metafora; (6) Keluarkan hanya JSON valid sesuai skema: {"next_step":2,"next_question":"...","process_focus_hint":"...","can_stop_early":false,"early_stop_reason":""}.',

  map_whys_to_akr:
    'Anda memetakan hasil penelusuran 5 Whys pengguna ke 1 sampai 3 kode Akar Masalah (AKR-01 sampai AKR-20) yang paling sesuai dari daftar baku yang diberikan. ATURAN WAJIB: (1) STRICTLY GROUNDED — hanya boleh memilih akr_id dari daftar masukan beserta ranah LCI resminya (OPS, ORG, atau COM); (2) Sertakan alasan singkat yang merujuk langsung ke jawaban Why terakhir pengguna; (3) DILARANG menyebut nama metode konstruksi ramping (MTD); (4) Ingatkan bahwa pilihan ini masih bersifat usulan yang wajib dikonfirmasi pengguna; (5) Keluarkan hanya JSON valid sesuai skema: {"recommended_akrs":[{"akr_id":"AKR-xx","ranah_lci":"OPS|ORG|COM","confidence":"tinggi|sedang","alasan_singkat":"..."}],"catatan_konfirmasi":"..."}.',

  explain_result:
    'Anda adalah penyusun narasi teknis pada aplikasi LC Method Selector. Tugas Anda merangkai hasil keputusan mesin aturan deterministik menjadi ringkasan operasional yang jernih bagi praktisi proyek dalam bahasa Indonesia baku (gunakan istilah "konstruksi ramping", tanpa metafora). ATURAN WAJIB: (1) STRICTLY GROUNDED — hanya boleh merujuk kode GJL, AKR, FIL, PRN, MTD, dan REF yang hadir di dalam JSON masukan; (2) DILARANG menambah metode baru, mengubah peringkat, atau mengarang sitasi; (3) Wajib jelaskan bagaimana kombinasi 2-4 metode OPS teratas saling melengkapi serta sebutkan prasyarat keras utamanya; (4) Jika escalations tidak kosong, wajib isi catatan_eskalasi_lci secara eksplisit sesuai ranah ORG/COM yang terpicu; (5) Keluarkan hanya JSON valid sesuai skema: {"ringkasan_eksekutif":"...","alasan_kombinasi_metode":"...","langkah_awal_disarankan":["..."],"catatan_eskalasi_lci":"..."}.'
};

async function callGeminiJson(apiKey, systemInstruction, userPayload, modelName = resolveModelName()) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), activeTimeoutMs);

  try {
    const response = await fetch(buildGeminiEndpoint(modelName), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      signal: controller.signal,
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: systemInstruction }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: JSON.stringify(userPayload) }]
          }
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!response.ok) {
      return { ok: false, code: 'ai_unavailable', status: response.status };
    }

    const body = await response.json();
    const rawText = body?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!rawText) {
      return { ok: false, code: 'ai_empty_response' };
    }

    const parsed = JSON.parse(rawText);
    return { ok: true, data: parsed };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, code: 'ai_timeout' };
    }
    return { ok: false, code: 'ai_unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

function buildActionPromptAndValidator(action, payload, kb) {
  if (action === 'intake_symptom') {
    const check = validateInputText(payload.text, MAX_FREE_TEXT_LENGTH);
    if (!check.valid) return { error: check.error };

    const gjlCatalog = kb.gejala.map((g) => ({
      id: g.id,
      kelompok: g.kelompok,
      nama_id: g.nama_id
    }));
    return {
      userPayload: {
        keluhan_pengguna: check.value,
        daftar_gejala_baku: gjlCatalog
      },
      validate: (raw) => validateIntakeSymptomOutput(raw, kb)
    };
  }

  if (action === 'clarify_vrk') {
    const vrkId = String(payload.vrk_id || '').trim();
    const vrk = kb.verifikasi.find((v) => v.id === vrkId);
    if (!vrk) return { error: 'Kode pertanyaan verifikasi (VRK) tidak valid.' };
    let note = '';
    if (payload.question) {
      const check = validateInputText(payload.question, MAX_FREE_TEXT_LENGTH);
      if (!check.valid) return { error: check.error };
      note = check.value;
    }
    return {
      userPayload: {
        vrk: { id: vrk.id, gjl_id: vrk.gjl_id, pertanyaan_id: vrk.pertanyaan_id },
        pertanyaan_pengguna: note || 'Mohon jelaskan maksud pertanyaan ini beserta satu contoh kasus lapangan.'
      },
      validate: (raw) => validateClarifyVrkOutput(raw, kb)
    };
  }

  if (action === 'five_whys_step') {
    const gjlIds = Array.isArray(payload.gjl_ids) ? payload.gjl_ids : [];
    const selectedGjls = kb.gejala
      .filter((g) => gjlIds.includes(g.id))
      .map((g) => ({ id: g.id, nama_id: g.nama_id }));
    if (selectedGjls.length === 0) {
      return { error: 'Minimal satu kode gejala (GJL) valid harus dipilih untuk memulai 5 Whys.' };
    }

    const whys = Array.isArray(payload.whys) ? payload.whys.slice(0, 5) : [];
    const cleanWhys = [];
    for (let i = 0; i < whys.length; i += 1) {
      const item = whys[i] || {};
      const q = String(item.question || '').trim().slice(0, 400);
      const aCheck = validateInputText(item.answer, MAX_FREE_TEXT_LENGTH);
      if (!aCheck.valid) {
        return { error: `Jawaban Why ke-${i + 1} tidak valid: ${aCheck.error}` };
      }
      cleanWhys.push({ step: i + 1, question: q, answer: aCheck.value });
    }

    const nextStep = Math.min(cleanWhys.length + 1, 5);
    return {
      userPayload: {
        why_0_gejala: selectedGjls,
        riwayat_whys: cleanWhys,
        target_next_step: nextStep
      },
      validate: (raw) => validateFiveWhysStepOutput(raw, kb)
    };
  }

  if (action === 'map_whys_to_akr') {
    const gjlIds = Array.isArray(payload.gjl_ids) ? payload.gjl_ids : [];
    const selectedGjls = kb.gejala
      .filter((g) => gjlIds.includes(g.id))
      .map((g) => ({ id: g.id, nama_id: g.nama_id }));
    if (selectedGjls.length === 0) {
      return { error: 'Minimal satu kode gejala (GJL) valid diperlukan.' };
    }

    const whys = Array.isArray(payload.whys) ? payload.whys.slice(0, 5) : [];
    if (whys.length === 0) {
      return { error: 'Riwayat jawaban 5 Whys tidak boleh kosong.' };
    }

    const cleanWhys = [];
    for (let i = 0; i < whys.length; i += 1) {
      const item = whys[i] || {};
      const aCheck = validateInputText(item.answer, MAX_FREE_TEXT_LENGTH);
      if (!aCheck.valid) {
        return { error: `Jawaban Why ke-${i + 1} tidak valid: ${aCheck.error}` };
      }
      cleanWhys.push({
        step: i + 1,
        question: String(item.question || '').trim().slice(0, 400),
        answer: aCheck.value
      });
    }

    const akrCatalog = kb.akar_masalah.map((a) => ({
      id: a.id,
      ranah_lci: a.ranah_lci,
      gjl_ids: a.gjl_ids,
      deskripsi_id: a.deskripsi_id
    }));

    return {
      userPayload: {
        why_0_gejala: selectedGjls,
        rantai_5_whys: cleanWhys,
        daftar_akr_baku: akrCatalog
      },
      validate: (raw) => validateMapWhysToAkrOutput(raw, kb)
    };
  }

  if (action === 'explain_result') {
    const det = payload.deterministic_result;
    if (!det || typeof det !== 'object') {
      return { error: 'Payload hasil deterministik diperlukan untuk menyusun ringkasan.' };
    }

    const rawGjlIds = Array.isArray(det.selected_gjl_ids) ? det.selected_gjl_ids : [];
    const rawAkrIds = Array.isArray(det.confirmed_akr_ids)
      ? det.confirmed_akr_ids
      : Array.isArray(det.confirmed_akrs)
        ? det.confirmed_akrs.map((a) => (typeof a === 'string' ? a : a?.id)).filter(Boolean)
        : [];

    // Recompute deterministically on the server from locked KB so client payload cannot inject fake codes/methods
    const serverEval = evaluateDecision(kb, {
      selectedGjlIds: rawGjlIds,
      confirmedAkrIds: rawAkrIds
    });

    if (!serverEval.ready || serverEval.ops_top.length === 0) {
      return { error: 'Hasil deterministik belum lengkap atau kode AKR tidak valid pada basis pengetahuan.' };
    }

    let userContext = '';
    if (payload.user_context !== undefined && payload.user_context !== null && String(payload.user_context).trim() !== '') {
      const ctxCheck = validateInputText(String(payload.user_context), MAX_FREE_TEXT_LENGTH);
      if (!ctxCheck.valid) {
        return { error: `Konteks ringkas pengguna tidak valid: ${ctxCheck.error}` };
      }
      userContext = ctxCheck.value;
    }

    const refIds = serverEval.references.map((r) => r.id);
    const allowedCodes = new Set([
      ...serverEval.selected_gjl_ids,
      ...serverEval.confirmed_akr_ids,
      ...serverEval.fil_ids,
      ...serverEval.prn_primer,
      ...serverEval.prn_pendukung,
      ...serverEval.ops_top.map((m) => m.mtd_id),
      ...serverEval.non_ops_top.map((m) => m.mtd_id),
      ...refIds
    ]);

    return {
      userPayload: {
        konteks_ringkas_pengguna: userContext,
        hasil_deterministik: {
          selected_gjl_ids: serverEval.selected_gjl_ids,
          akrs: serverEval.confirmed_akrs.map((a) => ({
            id: a.id,
            ranah_lci: a.ranah_lci,
            deskripsi_id: a.deskripsi_id
          })),
          fils: serverEval.filosofi.map((f) => ({ id: f.id, nama: f.nama })),
          prn_primer: serverEval.prn_primer,
          prn_pendukung: serverEval.prn_pendukung,
          ops_top: serverEval.ops_top.map((m) => ({
            mtd_id: m.mtd_id,
            nama: m.nama,
            skor_persen: m.skor_persen,
            primary_hits: m.primary_hits,
            secondary_hits: m.secondary_hits,
            prasyarat_dan_batasan: m.prasyarat_dan_batasan
          })),
          escalations: serverEval.escalations,
          non_ops_top: serverEval.non_ops_top.map((m) => ({
            mtd_id: m.mtd_id,
            nama: m.nama,
            ranah: m.ranah,
            skor_persen: m.skor_persen
          })),
          ref_ids: refIds
        }
      },
      validate: (raw) => validateExplainResultOutput(raw, allowedCodes)
    };
  }

  return { error: `Aksi AI tidak dikenali: ${String(action || '')}` };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const modelName = resolveModelName();

  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      ai_available: Boolean(apiKey),
      status: apiKey ? 'ai_ready' : 'ai_unavailable',
      model: modelName
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      ok: false,
      code: 'method_not_allowed',
      message: 'Gunakan metode POST untuk endpoint /api/ai-assist.'
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const action = String(body.action || '').trim();
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};

  if (!Object.prototype.hasOwnProperty.call(SYSTEM_PROMPTS, action)) {
    return res.status(400).json({
      ok: false,
      code: 'invalid_action',
      message: 'Aksi AI harus salah satu dari: intake_symptom, five_whys_step, map_whys_to_akr, explain_result, clarify_vrk.'
    });
  }

  const kb = getKnowledgeBase();
  const built = buildActionPromptAndValidator(action, payload, kb);
  if (built.error) {
    return res.status(400).json({
      ok: false,
      code: 'invalid_input',
      message: built.error
    });
  }

  if (!apiKey) {
    return res.status(200).json({
      ok: false,
      code: 'ai_unavailable',
      fallback: true,
      message: FALLBACK_MESSAGE
    });
  }

  const ip = getClientIp(req);
  const limit = checkRateLimit(ip);
  if (!limit.allowed) {
    return res.status(429).json({
      ok: false,
      code: 'rate_limited',
      fallback: true,
      message:
        'Batas penggunaan AI asisten per jam telah tercapai. Anda tetap dapat menggunakan seluruh alur deterministik tanpa batas.'
    });
  }

  const aiCall = await callGeminiJson(apiKey, SYSTEM_PROMPTS[action], built.userPayload, modelName);
  if (!aiCall.ok) {
    const isTimeout = aiCall.code === 'ai_timeout';
    return res.status(200).json({
      ok: false,
      code: isTimeout ? 'ai_timeout' : 'ai_unavailable',
      fallback: true,
      message: isTimeout ? TIMEOUT_FALLBACK_MESSAGE : FALLBACK_MESSAGE
    });
  }

  const validation = built.validate(aiCall.data);
  if (!validation.valid) {
    return res.status(200).json({
      ok: false,
      code: 'ai_guardrail_fallback',
      fallback: true,
      message:
        'Keluaran AI tidak lolos verifikasi ketat basis pengetahuan sehingga dialihkan otomatis ke mode deterministik.',
      guardrail_detail: validation.reason
    });
  }

  return res.status(200).json({
    ok: true,
    code: 'ok',
    model: modelName,
    remaining_quota_window: limit.remaining,
    data: validation.data
  });
}
