import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  getKnowledgeBaseSummary,
  getGejalaGrouped,
  resolveAkrsFromVrkAnswers,
  evaluateDecision
} from '../src/engine.js';
import {
  generateDecisionTraceJson,
  generateDecisionTraceMarkdown
} from '../src/report.js';

const kb = JSON.parse(
  readFileSync(new URL('../data/knowledge-base.json', import.meta.url), 'utf8')
);

test('Knowledge base integrity matches locked entity counts and scoring rule', () => {
  const summary = getKnowledgeBaseSummary(kb);
  assert.equal(summary.counts.filosofi, 3);
  assert.equal(summary.counts.prinsip, 16);
  assert.equal(summary.counts.gejala, 12);
  assert.equal(summary.counts.verifikasi, 27);
  assert.equal(summary.counts.akar_masalah, 20);
  assert.equal(summary.counts.metode, 21);
  assert.equal(summary.counts.metode_ops, 16);
  assert.equal(summary.counts.metode_org, 3);
  assert.equal(summary.counts.metode_com, 2);
  assert.equal(summary.counts.referensi, 54);

  assert.equal(kb.scoring_rule_deterministic.w_akr_primer, 2);
  assert.equal(kb.scoring_rule_deterministic.w_akr_pendukung, 1);
  assert.equal(kb.scoring_rule_deterministic.w_mtd_primer, 2);
  assert.equal(kb.scoring_rule_deterministic.w_mtd_sekunder, 1);

  const groups = getGejalaGrouped(kb);
  assert.equal(groups.length, 4);
  assert.deepEqual(kb.five_whys_methodology_refs, [
    'REF-009',
    'REF-010',
    'REF-052',
    'REF-053',
    'REF-054'
  ]);
});

test('Anti-jump guardrail: engine refuses to recommend methods directly from GJL without AKR', () => {
  const res = evaluateDecision(kb, {
    selectedGjlIds: ['GJL-01', 'GJL-02'],
    confirmedAkrIds: []
  });
  assert.equal(res.ready, false);
  assert.equal(res.guardrail_blocked, true);
  assert.equal(res.ops_top.length, 0);
  assert.equal(res.non_ops_top.length, 0);
});

for (let i = 0; i < kb.uji_telusur_skenario.length; i += 1) {
  const scenario = kb.uji_telusur_skenario[i];

  test(`Golden Unit Test #${i + 1}: ${scenario.title}`, () => {
    const res = evaluateDecision(kb, {
      selectedGjlIds: scenario.gjls,
      confirmedAkrIds: scenario.akrs
    });

    assert.equal(res.ready, true);
    assert.deepEqual(res.bobot_prinsip_aktif, scenario.bobot_prinsip_aktif);
    assert.deepEqual(res.prn_primer, scenario.prn_primer);
    assert.deepEqual(res.prn_pendukung, scenario.prn_pendukung);

    // Verify escalations (ORG/COM AKRs)
    const actualEscalations = res.escalations.map((e) => ({
      akr_id: e.akr_id,
      ranah_lci: e.ranah_lci
    }));
    assert.deepEqual(actualEscalations, scenario.escalations);

    // Verify OPS top 5 ranking, scores, percentages, primary/secondary hits
    assert.equal(res.ops_top.length, scenario.ops_top.length);
    for (let j = 0; j < scenario.ops_top.length; j += 1) {
      const exp = scenario.ops_top[j];
      const act = res.ops_top[j];
      assert.equal(act.mtd_id, exp.mtd_id, `OPS rank ${j + 1} mtd_id mismatch`);
      assert.equal(act.nama, exp.nama);
      assert.equal(act.ranah, exp.ranah);
      assert.equal(act.skor_mentah, exp.skor_mentah, `${exp.mtd_id} skor_mentah mismatch`);
      assert.equal(act.skor_persen, exp.skor_persen, `${exp.mtd_id} skor_persen mismatch`);
      assert.equal(act.primary_hits_count, exp.primary_hits_count);
      assert.deepEqual(act.primary_hits, exp.primary_hits);
      assert.deepEqual(act.secondary_hits, exp.secondary_hits);
    }

    // Verify Non-OPS (ORG/COM) top 3 ranking, scores, percentages, hits
    assert.equal(res.non_ops_top.length, scenario.non_ops_top.length);
    for (let j = 0; j < scenario.non_ops_top.length; j += 1) {
      const exp = scenario.non_ops_top[j];
      const act = res.non_ops_top[j];
      assert.equal(act.mtd_id, exp.mtd_id, `Non-OPS rank ${j + 1} mtd_id mismatch`);
      assert.equal(act.ranah, exp.ranah);
      assert.equal(act.skor_mentah, exp.skor_mentah);
      assert.equal(act.skor_persen, exp.skor_persen);
      assert.equal(act.primary_hits_count, exp.primary_hits_count);
      assert.deepEqual(act.primary_hits, exp.primary_hits);
      assert.deepEqual(act.secondary_hits, exp.secondary_hits);
    }

    // Verify escalation panel triggers properly when ORG/COM AKR exists
    if (scenario.escalations.length > 0) {
      assert.equal(res.escalation_active, true);
    }
  });
}

