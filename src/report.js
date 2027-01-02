/**
 * Decision Trace Report Generators (Markdown & JSON) + Safe Inline Markdown Formatter.
 * Captures full scientific audit chain:
 *   GJL -> Why 0..5 -> VRK -> AKR -> FIL -> PRN -> MTD (OPS + ORG/COM) -> REF
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safely render lightweight inline markdown (*italic*, **bold**, `code`) from KB strings.
 */
export function formatInlineMarkdown(text) {
  let html = escapeHtml(text);
  // Code spans first
  html = html.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  // Bold (**...**)
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic (*...*)
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return html;
}

export function stripMarkdownFormatting(text) {
  return String(text ?? '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

function formatWibTimestamp(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(date);
    const get = (type) => parts.find((p) => p.type === type)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} WIB`;
  } catch {
    return date.toISOString();
  }
}

export function generateDecisionTraceJson(session, evaluation, kb) {
  const gjlById = new Map(kb.gejala.map((g) => [g.id, g]));
  const vrkById = new Map(kb.verifikasi.map((v) => [v.id, v]));

  const selectedGjls = (evaluation.selected_gjl_ids || []).map((id) => {
    const g = gjlById.get(id);
    return g ? { id: g.id, kelompok: g.kelompok, nama_id: g.nama_id } : { id };
  });

  const vrkList = Object.entries(session.vrkAnswers || {}).map(([id, jawaban]) => {
    const v = vrkById.get(id);
    return {
      id,
      gjl_id: v?.gjl_id || '',
      pertanyaan_id: v?.pertanyaan_id || '',
      jawaban
    };
  });

  const fiveWhysEntries = (session.fiveWhys || [])
    .filter((w) => (w.question && w.question.trim()) || (w.answer && w.answer.trim()))
    .map((w, idx) => ({
      step: w.step || idx + 1,
      question: (w.question || '').trim(),
      answer: (w.answer || '').trim()
    }));

  return {
    report_version: '1.2',
    schema_version: kb.schema_version,
    generated_at: formatWibTimestamp(new Date()),
    mode: session.aiUsed
      ? `Deterministik + AI Minimal (${session.aiModel || 'gemini-3.5-flash-lite'})`
      : 'Deterministik Murni (100% Tanpa AI)',
    konteks_proyek: (session.projectContext || '').trim() || 'Tidak disebutkan',
    keluhan_bebas: (session.freeTextSymptom || '').trim() || '',
    trace: {
      langkah_1_gejala: selectedGjls,
      langkah_2_five_whys: {
        mode: session.fiveWhysMode || 'guided',
        why_0_gejala: selectedGjls.map((g) => `${g.id} — ${g.nama_id || ''}`),
        rantai_whys: fiveWhysEntries,
        verifikasi_vrk: vrkList,
        akar_masalah_terkonfirmasi: (evaluation.confirmed_akrs || []).map((a) => ({
          id: a.id,
          ranah_lci: a.ranah_lci,
          deskripsi_id: a.deskripsi_id
        }))
      },
      langkah_3_filosofi_dan_prinsip: {
        filosofi: (evaluation.filosofi || []).map((f) => ({
          id: f.id,
          nama: f.nama,
          ringkasan: f.ringkasan
        })),
        prinsip_primer: evaluation.prinsip_detail?.primer || [],
        prinsip_pendukung: evaluation.prinsip_detail?.pendukung || [],
        bobot_prinsip_aktif: evaluation.bobot_prinsip_aktif || {}
      },
      langkah_4_rekomendasi: {
        scoring_formula: kb.scoring_rule_deterministic?.formula || '',
        max_possible_score: evaluation.max_possible_score,
        ops_multi_metode: (evaluation.ops_top || []).map((m, idx) => ({
          peringkat: idx + 1,
          mtd_id: m.mtd_id,
          nama: m.nama,
          ranah: m.ranah,
          skor_mentah: m.skor_mentah,
          skor_persen: m.skor_persen,
          primary_hits: m.primary_hits,
          secondary_hits: m.secondary_hits,
          prasyarat_dan_batasan: m.prasyarat_dan_batasan
        })),
        catatan_kesiapan: evaluation.readiness_notes || null,
        eskalasi_segitiga_lci: {
          aktif: evaluation.escalation_active,
          akar_masalah_lintas_ranah: evaluation.escalations || [],
          ketergantungan_metode_ops: evaluation.cross_domain_dependencies || [],
          metode_org_com: (evaluation.non_ops_top || []).map((m, idx) => ({
            peringkat: idx + 1,
            mtd_id: m.mtd_id,
            nama: m.nama,
            ranah: m.ranah,
            skor_mentah: m.skor_mentah,
            skor_persen: m.skor_persen,
            primary_hits: m.primary_hits,
            secondary_hits: m.secondary_hits
          }))
        },
        ringkasan_naratif_ai: session.aiNarrative || null
      },
      rujukan_primer: (evaluation.references || []).map((r) => ({
        id: r.id,
        sitasi_apa: r.sitasi_apa,
        url_atau_doi: r.resolved_url || r.doi_atau_url || '',
        isbn: r.isbn || '',
        ...(r.duplicate_of ? { duplicate_of: r.duplicate_of } : {})
      }))
    }
  };
}

export function generateDecisionTraceMarkdown(session, evaluation, kb) {
  const data = generateDecisionTraceJson(session, evaluation, kb);
  const t = data.trace;
  const lines = [];

  lines.push(`# Laporan Jejak Keputusan — LC Method Selector (${kb.schema_version})`);
  lines.push(`- **Tanggal Sesi:** ${data.generated_at}`);
  lines.push(`- **Mode:** ${data.mode}`);
  lines.push(`- **Konteks Proyek:** ${data.konteks_proyek}`);
  if (data.keluhan_bebas) {
    lines.push(`- **Catatan Keluhan Awal:** ${data.keluhan_bebas}`);
  }
  lines.push('');

  lines.push('## 1. Gejala, Penelusuran 5 Whys, & Verifikasi Diagnostik (GJL → Why 1..5 → AKR)');
  lines.push('### Gejala Lapangan Terpilih (`GJL`)');
  if (t.langkah_1_gejala.length > 0) {
    for (const g of t.langkah_1_gejala) {
      lines.push(`- **${g.id}:** ${g.nama_id} _(${g.kelompok})_`);
    }
  } else {
    lines.push('- *(Tidak ada gejala GJL dipilih — langsung memilih AKR)*');
  }
  lines.push('');

  lines.push('### Jejak Penelusuran 5 Whys (Why 0 → Why N → AKR)');
  if (t.langkah_1_gejala.length > 0) {
    lines.push(
      `- **Why 0 (Gejala Lapangan):** ${t.langkah_1_gejala.map((g) => `${g.id} — ${stripMarkdownFormatting(g.nama_id)}`).join('; ')}`
    );
  }
  if (t.langkah_2_five_whys.rantai_whys.length > 0) {
    for (const w of t.langkah_2_five_whys.rantai_whys) {
      lines.push(
        `- **Why ${w.step}:** ${w.question || '(Pertanyaan penggalian)'} → **Jawaban:** ${w.answer || '(Belum diisi)'}`
      );
    }
  } else {
    lines.push('- *(Penggalian 5 Whys dilakukan langsung lewat pemantik verifikasi `VRK` / pemilihan `AKR`)*');
  }
  lines.push('');

  if (t.langkah_2_five_whys.verifikasi_vrk.length > 0) {
    lines.push('### Jawaban Pemantik Verifikasi (`VRK`)');
    for (const v of t.langkah_2_five_whys.verifikasi_vrk) {
      lines.push(`- **${v.id}** (${v.gjl_id}): ${v.pertanyaan_id} → **${v.jawaban}**`);
    }
    lines.push('');
  }

  lines.push('### Akar Masalah Terkonfirmasi (`AKR`)');
  for (const a of t.langkah_2_five_whys.akar_masalah_terkonfirmasi) {
    lines.push(`- **${a.id} [\`${a.ranah_lci}\`]:** ${a.deskripsi_id}`);
  }
  lines.push('');

  lines.push('## 2. Landasan Filosofi & Prinsip Konstruksi Ramping (FIL → PRN)');
  lines.push('### Filosofi Induk (`FIL`)');
  for (const f of t.langkah_3_filosofi_dan_prinsip.filosofi) {
    lines.push(`- **${f.id} — ${f.nama}:** ${f.ringkasan}`);
  }
  lines.push('');

  lines.push('### Prinsip Primer (`W_AKR = 2`)');
  for (const p of t.langkah_3_filosofi_dan_prinsip.prinsip_primer) {
    lines.push(`- **${p.id}** (${p.nama_id} / *${p.nama_en}*) — Bobot Kumulatif: \`${p.bobot_aktif}\``);
  }
  lines.push('');

  lines.push('### Prinsip Pendukung (`W_AKR = 1`)');
  if (t.langkah_3_filosofi_dan_prinsip.prinsip_pendukung.length > 0) {
    for (const p of t.langkah_3_filosofi_dan_prinsip.prinsip_pendukung) {
      lines.push(`- **${p.id}** (${p.nama_id} / *${p.nama_en}*) — Bobot Kumulatif: \`${p.bobot_aktif}\``);
    }
  } else {
    lines.push('- *(Seluruh prinsip aktif berstatus Prinsip Primer)*');
  }
  lines.push('');

  lines.push('## 3. Kandidat Multi-Metode Operasi Lapangan (`OPS`)');
  lines.push(`> Rumus Deterministik: \`${t.langkah_4_rekomendasi.scoring_formula}\` (Skor Maksimal Teoretis = \`${t.langkah_4_rekomendasi.max_possible_score}\`)`);
  lines.push('');
  lines.push('| Peringkat | Kode & Metode | Skor | Prinsip Primer Cocok | Prinsip Sekunder Cocok | Prasyarat Keras & Batasan |');
  lines.push('|---|---|---|---|---|---|');
  for (const m of t.langkah_4_rekomendasi.ops_multi_metode) {
    const cleanPrasyarat = stripMarkdownFormatting(m.prasyarat_dan_batasan).replace(/\|/g, '/');
    lines.push(
      `| #${m.peringkat} | **${m.mtd_id}** — ${m.nama} | **${m.skor_persen.toFixed(1)}%** (${m.skor_mentah}) | ${m.primary_hits.join(', ') || '-'} | ${m.secondary_hits.join(', ') || '-'} | ${cleanPrasyarat} |`
    );
  }
  lines.push('');

  if (t.langkah_4_rekomendasi.catatan_kesiapan) {
    const ck = t.langkah_4_rekomendasi.catatan_kesiapan;
    lines.push('### Catatan Kesiapan Implementasi (Kontraktor Menengah)');
    for (const item of ck.items || []) {
      lines.push(`- ${item.catatan}`);
    }
    if (ck.saran_alternatif) {
      lines.push(`- ${ck.saran_alternatif}`);
    }
    lines.push('');
  }

  lines.push('## 4. Catatan Eskalasi Segitiga LCI (`ORG` / `COM`)');
  const esk = t.langkah_4_rekomendasi.eskalasi_segitiga_lci;
  if (!esk.aktif) {
    lines.push('Tidak ada eskalasi lintas ranah (`ORG` / `COM`) yang terpicu pada sesi ini.');
  } else {
    if (esk.akar_masalah_lintas_ranah.length > 0) {
      lines.push('### Akar Masalah Lintas Ranah Terverifikasi');
      for (const e of esk.akar_masalah_lintas_ranah) {
        lines.push(`- **${e.akr_id} [\`${e.ranah_lci}\`]:** ${e.deskripsi_id}`);
      }
      lines.push('');
    }
    if (esk.ketergantungan_metode_ops.length > 0) {
      lines.push('### Ketergantungan Lintas Ranah pada Metode `OPS` Teratas');
      for (const d of esk.ketergantungan_metode_ops) {
        lines.push(`- **${d.mtd_id} (${d.nama})** memerlukan dukungan ranah: \`${d.ranah_lci_sekunder.join(', ')}\``);
      }
      lines.push('');
    }
    if (esk.metode_org_com.length > 0) {
      lines.push('### Kandidat Metode Pendukung Ranah Organisasi & Komersial (`ORG` / `COM`)');
      for (const m of esk.metode_org_com) {
        lines.push(
          `- **${m.mtd_id} [\`${m.ranah}\`] — ${m.nama}:** ${m.skor_persen.toFixed(1)}% (Skor ${m.skor_mentah}; Primer: ${m.primary_hits.join(', ') || '-'})`
        );
      }
    }
  }
  lines.push('');

  if (t.langkah_4_rekomendasi.ringkasan_naratif_ai) {
    const ai = t.langkah_4_rekomendasi.ringkasan_naratif_ai;
    lines.push('## 5. Ringkasan Naratif AI Asisten (Strictly Grounded)');
    lines.push(`- **Ringkasan Eksekutif:** ${ai.ringkasan_eksekutif}`);
    lines.push(`- **Alasan Kombinasi Metode:** ${ai.alasan_kombinasi_metode}`);
    if (Array.isArray(ai.langkah_awal_disarankan) && ai.langkah_awal_disarankan.length > 0) {
      lines.push('- **Langkah Awal Disarankan:**');
      for (const step of ai.langkah_awal_disarankan) {
        lines.push(`  1. ${step}`);
      }
    }
    if (ai.catatan_eskalasi_lci) {
      lines.push(`- **Catatan Eskalasi LCI:** ${ai.catatan_eskalasi_lci}`);
    }
    lines.push('');
  }

  lines.push(`## ${t.langkah_4_rekomendasi.ringkasan_naratif_ai ? '6' : '5'}. Rujukan Literatur Primer Terverifikasi (\`REF\`)`);
  for (const r of t.rujukan_primer) {
    const extra = [r.url_atau_doi, r.isbn].filter(Boolean).join(' | ');
    lines.push(`- **${r.id}:** ${r.sitasi_apa}${extra && !r.sitasi_apa.includes(extra) ? ` (${extra})` : ''}`);
  }
  lines.push('');

  return lines.join('\n');
}
