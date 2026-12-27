/**
 * Strict Whitelist & Guardrail Validators for LC Method Selector AI Layer.
 *
 * Ensures AI outputs:
 *  - Never fabricate GJL/VRK/AKR/FIL/PRN/MTD/REF entity codes
 *  - Never leak Lean Construction method names/codes in Step 1 (intake) or Step 2 (5 Whys)
 *  - Never override official LCI Triangle domains (ranah_lci) from data/knowledge-base.json
 *  - Remain strictly grounded to the deterministic payload in Step 4 (explain_result)
 */

export const ENTITY_CODE_REGEX = /\b(GJL|VRK|AKR|FIL|PRN|MTD|REF)-\d+[a-z]?\b/gi;
export const MAX_FREE_TEXT_LENGTH = 600;

const KNOWN_METHOD_TERMS = [
  'last planner',
  'takt planning',
  'takt control',
  'takt time planning',
  'location-based management',
  'value stream mapping',
  'workplace organization',
  'visual management',
  'lean logistics',
  'just-in-time',
  'kanban',
  'poka-yoke',
  'poka yoke',
  'mistakeproofing',
  'first run studies',
  'first run study',
  'standardized work',
  'work structuring',
  'a3 problem solving',
  'lean-bim',
  'lean–bim',
  'choosing by advantages',
  'set-based design',
  'big room',
  'obeya',
  'target value design',
  'target value delivery',
  'integrated project delivery',
  'prefabrication',
  'modularization',
  'dfma',
  'multi-skilling',
  'lean function deployment',
  'quality function deployment'
];

const KNOWN_METHOD_ACRONYMS = [
  'LPS',
  'TPTC',
  'LBMS',
  'VSM',
  '5S',
  'JIT',
  'FRS',
  'CBA',
  'SBD',
  'TVD',
  'IPD',
  'IFOA',
  'DfMA',
  'QFD',
  'LFD'
];

export function buildKnowledgeBaseWhitelist(kb) {
  return {
    GJL: new Set((kb.gejala || []).map((x) => x.id)),
    VRK: new Set((kb.verifikasi || []).map((x) => x.id)),
    AKR: new Set((kb.akar_masalah || []).map((x) => x.id)),
    FIL: new Set((kb.filosofi || []).map((x) => x.id)),
    PRN: new Set((kb.prinsip || []).map((x) => x.id)),
    MTD: new Set((kb.metode || []).map((x) => x.id)),
    REF: new Set((kb.referensi || []).map((x) => x.id))
  };
}

export function extractEntityCodes(input) {
  const text = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  const matches = text.match(ENTITY_CODE_REGEX) || [];
  return [...new Set(matches.map((code) => {
    const [prefix, rest] = code.split('-');
    return `${prefix.toUpperCase()}-${rest.toLowerCase()}`;
  }))];
}

export function validateInputText(text, maxLen = MAX_FREE_TEXT_LENGTH) {
  if (typeof text !== 'string') {
    return { valid: false, error: 'Masukan teks harus berupa string.' };
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, error: 'Masukan teks tidak boleh kosong.' };
  }
  if (trimmed.length > maxLen) {
    return {
      valid: false,
      error: `Panjang masukan melebihi batas maksimal ${maxLen} karakter (${trimmed.length} karakter).`
    };
  }
  return { valid: true, value: trimmed };
}

/**
 * Detect whether text leaks any MTD code or Lean Construction method name/acronym.
 */
export function detectMethodLeak(input, kb = null) {
  const text = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  const codes = extractEntityCodes(text);
  const leakedCodes = codes.filter((c) => c.startsWith('MTD-'));
  const lower = text.toLowerCase();

  const leakedTerms = [];
  for (const term of KNOWN_METHOD_TERMS) {
    if (lower.includes(term)) {
      leakedTerms.push(term);
    }
  }
  for (const acronym of KNOWN_METHOD_ACRONYMS) {
    const rx = new RegExp(`\\b${acronym}\\b`);
    if (rx.test(text)) {
      leakedTerms.push(acronym);
    }
  }
  if (kb && Array.isArray(kb.metode)) {
    for (const m of kb.metode) {
      const mName = (m.nama || '').toLowerCase();
      if (mName && lower.includes(mName)) {
        leakedTerms.push(m.nama);
      }
    }
  }

  return {
    hasLeak: leakedCodes.length > 0 || leakedTerms.length > 0,
    leakedCodes,
    leakedTerms: [...new Set(leakedTerms)]
  };
}

/**
 * Validate Step 1 AI response (action: "intake_symptom").
 */