test('VRK deterministic resolution maps Yes answers accurately to AKRs', () => {
  const akrs = resolveAkrsFromVrkAnswers(kb, {
    'VRK-07a': 'Ya',
    'VRK-07b': 'Ya',
    'VRK-08a': 'Ya',
    'VRK-08b': 'Tidak'
  });
  assert.deepEqual(akrs, ['AKR-10', 'AKR-11', 'AKR-12', 'AKR-20']);
});

test('Decision Trace Report (Markdown & JSON) captures full GJL -> 5 Whys -> AKR -> FIL/PRN -> MTD -> REF chain', () => {
  const scenario = kb.uji_telusur_skenario[2]; // Skenario 3 with COM escalation
  const evaluation = evaluateDecision(kb, {
    selectedGjlIds: scenario.gjls,
    confirmedAkrIds: scenario.akrs
  });
  const session = {
    projectContext: 'Proyek Gedung Perkantoran Padat Lahan',
    freeTextSymptom: 'Material menumpuk dan pengiriman pemasok tidak sinkron.',
    fiveWhysMode: 'guided',
    fiveWhys: [
      { step: 1, question: 'Mengapa material menumpuk?', answer: 'Pemasok mengirim lot besar sekaligus.' },
      { step: 2, question: 'Mengapa dikirim lot besar?', answer: 'Pengadaan mengejar diskon harga satuan.' },
      { step: 3, question: 'Mengapa tidak ikut jadwal zona?', answer: 'Tidak ada sinyal tarik dari jadwal lapangan.' }
    ],
    vrkAnswers: { 'VRK-07a': 'Ya', 'VRK-07b': 'Ya', 'VRK-08a': 'Ya' },
    aiUsed: false,
    aiNarrative: null
  };

  const traceJson = generateDecisionTraceJson(session, evaluation, kb);
  assert.equal(traceJson.trace.langkah_1_gejala.length, 2);
  assert.equal(traceJson.trace.langkah_2_five_whys.rantai_whys.length, 3);
  assert.equal(traceJson.trace.langkah_2_five_whys.akar_masalah_terkonfirmasi.length, 4);
  assert.equal(traceJson.trace.langkah_4_rekomendasi.eskalasi_segitiga_lci.aktif, true);
  assert.ok(traceJson.trace.rujukan_primer.some((r) => r.id === 'REF-053'));

  const traceMd = generateDecisionTraceMarkdown(session, evaluation, kb);
  assert.match(traceMd, /GJL-07/);
  assert.match(traceMd, /Why 1:/);
  assert.match(traceMd, /Why 3:/);
  assert.match(traceMd, /AKR-20/);
  assert.match(traceMd, /FIL-01/);
  assert.match(traceMd, /PRN-09/);
  assert.match(traceMd, /MTD-04/);
  assert.match(traceMd, /MTD-07/);
  assert.match(traceMd, /REF-052/);
});

