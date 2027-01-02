/**
 * Deterministic Lean Construction Method Selector Engine
 * Pure functions operating strictly on data/knowledge-base.json (v1.2.0-sprint2-5whys).
 *
 * Enforces the scientific reasoning chain:
 *   Gejala (GJL) -> 5 Whys / Verifikasi (VRK) -> Akar Masalah (AKR)
 *   -> Filosofi & Prinsip (FIL -> PRN) -> Multi-Metode (MTD) + Eskalasi LCI (ORG/COM) + Rujukan (REF)
 *
 * Zero AI dependency. Never jumps directly from GJL to MTD.
 */

function uniqueSorted(items) {
  return [...new Set(items)].sort((a, b) => a.localeCompare(b));
}

export const HIGH_READINESS_METHODS = {
  'MTD-13': {
    mtd_id: 'MTD-13',
    kesiapan: 'kesiapan BIM (model 3D/4D mutakhir, standar pertukaran data, dan koordinator BIM)',
    catatan:
      'MTD-13 (Lean–BIM) membutuhkan kesiapan BIM (model 3D/4D mutakhir, standar pertukaran data, dan koordinator BIM).'
  },
  'MTD-19': {
    mtd_id: 'MTD-19',
    kesiapan:
      'fasilitas pabrikasi off-site (mitra pabrikator terkendali, penguncian desain awal, dan kapasitas angkut/crane)',
    catatan:
      'MTD-19 (Off-Site Prefabrication/DfMA) membutuhkan kesiapan fasilitas pabrikasi off-site (mitra pabrikator, penguncian desain awal, serta dukungan angkut/crane).'
  }
};

export function buildReadinessNotes(opsMethods = [], fallbackPool = opsMethods) {
  const list = Array.isArray(opsMethods) ? opsMethods : [];
  const pool = Array.isArray(fallbackPool) && fallbackPool.length > 0 ? fallbackPool : list;

  const items = [];
  for (const m of list) {
    const info = HIGH_READINESS_METHODS[m.mtd_id];
    if (info) {
      items.push({
        mtd_id: m.mtd_id,
        nama: m.nama,
        kesiapan: info.kesiapan,
        catatan: info.catatan
      });
    }
  }

  if (items.length === 0) {
    return null;
  }

  const pickAlternatives = (source) =>
    source
      .filter((m) => !Object.prototype.hasOwnProperty.call(HIGH_READINESS_METHODS, m.mtd_id))
      .slice(0, 3)
      .map((m) => ({
        mtd_id: m.mtd_id,
        nama: m.nama,
        skor_persen: m.skor_persen
      }));

  const primaryAlternatives = pickAlternatives(list);
  const alternatives =
    primaryAlternatives.length > 0 ? primaryAlternatives : pickAlternatives(pool);

  const altText = alternatives.map((a) => `${a.mtd_id} — ${a.nama}`).join('; ');
  const saran_alternatif =
    alternatives.length > 0
      ? `Untuk kontraktor menengah yang belum memiliki kesiapan tersebut, prioritaskan metode alternatif dari daftar hasil ini yang lebih mudah diterapkan bertahap: ${altText}.`
      : 'Untuk kontraktor menengah yang belum memiliki kesiapan tersebut, pertimbangkan metode operasi lapangan lain yang tidak bergantung pada infrastruktur BIM atau fasilitas pabrikasi.';

  return {
    items,
    alternatives,
    saran_alternatif
  };
}