export function validateIntakeSymptomOutput(raw, kb) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Respons AI bukan objek JSON yang valid.' };
  }

  const leak = detectMethodLeak(raw, kb);
  if (leak.hasLeak) {
    return {
      valid: false,
      reason: `Pelanggaran guardrail anti-lompat: AI menyebut metode LC (${[...leak.leakedCodes, ...leak.leakedTerms].join(', ')}).`
    };
  }

  const whitelist = buildKnowledgeBaseWhitelist(kb);
  const rawCandidates = Array.isArray(raw.candidates) ? raw.candidates : [];
  const seen = new Set();
  const validCandidates = [];

  for (const c of rawCandidates) {
    if (!c || typeof c !== 'object') continue;
    const gjlId = String(c.gjl_id || '').trim().toUpperCase();
    if (!whitelist.GJL.has(gjlId) || seen.has(gjlId)) continue;
    seen.add(gjlId);

    const confRaw = String(c.confidence || 'sedang').trim().toLowerCase();
    const confidence = confRaw === 'tinggi' ? 'tinggi' : 'sedang';

    validCandidates.push({
      gjl_id: gjlId,
      confidence,
      alasan_singkat: String(c.alasan_singkat || '').trim().slice(0, 320)
    });

    if (validCandidates.length >= 3) break;
  }

  const klarifikasi_tambahan = String(
    raw.klarifikasi_tambahan || raw.catatan_klarifikasi || ''
  )
    .trim()
    .slice(0, 320);

  if (validCandidates.length === 0 && !klarifikasi_tambahan) {
    return { valid: false, reason: 'Tidak ada kandidat GJL valid dari basis pengetahuan.' };
  }

  return {
    valid: true,
    data: {
      candidates: validCandidates,
      klarifikasi_tambahan
    }
  };
}

/**
 * Validate Step 2 AI response (action: "clarify_vrk").
 */
export function validateClarifyVrkOutput(raw, kb) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Respons AI bukan objek JSON yang valid.' };
  }
  const leak = detectMethodLeak(raw, kb);
  if (leak.hasLeak) {
    return { valid: false, reason: 'AI tidak boleh menyebut metode LC pada klarifikasi VRK.' };
  }
  const codes = extractEntityCodes(raw);
  const forbiddenCodes = codes.filter(
    (c) => c.startsWith('AKR-') || c.startsWith('PRN-') || c.startsWith('MTD-')
  );
  if (forbiddenCodes.length > 0) {
    return {
      valid: false,
      reason: `Kode terlarang terdeteksi pada klarifikasi VRK: ${forbiddenCodes.join(', ')}`
    };
  }
  const penjelasan_lapangan = String(raw.penjelasan_lapangan || '').trim().slice(0, 600);
  const contoh_kasus_singkat = String(raw.contoh_kasus_singkat || '').trim().slice(0, 500);
  if (!penjelasan_lapangan) {
    return { valid: false, reason: 'Penjelasan lapangan kosong.' };
  }
  return {
    valid: true,
    data: { penjelasan_lapangan, contoh_kasus_singkat }
  };
}

/**
 * Validate Step 2 AI response (action: "five_whys_step").
 */
export function validateFiveWhysStepOutput(raw, kb) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Respons AI bukan objek JSON yang valid.' };
  }

  const leak = detectMethodLeak(raw, kb);
  if (leak.hasLeak) {
    return {
      valid: false,
      reason: `Pelanggaran guardrail 5 Whys: AI menyebut metode LC (${[...leak.leakedCodes, ...leak.leakedTerms].join(', ')}).`
    };
  }

  const codes = extractEntityCodes(raw);
  const forbiddenCodes = codes.filter(
    (c) => c.startsWith('AKR-') || c.startsWith('PRN-') || c.startsWith('MTD-')
  );
  if (forbiddenCodes.length > 0) {
    return {
      valid: false,
      reason: `Pelanggaran guardrail 5 Whys: AI menyebut kode terlarang (${forbiddenCodes.join(', ')}).`
    };
  }

  const next_question = String(raw.next_question || '').trim().slice(0, 400);
  if (!next_question) {
    return { valid: false, reason: 'Pertanyaan "Mengapa" berikutnya kosong.' };
  }

  const stepNum = Number(raw.next_step);
  const next_step = Number.isInteger(stepNum) && stepNum >= 1 && stepNum <= 5 ? stepNum : 1;

  return {
    valid: true,
    data: {
      next_step,
      next_question,
      process_focus_hint: String(raw.process_focus_hint || '').trim().slice(0, 300),
      can_stop_early: Boolean(raw.can_stop_early),
      early_stop_reason: String(raw.early_stop_reason || '').trim().slice(0, 300)
    }
  };
}

/**
 * Validate Step 2 AI response (action: "map_whys_to_akr").
 * Forces ranah_lci strictly from data/knowledge-base.json.
 */
