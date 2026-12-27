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