function normalizeUrlForDisplay(ref) {
  if (!ref) return '';
  const url = (ref.doi_atau_url || '').trim();
  if (url) {
    return url;
  }
  const text = ref.sitasi_apa || '';
  const urlMatch = text.match(/https?:\/\/[^\s`]+/);
  if (urlMatch) {
    return urlMatch[0].replace(/[.,;]+$/, '');
  }
  const doiMatch = text.match(/DOI:\s*`?([^\s`]+)`?/i);
  if (doiMatch) {
    const cleanDoi = doiMatch[1].replace(/[.,;]+$/, '');
    return cleanDoi.startsWith('http') ? cleanDoi : `https://doi.org/${cleanDoi}`;
  }
  return '';
}

function extractCitationSegments(text) {
  if (!text || typeof text !== 'string') return [];
  return text
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeToken(str) {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Deterministically match verified REF entries from citation text without mutating KB.
 */
export function matchReferencesFromText(kb, text) {
  if (!kb || !Array.isArray(kb.referensi) || !text) return [];
  const matchedIds = new Set();
  const segments = extractCitationSegments(text);

  for (const segment of segments) {
    const segUrls = (segment.match(/https?:\/\/[^\s`;]+/g) || []).map((u) =>
      u.replace(/[).,;]+$/, '').toLowerCase()
    );

    // 1. Direct URL/DOI match (highest precision)
    let matchedByUrl = false;
    if (segUrls.length > 0) {
      for (const ref of kb.referensi) {
        const refUrl = normalizeUrlForDisplay(ref).replace(/[).,;]+$/, '').toLowerCase();
        const refTextLower = (ref.sitasi_apa || '').toLowerCase();
        for (const u of segUrls) {
          if (
            (refUrl && (refUrl === u || refUrl.startsWith(u) || u.startsWith(refUrl))) ||
            refTextLower.includes(u)
          ) {
            matchedIds.add(ref.id);
            matchedByUrl = true;
          }
        }
      }
    }
    if (matchedByUrl) continue;

    // 2. Author surname + year match (supports multi-year like "Koskela (1992, 2000)" or "Womack & Jones (1996/2003)")
    const years = segment.match(/\b(19|20)\d{2}\b/g) || [];
    const normSeg = normalizeToken(segment);
    const firstWord = normSeg.split(' ')[0] || '';

    for (const ref of kb.referensi) {
      const refNorm = normalizeToken(ref.sitasi_apa);
      const refFirstWord = refNorm.split(' ')[0] || '';
      if (!firstWord || firstWord.length < 3) continue;

      const authorMatches =
        refFirstWord === firstWord ||
        (firstWord === 'lean' && refNorm.includes('lean construction institute')) ||
        (firstWord === 'iglc' && refNorm.startsWith('iglc'));

      if (!authorMatches) continue;

      if (years.length === 0) {
        if (firstWord === 'lean' && refNorm.includes('lean construction institute')) {
          matchedIds.add(ref.id);
        }
        continue;
      }

      for (const yr of years) {
        if (ref.sitasi_apa.includes(yr)) {
          // Disambiguate same-author-same-year if title hint exists
          if (firstWord === 'ballard' && yr === '2000') {
            if (segment.toLowerCase().includes('disertasi') && ref.id === 'REF-016') {
              matchedIds.add(ref.id);
            } else if (!segment.toLowerCase().includes('disertasi') && ref.id === 'REF-001') {
              matchedIds.add(ref.id);
            } else {
              matchedIds.add(ref.id);
            }
          } else {
            matchedIds.add(ref.id);
          }
        }
      }
    }
  }

  return kb.referensi
    .filter((r) => matchedIds.has(r.id))
    .map((r) => ({
      ...r,
      resolved_url: normalizeUrlForDisplay(r)
    }));
}

export function getKnowledgeBaseSummary(kb) {
  return {
    schema_version: kb.schema_version,
    generated_date: kb.generated_date,
    counts: {
      filosofi: kb.filosofi.length,
      prinsip: kb.prinsip.length,
      gejala: kb.gejala.length,
      verifikasi: kb.verifikasi.length,
      akar_masalah: kb.akar_masalah.length,
      metode: kb.metode.length,
      metode_ops: kb.metode.filter((m) => m.ranah_lci_primer === 'OPS').length,
      metode_org: kb.metode.filter((m) => m.ranah_lci_primer === 'ORG').length,
      metode_com: kb.metode.filter((m) => m.ranah_lci_primer === 'COM').length,
      referensi: kb.referensi.length
    }
  };
}

export function getGejalaGrouped(kb) {
  const groupsMap = new Map();
  for (const g of kb.gejala) {
    if (!groupsMap.has(g.kelompok)) {
      groupsMap.set(g.kelompok, []);
    }
    groupsMap.get(g.kelompok).push(g);
  }
  return [...groupsMap.entries()].map(([kelompok, items]) => ({
    kelompok,
    items
  }));
}

export function getVerifikasiForGejala(kb, selectedGjlIds = []) {
  const gjlSet = new Set(selectedGjlIds);
  return kb.verifikasi.filter((v) => gjlSet.has(v.gjl_id));
}

export function getCandidateAkrsForGejala(kb, selectedGjlIds = []) {
  const gjlSet = new Set(selectedGjlIds);
  const relatedIds = new Set();

  for (const akr of kb.akar_masalah) {
    if ((akr.gjl_ids || []).some((gid) => gjlSet.has(gid))) {
      relatedIds.add(akr.id);
    }
  }
  for (const vrk of kb.verifikasi) {
    if (gjlSet.has(vrk.gjl_id)) {
      for (const opt of vrk.opsi_jawaban || []) {
        for (const aid of opt.menuju_akr_ids || []) {
          relatedIds.add(aid);
        }
      }
    }
  }

  const related = kb.akar_masalah.filter((a) => relatedIds.has(a.id));
  const others = kb.akar_masalah.filter((a) => !relatedIds.has(a.id));
  return { related, others };
}

/**
 * Resolve confirmed AKR IDs deterministically from VRK answers map: { "VRK-01a": "Ya", ... }
 */
export function resolveAkrsFromVrkAnswers(kb, vrkAnswers = {}) {
  const vrkById = new Map(kb.verifikasi.map((v) => [v.id, v]));
  const akrIds = new Set();

  for (const [vrkId, answerLabel] of Object.entries(vrkAnswers)) {
    const vrk = vrkById.get(vrkId);
    if (!vrk) continue;
    const matchedOpt = (vrk.opsi_jawaban || []).find(
      (opt) => opt.label.toLowerCase() === String(answerLabel).toLowerCase()
    );
    if (matchedOpt) {
      for (const aid of matchedOpt.menuju_akr_ids || []) {
        akrIds.add(aid);
      }
    }
  }

  return uniqueSorted([...akrIds]);
}

/**
 * Core deterministic evaluation function.
 *
 * Rules from kb.scoring_rule_deterministic:
 *   W(p) = sum_{akr in AKR_terkonfirmasi} (w_akr_primer if p in akr.prn_primer else 0)
 *                                       + (w_akr_pendukung if p in akr.prn_pendukung else 0)
 *   SkorMentah(m) = sum_{p in P_aktif} W(p) * w_MTD(p, m)
 *   SkorRelatif(m) = SkorMentah(m) / sum(2 * W(p)) * 100%
 *   Tie-breaker: primary_hits_count_desc -> ops_first -> mtd_id_asc
 *
 * Strictly requires confirmedAkrIds (or vrkAnswers yielding AKRs); never jumps GJL -> MTD.
 */
export function evaluateDecision(kb, input = {}) {
  const rule = kb.scoring_rule_deterministic || {};
  const wAkrPrimer = rule.w_akr_primer ?? 2;
  const wAkrPendukung = rule.w_akr_pendukung ?? 1;
  const wMtdPrimer = rule.w_mtd_primer ?? 2;
  const wMtdSekunder = rule.w_mtd_sekunder ?? 1;

  const gjlById = new Map(kb.gejala.map((g) => [g.id, g]));
  const akrById = new Map(kb.akar_masalah.map((a) => [a.id, a]));
  const filById = new Map(kb.filosofi.map((f) => [f.id, f]));
  const prnById = new Map(kb.prinsip.map((p) => [p.id, p]));

  const selectedGjlIds = uniqueSorted(
    (input.selectedGjlIds || []).filter((id) => gjlById.has(id))
  );

  // Combine manual confirmations with VRK-derived AKRs; neither source overrides the other.
  const rawAkrIds = [
    ...(Array.isArray(input.confirmedAkrIds) ? input.confirmedAkrIds : []),
    ...resolveAkrsFromVrkAnswers(kb, input.vrkAnswers || {})
  ];

  const confirmedAkrIds = uniqueSorted(rawAkrIds.filter((id) => akrById.has(id)));
  const confirmedAkrs = confirmedAkrIds.map((id) => akrById.get(id));

  // Guardrail: cannot recommend methods without confirmed AKRs (no direct GJL -> MTD jump)
  if (confirmedAkrs.length === 0) {
    return {
      ready: false,
      guardrail_blocked: true,
      guardrail_reason:
        'Belum ada Akar Masalah (AKR) terkonfirmasi. Selesaikan penelusuran 5 Whys / verifikasi sebelum membuka Filosofi, Prinsip, dan Metode.',
      selected_gjl_ids: selectedGjlIds,
      confirmed_akr_ids: [],
      confirmed_akrs: [],
      fil_ids: [],
      filosofi: [],
      bobot_prinsip_aktif: {},
      prn_primer: [],
      prn_pendukung: [],
      prinsip_detail: { primer: [], pendukung: [] },
      total_weight: 0,
      max_possible_score: 0,
      escalations: [],
      cross_domain_dependencies: [],
      escalation_active: false,
      escalation_summary: {
        has_org: false,
        has_com: false,
        direct_org_akrs: [],
        direct_com_akrs: [],
        ops_dep_org_mtds: [],
        ops_dep_com_mtds: []
      },
      ops_top: [],
      ops_all: [],
      ops_strong: [],
      ops_supporting: [],
      non_ops_top: [],
      non_ops_all: [],
      all_ranked: [],
      readiness_notes: null,
      references: []
    };
  }

  // Step 2 -> Step 3: Aggregate FIL & PRN weights W(p)
  const filIdSet = new Set();
  const prnPrimerSet = new Set();
  const prnPendukungRawSet = new Set();
  const weightMap = new Map();

  for (const akr of confirmedAkrs) {
    for (const fid of akr.fil_ids || []) {
      if (filById.has(fid)) filIdSet.add(fid);
    }
    for (const pid of akr.prn_primer || []) {
      if (!prnById.has(pid)) continue;
      prnPrimerSet.add(pid);
      weightMap.set(pid, (weightMap.get(pid) || 0) + wAkrPrimer);
    }
    for (const pid of akr.prn_pendukung || []) {
      if (!prnById.has(pid)) continue;
      prnPendukungRawSet.add(pid);
      weightMap.set(pid, (weightMap.get(pid) || 0) + wAkrPendukung);
    }
  }

  const activePrnIds = uniqueSorted([...weightMap.keys()]);
  const bobot_prinsip_aktif = {};
  let totalWeight = 0;
  for (const pid of activePrnIds) {
    const w = weightMap.get(pid);
    bobot_prinsip_aktif[pid] = w;
    totalWeight += w;
  }

  const prn_primer = uniqueSorted([...prnPrimerSet]);
  const prn_pendukung = uniqueSorted(
    [...prnPendukungRawSet].filter((pid) => !prnPrimerSet.has(pid))
  );

  // Also include FILs attached to active principles if any missing, preserving AKR order
  const fil_ids = uniqueSorted([...filIdSet]);
  const filosofi = fil_ids.map((fid) => {
    const fil = filById.get(fid);
    return {
      ...fil,
      refs: matchReferencesFromText(kb, fil.rujukan_teks)
    };
  });

  const maxPossibleScore = wMtdPrimer * totalWeight;

  const prinsipDetailPrimer = prn_primer.map((pid) => ({
    ...prnById.get(pid),
    bobot_aktif: bobot_prinsip_aktif[pid],
    status: 'Primer'
  }));
  const prinsipDetailPendukung = prn_pendukung.map((pid) => ({
    ...prnById.get(pid),
    bobot_aktif: bobot_prinsip_aktif[pid],
    status: 'Pendukung'
  }));

  // Step 3 -> Step 4: Score all methods deterministically
  const scoredMethods = kb.metode.map((m) => {
    const mPrimerSet = new Set(m.prn_primer || []);
    const mSekunderSet = new Set(m.prn_sekunder || []);

    const primary_hits = activePrnIds.filter((pid) => mPrimerSet.has(pid));
    const secondary_hits = activePrnIds.filter(
      (pid) => !mPrimerSet.has(pid) && mSekunderSet.has(pid)
    );

    let skor_mentah = 0;
    const matched_principles = [];

    for (const pid of primary_hits) {
      const wP = bobot_prinsip_aktif[pid];
      const contrib = wP * wMtdPrimer;
      skor_mentah += contrib;
      const prnObj = prnById.get(pid);
      matched_principles.push({
        prn_id: pid,
        nama_id: prnObj ? prnObj.nama_id : pid,
        peran_metode: 'Primer',
        bobot_prinsip: wP,
        bobot_metode: wMtdPrimer,
        kontribusi: contrib
      });
    }

    for (const pid of secondary_hits) {
      const wP = bobot_prinsip_aktif[pid];
      const contrib = wP * wMtdSekunder;
      skor_mentah += contrib;
      const prnObj = prnById.get(pid);
      matched_principles.push({
        prn_id: pid,
        nama_id: prnObj ? prnObj.nama_id : pid,
        peran_metode: 'Sekunder',
        bobot_prinsip: wP,
        bobot_metode: wMtdSekunder,
        kontribusi: contrib
      });
    }

    const skor_persen =
      maxPossibleScore > 0
        ? Math.round((skor_mentah / maxPossibleScore) * 1000) / 10
        : 0;

    return {
      mtd_id: m.id,
      nama: m.nama,
      ranah: m.ranah_lci_primer,
      ranah_lci_primer: m.ranah_lci_primer,
      ranah_lci_sekunder: m.ranah_lci_sekunder || [],
      fokus_lapangan: Boolean(m.fokus_lapangan),
      skor_mentah,
      skor_persen,
      primary_hits_count: primary_hits.length,
      primary_hits,
      secondary_hits,
      matched_principles,
      // 8 full attributes preserved from KB
      kajian_literatur: m.kajian_literatur,
      karakteristik: m.karakteristik,
      fitur_utama: m.fitur_utama,
      prn_primer: m.prn_primer,
      prn_sekunder: m.prn_sekunder,
      konteks_kecocokan: m.konteks_kecocokan,
      aktor_kunci: m.aktor_kunci,
      proses_kerja: m.proses_kerja,
      prasyarat_dan_batasan: m.prasyarat_dan_batasan,
      refs: matchReferencesFromText(kb, m.kajian_literatur)
    };
  });

  // Sort using exact deterministic tie-breaker
  scoredMethods.sort((a, b) => {
    if (b.skor_mentah !== a.skor_mentah) return b.skor_mentah - a.skor_mentah;
    if (b.primary_hits_count !== a.primary_hits_count) {
      return b.primary_hits_count - a.primary_hits_count;
    }
    const aOps = a.ranah === 'OPS' ? 0 : 1;
    const bOps = b.ranah === 'OPS' ? 0 : 1;
    if (aOps !== bOps) return aOps - bOps;
    return a.mtd_id.localeCompare(b.mtd_id);
  });

  const ops_all = scoredMethods.filter((m) => m.fokus_lapangan && m.skor_mentah > 0);
  const ops_top = ops_all.slice(0, 5);
  const ops_strong = ops_all.filter((m) => m.skor_persen >= 50);
  const ops_supporting = ops_all.filter((m) => m.skor_persen < 50);

  const non_ops_all = scoredMethods.filter((m) => !m.fokus_lapangan && m.skor_mentah > 0);
  const non_ops_top = non_ops_all.slice(0, 3);

  // LCI Triangle Escalation logic
  const escalations = confirmedAkrs
    .filter((a) => a.ranah_lci !== 'OPS')
    .map((a) => ({
      akr_id: a.id,
      ranah_lci: a.ranah_lci,
      deskripsi_id: a.deskripsi_id
    }));

  const cross_domain_dependencies = ops_top
    .filter((m) =>
      (m.ranah_lci_sekunder || []).some((r) => r === 'ORG' || r === 'COM')
    )
    .map((m) => ({
      mtd_id: m.mtd_id,
      nama: m.nama,
      ranah_lci_sekunder: m.ranah_lci_sekunder.filter((r) => r === 'ORG' || r === 'COM')
    }));

  const direct_org_akrs = escalations.filter((e) => e.ranah_lci === 'ORG');
  const direct_com_akrs = escalations.filter((e) => e.ranah_lci === 'COM');
  const ops_dep_org_mtds = cross_domain_dependencies.filter((d) =>
    d.ranah_lci_sekunder.includes('ORG')
  );
  const ops_dep_com_mtds = cross_domain_dependencies.filter((d) =>
    d.ranah_lci_sekunder.includes('COM')
  );

  const has_org = direct_org_akrs.length > 0 || ops_dep_org_mtds.length > 0;
  const has_com = direct_com_akrs.length > 0 || ops_dep_com_mtds.length > 0;
  const escalation_active = has_org || has_com;

  // Collect all verified primary references relevant to this decision trace
  const sessionRefMap = new Map();
  const addRefs = (refs) => {
    for (const r of refs || []) {
      if (!sessionRefMap.has(r.id)) {
        sessionRefMap.set(r.id, r);
      }
    }
  };

  for (const gid of selectedGjlIds) {
    const g = gjlById.get(gid);
    if (g) addRefs(matchReferencesFromText(kb, g.rujukan_gejala));
  }
  for (const akr of confirmedAkrs) {
    addRefs(matchReferencesFromText(kb, akr.rujukan_teks));
  }
  for (const fil of filosofi) {
    addRefs(fil.refs);
  }
  for (const m of ops_top) {
    addRefs(m.refs);
  }
  if (escalation_active) {
    for (const m of non_ops_top) {
      addRefs(m.refs);
    }
  }
  // Include 5 Whys foundational methodology references when 5 Whys is used or by default
  const refById = new Map(kb.referensi.map((r) => [r.id, r]));
  for (const rid of kb.five_whys_methodology_refs || []) {
    const r = refById.get(rid);
    if (r) {
      addRefs([{ ...r, resolved_url: normalizeUrlForDisplay(r) }]);
    }
  }

  const references = [...sessionRefMap.values()].sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const readiness_notes = buildReadinessNotes(ops_top, ops_all);

  return {
    ready: true,
    guardrail_blocked: false,
    guardrail_reason: '',
    selected_gjl_ids: selectedGjlIds,
    confirmed_akr_ids: confirmedAkrIds,
    confirmed_akrs: confirmedAkrs,
    fil_ids,
    filosofi,
    bobot_prinsip_aktif,
    prn_primer,
    prn_pendukung,
    prinsip_detail: {
      primer: prinsipDetailPrimer,
      pendukung: prinsipDetailPendukung
    },
    total_weight: totalWeight,
    max_possible_score: maxPossibleScore,
    escalations,
    cross_domain_dependencies,
    escalation_active,
    escalation_summary: {
      has_org,
      has_com,
      direct_org_akrs,
      direct_com_akrs,
      ops_dep_org_mtds,
      ops_dep_com_mtds
    },
    ops_top,
    ops_all,
    ops_strong,
    ops_supporting,
    non_ops_top,
    non_ops_all,
    all_ranked: scoredMethods,
    readiness_notes,
    references
  };
}