export function validateMapWhysToAkrOutput(raw, kb) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Respons AI bukan objek JSON yang valid.' };
  }

  const leak = detectMethodLeak(raw, kb);
  if (leak.hasLeak) {
    return {
      valid: false,
      reason: `Pelanggaran guardrail pemetaan AKR: AI menyebut metode LC (${[...leak.leakedCodes, ...leak.leakedTerms].join(', ')}).`
    };
  }

  const akrById = new Map((kb.akar_masalah || []).map((a) => [a.id, a]));
  const rawList = Array.isArray(raw.recommended_akrs) ? raw.recommended_akrs : [];
  const seen = new Set();
  const recommended_akrs = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const akrId = String(item.akr_id || '').trim().toUpperCase();
    const officialAkr = akrById.get(akrId);
    if (!officialAkr || seen.has(akrId)) continue;
    seen.add(akrId);

    const confRaw = String(item.confidence || 'sedang').trim().toLowerCase();
    const confidence = confRaw === 'tinggi' ? 'tinggi' : 'sedang';

    recommended_akrs.push({
      akr_id: officialAkr.id,
      // Force official ranah_lci from KB, never trust AI output
      ranah_lci: officialAkr.ranah_lci,
      confidence,
      alasan_singkat: String(item.alasan_singkat || '').trim().slice(0, 350)
    });

    if (recommended_akrs.length >= 3) break;
  }

  if (recommended_akrs.length === 0) {
    return { valid: false, reason: 'Tidak ada kode AKR valid (AKR-01..AKR-20) yang diusulkan AI.' };
  }

  return {
    valid: true,
    data: {
      recommended_akrs,
      catatan_konfirmasi:
        String(raw.catatan_konfirmasi || '').trim().slice(0, 320) ||
        'Tinjau dan centang akar masalah yang paling sesuai dengan kondisi proyek Anda sebelum lanjut ke Filosofi & Prinsip.'
    }
  };
}

/**
 * Validate Step 4 AI response (action: "explain_result").
 * Strictly verifies that 100% of entity codes mentioned by AI are a subset of allowedCodes.
 */
export function validateExplainResultOutput(raw, allowedCodesIterable) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Respons AI bukan objek JSON yang valid.' };
  }

  const allowedSet = new Set(
    [...(allowedCodesIterable || [])].map((c) => {
      const [p, r] = String(c).trim().split('-');
      return r ? `${p.toUpperCase()}-${r.toLowerCase()}` : String(c).toUpperCase();
    })
  );

  const ringkasan_eksekutif = String(raw.ringkasan_eksekutif || '').trim();
  const alasan_kombinasi_metode = String(raw.alasan_kombinasi_metode || '').trim();
  const langkah_awal_disarankan = Array.isArray(raw.langkah_awal_disarankan)
    ? raw.langkah_awal_disarankan.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const catatan_eskalasi_lci = String(raw.catatan_eskalasi_lci || '').trim();

  if (!ringkasan_eksekutif || !alasan_kombinasi_metode) {
    return { valid: false, reason: 'Ringkasan eksekutif atau alasan kombinasi metode kosong.' };
  }

  const normalizedData = {
    ringkasan_eksekutif,
    alasan_kombinasi_metode,
    langkah_awal_disarankan,
    catatan_eskalasi_lci
  };

  const mentionedCodes = extractEntityCodes(normalizedData);
  const unauthorizedCodes = mentionedCodes.filter((code) => !allowedSet.has(code));

  if (unauthorizedCodes.length > 0) {
    return {
      valid: false,
      unauthorizedCodes,
      reason: `Validator whitelist menolak kode asing/tidak ada pada payload deterministik: ${unauthorizedCodes.join(', ')}`
    };
  }

  return {
    valid: true,
    mentionedCodes,
    data: normalizedData
  };
}

/**
 * Build the exact allowed code whitelist from a deterministic evaluation result.
 */
export function buildExplainPayloadWhitelist(evaluation) {
  const allowed = new Set();
  for (const id of evaluation.selected_gjl_ids || []) allowed.add(id);
  for (const id of evaluation.confirmed_akr_ids || []) allowed.add(id);
  for (const id of evaluation.fil_ids || []) allowed.add(id);
  for (const id of evaluation.prn_primer || []) allowed.add(id);
  for (const id of evaluation.prn_pendukung || []) allowed.add(id);
  for (const m of evaluation.ops_top || []) allowed.add(m.mtd_id);
  for (const m of evaluation.non_ops_top || []) allowed.add(m.mtd_id);
  for (const r of evaluation.references || []) allowed.add(r.id);
  return allowed;
}