test('Six diverse Indonesian construction symptom scenarios produce consistent, non-empty, well-explained results', () => {
  const scenarios = [
    {
      name: '1. Jadwal mingguan meleset & making-do (Kelompok A)',
      gjls: ['GJL-01', 'GJL-02'],
      vrkAnswers: { 'VRK-01a': 'Ya', 'VRK-02a': 'Ya' },
      expectMethodInTop5: 'MTD-01',
      expectEscalation: false
    },
    {
      name: '2. Trade stacking & WIP menumpuk di rusun repetitif (Kelompok A+B)',
      gjls: ['GJL-03', 'GJL-04'],
      vrkAnswers: { 'VRK-03a': 'Ya', 'VRK-04a': 'Ya' },
      expectMethodInTop5: 'MTD-02',
      expectEscalation: false
    },
    {
      name: '3. Alat berat mengantre & bottleneck kapasitas (Kelompok B)',
      gjls: ['GJL-05'],
      vrkAnswers: { 'VRK-05a': 'Ya', 'VRK-05c': 'Ya' },
      expectMethodInTop5: 'MTD-02',
      expectEscalation: false
    },
    {
      name: '4. Material menumpuk, pasokan tak sinkron, pengadaan harga terendah (Kelompok C + COM)',
      gjls: ['GJL-07', 'GJL-08'],
      vrkAnswers: { 'VRK-07a': 'Ya', 'VRK-07b': 'Ya', 'VRK-08a': 'Ya' },
      expectMethodInTop5: 'MTD-07',
      expectEscalation: true
    },
    {
      name: '5. Pekerja cari alat/material & revisi gambar telat (Kelompok C + ORG)',
      gjls: ['GJL-09'],
      vrkAnswers: { 'VRK-09a': 'Ya', 'VRK-09b': 'Ya' },
      expectMethodInTop5: 'MTD-05',
      expectEscalation: true
    },
    {
      name: '6. Masalah lapangan berulang & budaya menyalahkan (Kelompok D + ORG)',
      gjls: ['GJL-11'],
      vrkAnswers: { 'VRK-11a': 'Ya', 'VRK-11b': 'Ya' },
      expectMethodInTop5: 'MTD-12',
      expectEscalation: true
    }
  ];

  for (const sc of scenarios) {
    const first = evaluateDecision(kb, {
      selectedGjlIds: sc.gjls,
      vrkAnswers: sc.vrkAnswers
    });
    const second = evaluateDecision(kb, {
      selectedGjlIds: sc.gjls,
      vrkAnswers: sc.vrkAnswers
    });

    assert.equal(first.ready, true, `${sc.name} should be ready`);
    assert.deepEqual(first, second, `${sc.name} must be strictly deterministic across runs`);
    assert.ok(first.confirmed_akr_ids.length >= 1, `${sc.name} must confirm >= 1 AKR`);
    assert.ok(first.filosofi.length >= 1, `${sc.name} must activate >= 1 FIL`);
    assert.ok(first.prn_primer.length >= 1, `${sc.name} must activate >= 1 primary PRN`);
    assert.ok(first.ops_top.length >= 3, `${sc.name} must recommend >= 3 OPS methods`);
    assert.ok(first.references.length >= 3, `${sc.name} must include primary references`);
    assert.ok(
      first.ops_top.some((m) => m.mtd_id === sc.expectMethodInTop5),
      `${sc.name} should include ${sc.expectMethodInTop5} in top 5 OPS`
    );
    if (sc.expectEscalation) {
      assert.equal(first.escalation_active, true, `${sc.name} should trigger LCI escalation`);
      assert.ok(first.escalations.length >= 1, `${sc.name} should have ORG/COM AKR escalation`);
    }

    for (const m of first.ops_top) {
      assert.ok(m.skor_mentah > 0 && m.skor_persen > 0, `${m.mtd_id} must have positive score`);
      assert.ok(m.matched_principles.length > 0, `${m.mtd_id} must explain matched principles`);
      assert.ok(m.karakteristik.trim().length > 20, `${m.mtd_id} must have clear karakteristik`);
      assert.ok(m.proses_kerja.trim().length > 20, `${m.mtd_id} must have clear proses_kerja`);
      assert.ok(m.prasyarat_dan_batasan.trim().length > 20, `${m.mtd_id} must have clear prasyarat`);
    }
  }
});

test('Every single GJL (01..12) and AKR (01..20) resolves to non-empty OPS recommendations with explanations', () => {
  for (const g of kb.gejala) {
    const vrks = kb.verifikasi.filter((v) => v.gjl_id === g.id);
    assert.ok(vrks.length >= 1, `${g.id} must have VRK questions`);
    const vrkAnswers = Object.fromEntries(vrks.map((v) => [v.id, 'Ya']));
    const res = evaluateDecision(kb, { selectedGjlIds: [g.id], vrkAnswers });
    assert.equal(res.ready, true, `${g.id} must resolve to ready evaluation`);
    assert.ok(res.ops_top.length >= 3, `${g.id} must produce >= 3 OPS methods`);
  }

  for (const a of kb.akar_masalah) {
    const res = evaluateDecision(kb, { selectedGjlIds: a.gjl_ids, confirmedAkrIds: [a.id] });
    assert.equal(res.ready, true, `${a.id} must resolve to ready evaluation`);
    assert.ok(res.ops_top.length >= 3, `${a.id} must produce >= 3 OPS methods`);
    assert.ok(res.filosofi.length >= 1, `${a.id} must link to >= 1 philosophy`);
    assert.ok(res.prn_primer.length >= 1, `${a.id} must link to >= 1 primary principle`);
  }
});
