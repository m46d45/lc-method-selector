import kb from '../data/knowledge-base.json';
import {
  getKnowledgeBaseSummary,
  getGejalaGrouped,
  getVerifikasiForGejala,
  getCandidateAkrsForGejala,
  resolveAkrsFromVrkAnswers,
  evaluateDecision
} from './engine.js';
import {
  escapeHtml,
  formatInlineMarkdown,
  stripMarkdownFormatting,
  generateDecisionTraceJson,
  generateDecisionTraceMarkdown
} from './report.js';
import {
  formatCount,
  loadUsageStats,
  incrementAnalysisCountOnce,
  createAnalysisKey
} from './usageStats.js';

const MAX_FREE_TEXT = 600;
const CLIENT_PROBE_TIMEOUT_MS = 5000;
const CLIENT_AI_TIMEOUT_MS = 10000;

const DEFAULT_GUIDED_WHY_QUESTIONS = [
  'Mengapa gejala lapangan tersebut dapat terjadi pada pelaksanaan aktual?',
  'Mengapa kondisi atau hambatan pada jawaban Why 1 bisa terjadi dalam sistem/proses kerja kita?',
  'Mengapa mekanisme perencanaan, standar kerja, informasi, atau koordinasi belum mencegah hal tersebut?',
  'Mengapa celah sistemik tersebut terus berulang dari minggu ke minggu?',
  'Apa akar proses, organisasi, atau kontrak paling mendasar di balik rantai sebab tersebut?'
];

const kbSummary = getKnowledgeBaseSummary(kb);
const gjlGroups = getGejalaGrouped(kb);
const gjlById = new Map(kb.gejala.map((g) => [g.id, g]));
const akrById = new Map(kb.akar_masalah.map((a) => [a.id, a]));
const prnById = new Map(kb.prinsip.map((p) => [p.id, p]));

const state = {
  currentStep: 1,
  hasVisitedStep3: false,
  projectContext: '',
  freeTextSymptom: '',
  selectedGjlIds: [],
  aiAvailable: null,
  aiUsed: false,
  loadingAction: null,
  aiBanner: null,
  aiIntakeResult: null,

  // Step 2: 5 Whys & VRK
  fiveWhysMode: 'guided', // 'guided' | 'interactive'
  fiveWhys: [
    { step: 1, question: DEFAULT_GUIDED_WHY_QUESTIONS[0], answer: '', hint: '' },
    { step: 2, question: DEFAULT_GUIDED_WHY_QUESTIONS[1], answer: '', hint: '' },
    { step: 3, question: DEFAULT_GUIDED_WHY_QUESTIONS[2], answer: '', hint: '' }
  ],
  interactiveWhys: [],
  interactiveCurrentQuestion:
    'Mengapa gejala lapangan yang Anda pilih tersebut terjadi pada kondisi proyek saat ini?',
  interactiveHint:
    'Arahkan jawaban pada alur kerja, kesiapan prasyarat, informasi, atau koordinasi—bukan menyalahkan individu.',
  interactiveDraftAnswer: '',
  interactiveCanStopEarly: false,
  interactiveEarlyStopReason: '',
  vrkAnswers: {},
  vrkClarifications: {},
  confirmedAkrIds: [],
  aiAkrSuggestions: null,
  showAllAkrs: false,

  // Step 4: Recommendations & AI Narrative
  showAllOpsMethods: false,
  aiNarrative: null,
  selectedDemoIndex: '',
  toastMessage: ''
};

const usageStats = {
  visits: null,
  analyses: null
};

const countedAnalysisKeysInPage = new Set();

let toastTimer = null;

function updateToastDom() {
  const app = document.getElementById('app');
  if (!app) return;
  let toastEl = app.querySelector('.toast');
  if (!state.toastMessage) {
    if (toastEl) toastEl.remove();
    return;
  }
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    toastEl.setAttribute('aria-atomic', 'true');
    app.appendChild(toastEl);
  }
  toastEl.textContent = state.toastMessage;
}

function updateUsageStatsDom() {
  const el = document.querySelector('.usage-stats');
  if (!el) return;
  el.textContent = `Pengunjung: ${formatCount(usageStats.visits)} · Analisis selesai: ${formatCount(usageStats.analyses)}`;
}

function updateAiStatusPillDom() {
  const pill = document.getElementById('aiStatusPill');
  if (!pill) return;
  const aiStatusText =
    state.aiAvailable === true
      ? 'AI Asisten Minimal: Opsional (Siap)'
      : 'AI Asisten Minimal: Opsional (Terkunci pada Basis Pengetahuan)';
  pill.className = state.aiAvailable === true ? 'mode-pill mode-pill--ai-ready' : 'mode-pill';
  pill.innerHTML = `<span class="dot" aria-hidden="true"></span>${escapeHtml(aiStatusText)}`;
}

function showToast(msg) {
  state.toastMessage = msg;
  updateToastDom();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toastMessage = '';
    updateToastDom();
  }, 3200);
}

function getActiveWhysForReport() {
  return state.fiveWhysMode === 'interactive' && state.interactiveWhys.length > 0
    ? state.interactiveWhys
    : state.fiveWhys;
}

function getCurrentEvaluation() {
  return evaluateDecision(kb, {
    selectedGjlIds: state.selectedGjlIds,
    confirmedAkrIds: state.confirmedAkrIds,
    vrkAnswers: state.vrkAnswers,
    fiveWhys: getActiveWhysForReport()
  });
}

async function probeAiStatus() {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), CLIENT_PROBE_TIMEOUT_MS) : null;
  try {
    const res = await fetch('./api/ai-assist', {
      method: 'GET',
      signal: controller ? controller.signal : undefined
    });
    if (!res.ok) {
      state.aiAvailable = false;
      updateAiStatusPillDom();
      return;
    }
    const data = await res.json();
    state.aiAvailable = Boolean(data && data.ai_available);
  } catch {
    state.aiAvailable = false;
  } finally {
    if (timer) clearTimeout(timer);
  }
  updateAiStatusPillDom();
}

async function callAiAssist(action, payload) {
  state.loadingAction = action;
  state.aiBanner = null;
  render();

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), CLIENT_AI_TIMEOUT_MS) : null;

  try {
    const res = await fetch('./api/ai-assist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify({ action, payload })
    });
    const data = await res.json().catch(() => null);

    if (!data || !data.ok) {
      const code = data?.code || 'ai_unavailable';
      if (code === 'ai_unavailable') {
        state.aiAvailable = false;
      }
      state.aiBanner = {
        step: state.currentStep,
        type: 'warn',
        message:
          data?.message ||
          'Layanan AI asisten sementara tidak tersedia. Seluruh alur terpandu deterministik dan perhitungan rekomendasi tetap berjalan penuh tanpa hambatan.'
      };
      return null;
    }

    state.aiAvailable = true;
    state.aiUsed = true;
    return data.data;
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    if (!isTimeout) {
      state.aiAvailable = false;
    }
    state.aiBanner = {
      step: state.currentStep,
      type: 'warn',
      message: isTimeout
        ? 'Permintaan ke AI asisten melebihi batas waktu. Seluruh alur terpandu deterministik dan perhitungan rekomendasi tetap berjalan penuh tanpa hambatan.'
        : 'Layanan AI asisten sementara tidak tersedia. Seluruh alur terpandu deterministik dan perhitungan rekomendasi tetap berjalan penuh tanpa hambatan.'
    };
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    state.loadingAction = null;
    render();
  }
}

function resetSession() {
  state.currentStep = 1;
  state.hasVisitedStep3 = false;
  state.projectContext = '';
  state.freeTextSymptom = '';
  state.selectedGjlIds = [];
  state.aiUsed = false;
  state.loadingAction = null;
  state.aiBanner = null;
  state.aiIntakeResult = null;
  state.fiveWhysMode = 'guided';
  state.fiveWhys = [
    { step: 1, question: DEFAULT_GUIDED_WHY_QUESTIONS[0], answer: '', hint: '' },
    { step: 2, question: DEFAULT_GUIDED_WHY_QUESTIONS[1], answer: '', hint: '' },
    { step: 3, question: DEFAULT_GUIDED_WHY_QUESTIONS[2], answer: '', hint: '' }
  ];
  state.interactiveWhys = [];
  state.interactiveCurrentQuestion =
    'Mengapa gejala lapangan yang Anda pilih tersebut terjadi pada kondisi proyek saat ini?';
  state.interactiveDraftAnswer = '';
  state.interactiveCanStopEarly = false;
  state.interactiveEarlyStopReason = '';
  state.vrkAnswers = {};
  state.vrkClarifications = {};
  state.confirmedAkrIds = [];
  state.aiAkrSuggestions = null;
  state.showAllAkrs = false;
  state.showAllOpsMethods = false;
  state.aiNarrative = null;
  state.selectedDemoIndex = '';
  render();
  showToast('Sesi telah direset ke kondisi awal.');
}

function loadDemoScenario(indexStr) {
  state.selectedDemoIndex = indexStr;
  if (indexStr === '') {
    render();
    return;
  }
  const idx = Number(indexStr);
  const scenario = kb.uji_telusur_skenario?.[idx];
  if (!scenario) return;

  state.projectContext = scenario.title;
  state.selectedGjlIds = [...scenario.gjls];
  state.vrkAnswers = {};
  for (const vid of scenario.vrks || []) {
    state.vrkAnswers[vid] = 'Ya';
  }
  state.confirmedAkrIds = [...scenario.akrs];
  state.fiveWhysMode = 'guided';
  state.fiveWhys = [
    {
      step: 1,
      question: DEFAULT_GUIDED_WHY_QUESTIONS[0],
      answer: `Teramati gejala ${scenario.gjls.join(', ')} secara berulang pada pelaksanaan lapangan.`,
      hint: ''
    },
    {
      step: 2,
      question: DEFAULT_GUIDED_WHY_QUESTIONS[1],
      answer: `Verifikasi diagnostik (${(scenario.vrks || []).join(', ')}) mengonfirmasi celah pada aliran prasyarat/kapasitas/koordinasi.`,
      hint: ''
    },
    {
      step: 3,
      question: DEFAULT_GUIDED_WHY_QUESTIONS[2],
      answer: `Akar sistemik bermuara pada ${scenario.akrs.map((id) => `${id} (${stripMarkdownFormatting(akrById.get(id)?.deskripsi_id || '')})`).join('; ')}.`,
      hint: ''
    }
  ];
  state.aiNarrative = null;
  state.aiBanner = null;
  state.hasVisitedStep3 = true;
  state.currentStep = 3; // Land on Filosofi & Prinsip first (pedagogical guardrail)
  render();
  showToast(`Skenario contoh dimuat: ${scenario.title}`);
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderAiBanner(stepNumber) {
  if (!state.aiBanner || state.aiBanner.step !== stepNumber) return '';
  return `
    <div class="callout callout--${state.aiBanner.type || 'warn'}" role="status" aria-live="polite">
      <strong>Status AI Asisten:</strong> ${escapeHtml(state.aiBanner.message)}
    </div>
  `;
}

function renderHeader() {
  const aiStatusText =
    state.aiAvailable === true
      ? 'AI Asisten Minimal: Opsional (Siap)'
      : 'AI Asisten Minimal: Opsional (Terkunci pada Basis Pengetahuan)';
  const aiPillClass = state.aiAvailable === true ? 'mode-pill mode-pill--ai-ready' : 'mode-pill';

  return `
    <a href="#main-content" class="skip-link">Langsung ke konten utama</a>
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <img class="brand-logo" src="./favicon.svg" alt="Logo LC Method Selector" width="44" height="44" />
          <div>
            <h1 class="brand-title">LC Method Selector</h1>
            <p class="brand-subtitle">
              Sistem Pendukung Keputusan Pemilihan Metode Konstruksi Ramping Berbasis Akar Masalah, Filosofi, dan Prinsip
            </p>
          </div>
        </div>
        <div class="topbar-meta">
          <span class="mode-pill mode-pill--det">
            <span class="dot" aria-hidden="true"></span>
            Mode Deterministik Aktif (100% Berbasis Literatur)
          </span>
          <span id="aiStatusPill" class="${aiPillClass}">
            <span class="dot" aria-hidden="true"></span>
            ${escapeHtml(aiStatusText)}
          </span>
        </div>
      </div>
    </header>
  `;
}

function renderStepper() {
  const canStep2 = state.selectedGjlIds.length > 0;
  const canStep3 = state.confirmedAkrIds.length > 0;
  const canStep4 = state.confirmedAkrIds.length > 0 && state.hasVisitedStep3;

  const steps = [
    {
      num: 1,
      label: 'Gejala Lapangan',
      sub: state.selectedGjlIds.length > 0 ? `${state.selectedGjlIds.length} GJL dipilih` : 'GJL-01..GJL-12',
      enabled: true,
      completed: state.selectedGjlIds.length > 0 && state.currentStep > 1
    },
    {
      num: 2,
      label: '5 Whys → Akar Masalah',
      sub: state.confirmedAkrIds.length > 0 ? `${state.confirmedAkrIds.length} AKR dikonfirmasi` : 'Why 1..5 → AKR',
      enabled: canStep2,
      completed: state.confirmedAkrIds.length > 0 && state.currentStep > 2
    },
    {
      num: 3,
      label: 'Filosofi & Prinsip',
      sub: 'FIL → PRN (Wajib)',
      enabled: canStep3,
      completed: state.hasVisitedStep3 && state.currentStep > 3
    },
    {
      num: 4,
      label: 'Multi-Metode & Rujukan',
      sub: 'OPS + ORG/COM + REF',
      enabled: canStep4,
      completed: false
    }
  ];

  const scenarioOptions = (kb.uji_telusur_skenario || [])
    .map(
      (s, i) =>
        `<option value="${i}" ${String(i) === state.selectedDemoIndex ? 'selected' : ''}>${escapeHtml(s.title)}</option>`
    )
    .join('');

  return `
    <nav class="stepper-wrap" aria-label="Tahapan Penalaran Konstruksi Ramping">
      <div class="stepper-inner">
        <ol class="stepper-list">
          ${steps
            .map(
              (s) => `
            <li>
              <button
                type="button"
                class="step-btn ${state.currentStep === s.num ? 'is-active' : ''} ${s.completed ? 'is-completed' : ''}"
                data-action="goto-step"
                data-step="${s.num}"
                ${state.currentStep === s.num ? 'aria-current="step"' : ''}
                ${s.enabled ? '' : 'disabled'}
              >
                <span class="step-num">${s.completed ? '✓' : s.num}</span>
                <span class="step-meta">
                  <span class="step-label">${escapeHtml(s.label)}</span>
                  <span class="step-sub">${escapeHtml(s.sub)}</span>
                </span>
              </button>
            </li>
          `
            )
            .join('')}
        </ol>
        <div class="toolbar-row">
          <span>
            Basis Pengetahuan <strong>${escapeHtml(kbSummary.schema_version)}</strong>:
            ${kbSummary.counts.gejala} GJL · ${kbSummary.counts.verifikasi} VRK · ${kbSummary.counts.akar_masalah} AKR ·
            ${kbSummary.counts.filosofi} FIL · ${kbSummary.counts.prinsip} PRN · ${kbSummary.counts.metode} MTD · ${kbSummary.counts.referensi} REF
          </span>
          <div class="demo-controls">
            <label for="demoScenarioSelect" class="small">Uji Skenario:</label>
            <select id="demoScenarioSelect" class="demo-select" data-action="load-demo">
              <option value="">— Pilih skenario contoh —</option>
              ${scenarioOptions}
            </select>
            <button type="button" class="btn btn-ghost btn-sm" data-action="reset-session">Reset Sesi</button>
          </div>
        </div>
      </div>
    </nav>
  `;
}

function renderStep1() {
  const aiMap = new Map();
  if (state.aiIntakeResult?.candidates) {
    for (const c of state.aiIntakeResult.candidates) {
      aiMap.set(c.gjl_id, c);
    }
  }

  return `
    <section class="panel" aria-labelledby="step1-title">
      <div class="panel-header">
        <div>
          <h2 id="step1-title" class="panel-title">Langkah 1 — Gejala Lapangan (GJL)</h2>
          <p class="panel-desc">
            Pilih 1–3 gejala lapangan yang paling nyata terjadi di proyek Anda, atau tuliskan kondisi lapangan dengan bahasa sendiri untuk dibantu AI memetakan kandidat gejalanya.
          </p>
        </div>
        <span class="code-badge">${state.selectedGjlIds.length} Gejala Dipilih</span>
      </div>

      <div class="field-grid">
        <div>
          <label class="field-label" for="projectContextInput">
            <span>Konteks Proyek (Opsional — dicatat pada Laporan Jejak Keputusan)</span>
          </label>
          <input
            id="projectContextInput"
            type="text"
            class="text-input"
            maxlength="160"
            placeholder="Contoh: Gedung Perkantoran 12 Lantai — Pekerjaan Finishing & MEP"
            value="${escapeHtml(state.projectContext)}"
            data-input="project-context"
          />
        </div>

        <div>
          <label class="field-label" for="freeTextSymptomInput">
            <span>Keluhan Lapangan Bebas (Opsional — untuk pemetaan AI ke kandidat GJL)</span>
            <span class="char-counter" id="freeTextCounter">${state.freeTextSymptom.length}/${MAX_FREE_TEXT}</span>
          </label>
          <textarea
            id="freeTextSymptomInput"
            class="text-area"
            maxlength="${MAX_FREE_TEXT}"
            placeholder="Ceritakan gejala yang terjadi di proyek Anda (maks. 600 karakter). Contoh: Jadwal mingguan selalu meleset, pekerjaan dipaksa jalan walau gambar kerja dan material belum lengkap..."
            data-input="free-text-symptom"
          >${escapeHtml(state.freeTextSymptom)}</textarea>
          <div class="flex-row mt-sm">
            <button
              type="button"
              class="btn btn-ai btn-sm"
              data-action="ai-intake"
              ${state.loadingAction === 'intake_symptom' || !state.freeTextSymptom.trim() ? 'disabled' : ''}
            >
              ${state.loadingAction === 'intake_symptom' ? 'Memetakan Gejala...' : 'Bantu Petakan Gejala (AI Opsional)'}
            </button>
            <span class="small muted">
              AI hanya mengusulkan kandidat <code>GJL</code> dan dilarang menyebut nama metode konstruksi ramping.
            </span>
          </div>
        </div>
      </div>

      ${renderAiBanner(1)}

      ${
        state.aiIntakeResult
          ? `
        <div class="callout callout--info">
          <strong>Usulan Kandidat Gejala dari AI:</strong>
          ${
            state.aiIntakeResult.candidates.length > 0
              ? `<ul>${state.aiIntakeResult.candidates
                  .map(
                    (c) =>
                      `<li><strong>${escapeHtml(c.gjl_id)}</strong> (${escapeHtml(c.confidence)}): ${escapeHtml(c.alasan_singkat)}</li>`
                  )
                  .join('')}</ul>`
              : '<p>Belum ada kandidat spesifik yang terpetakan.</p>'
          }
          ${
            state.aiIntakeResult.klarifikasi_tambahan
              ? `<p class="mt-sm"><em>Klarifikasi:</em> ${escapeHtml(state.aiIntakeResult.klarifikasi_tambahan)}</p>`
              : ''
          }
          <p class="small mt-sm">Centang dan konfirmasi gejala pada katalog di bawah sebelum lanjut ke Langkah 2.</p>
        </div>
      `
          : ''
      }

      <div class="callout">
        <strong>Catatan Validasi:</strong> Pengguna wajib mencentang dan mengonfirmasi gejala sebelum lanjut ke tahap penelusuran akar masalah (<em>5 Whys</em>). Mesin tidak pernah melompat langsung dari gejala ke metode.
      </div>

      <h3 class="section-heading">Katalog 4 Kelompok Gejala Lapangan (GJL-01 – GJL-12)</h3>

      ${gjlGroups
        .map(
          (group) => `
        <div class="gjl-group">
          <div class="gjl-group-title">${formatInlineMarkdown(group.kelompok)}</div>
          <div class="gjl-list">
            ${group.items
              .map((g) => {
                const checked = state.selectedGjlIds.includes(g.id);
                const aiHit = aiMap.get(g.id);
                return `
                  <label class="selectable-card ${checked ? 'is-selected' : ''} ${aiHit ? 'is-ai-suggested' : ''}">
                    <input
                      type="checkbox"
                      data-action="toggle-gjl"
                      data-id="${g.id}"
                      ${checked ? 'checked' : ''}
                    />
                    <span class="selectable-body">
                      <span class="selectable-top">
                        <span class="code-badge">${g.id}</span>
                        ${
                          aiHit
                            ? `<span class="prn-pill prn-pill--primer">Usulan AI (${escapeHtml(aiHit.confidence)})</span>`
                            : ''
                        }
                      </span>
                      <span class="selectable-text">${formatInlineMarkdown(g.nama_id)}</span>
                      <span class="selectable-ref">Rujukan gejala: ${formatInlineMarkdown(g.rujukan_gejala)}</span>
                    </span>
                  </label>
                `;
              })
              .join('')}
          </div>
        </div>
      `
        )
        .join('')}

      <div class="wizard-nav">
        <span class="small muted">
          ${
            state.selectedGjlIds.length === 0
              ? 'Pilih minimal 1 gejala lapangan (disarankan 1–3 gejala).'
              : `Terpilih: ${state.selectedGjlIds.join(', ')}`
          }
        </span>
        <button
          type="button"
          class="btn btn-primary"
          data-action="goto-step"
          data-step="2"
          ${state.selectedGjlIds.length === 0 ? 'disabled' : ''}
        >
          Lanjut ke Penelusuran 5 Whys (Langkah 2) →
        </button>
      </div>
    </section>
  `;
}

function renderStep2() {
  const selectedGjls = state.selectedGjlIds.map((id) => gjlById.get(id)).filter(Boolean);
  const vrkList = getVerifikasiForGejala(kb, state.selectedGjlIds);
  const { related: relatedAkrs, others: otherAkrs } = getCandidateAkrsForGejala(
    kb,
    state.selectedGjlIds
  );

  const aiAkrMap = new Map();
  if (state.aiAkrSuggestions?.recommended_akrs) {
    for (const item of state.aiAkrSuggestions.recommended_akrs) {
      aiAkrMap.set(item.akr_id, item);
    }
  }

  const renderAkrItem = (a) => {
    const checked = state.confirmedAkrIds.includes(a.id);
    const aiSuggest = aiAkrMap.get(a.id);
    return `
      <label class="selectable-card ${checked ? 'is-selected' : ''} ${aiSuggest ? 'is-ai-suggested' : ''}">
        <input
          type="checkbox"
          data-action="toggle-akr"
          data-id="${a.id}"
          ${checked ? 'checked' : ''}
        />
        <span class="selectable-body">
          <span class="selectable-top">
            <span class="code-badge">${a.id}</span>
            <span class="domain-badge domain-${a.ranah_lci}">${a.ranah_lci}</span>
            ${
              aiSuggest
                ? `<span class="prn-pill prn-pill--primer">Usulan AI (${escapeHtml(aiSuggest.confidence)})</span>`
                : ''
            }
          </span>
          <span class="selectable-text">${formatInlineMarkdown(a.deskripsi_id)}</span>
          ${
            aiSuggest?.alasan_singkat
              ? `<span class="selectable-ref"><strong>Alasan AI:</strong> ${escapeHtml(aiSuggest.alasan_singkat)}</span>`
              : ''
          }
          <span class="selectable-ref">Rujukan: ${formatInlineMarkdown(a.rujukan_teks)}</span>
        </span>
      </label>
    `;
  };

  return `
    <section class="panel" aria-labelledby="step2-title">
      <div class="panel-header">
        <div>
          <h2 id="step2-title" class="panel-title">Langkah 2 — Penelusuran Akar Masalah dengan 5 Whys (GJL → Why 1..5 → AKR)</h2>
          <p class="panel-desc">
            Telusuri sebab-akibat secara bertingkat dari gejala terpilih (Why 0) hingga menyentuh akar proses atau sistem kerja—bukan menyalahkan individu. Anda dapat berhenti di Why ke-3 atau ke-4 bila akar sistemik sudah jelas.
          </p>
        </div>
        <span class="code-badge">${state.confirmedAkrIds.length} AKR Dikonfirmasi</span>
      </div>

      <div class="why-zero-box">
        <div class="small"><strong>Why 0 — Gejala Lapangan Terpilih:</strong></div>
        <ul style="margin: 0.4rem 0 0; padding-left: 1.2rem;">
          ${selectedGjls
            .map(
              (g) =>
                `<li><span class="code-badge">${g.id}</span> ${formatInlineMarkdown(g.nama_id)}</li>`
            )
            .join('')}
        </ul>
      </div>

      <div class="callout callout--info">
        <strong>Prinsip Anti-Blaming (5 Whys):</strong> Fokus pada proses, aliran informasi, standar kerja, atau tata kelola—bukan menyalahkan pekerja atau mandor.
      </div>

      <div class="mode-tabs" role="tablist" aria-label="Mode Penggalian 5 Whys">
        <button
          id="tab-whys-guided"
          type="button"
          role="tab"
          class="mode-tab ${state.fiveWhysMode === 'guided' ? 'is-active' : ''}"
          aria-selected="${state.fiveWhysMode === 'guided'}"
          aria-controls="panel-whys-content"
          data-action="set-whys-mode"
          data-mode="guided"
        >
          Mode 5 Whys Terpandu (100% Tanpa AI)
        </button>
        <button
          id="tab-whys-interactive"
          type="button"
          role="tab"
          class="mode-tab ${state.fiveWhysMode === 'interactive' ? 'is-active' : ''}"
          aria-selected="${state.fiveWhysMode === 'interactive'}"
          aria-controls="panel-whys-content"
          data-action="set-whys-mode"
          data-mode="interactive"
        >
          Mode 5 Whys Interaktif (AI Minimal — Opsional)
        </button>
      </div>

      ${renderAiBanner(2)}

      <div id="panel-whys-content" role="tabpanel" aria-labelledby="${state.fiveWhysMode === 'guided' ? 'tab-whys-guided' : 'tab-whys-interactive'}">
      ${
        state.fiveWhysMode === 'guided'
          ? `
        <div class="why-chain">
          ${state.fiveWhys
            .map(
              (w, idx) => `
            <div class="why-card">
              <div class="why-card-head">
                <span class="why-step-tag">Why ${idx + 1}</span>
                ${
                  idx >= 3
                    ? `<button type="button" class="btn btn-ghost btn-sm" data-action="remove-why" data-index="${idx}">Hapus Why ${idx + 1}</button>`
                    : '<span class="small muted">Tahap inti penelusuran</span>'
                }
              </div>
              <label class="field-label" for="why-q-${idx}">Pertanyaan "Mengapa"</label>
              <input
                id="why-q-${idx}"
                type="text"
                class="text-input"
                maxlength="350"
                value="${escapeHtml(w.question)}"
                data-input="why-question"
                data-index="${idx}"
              />
              <label class="field-label mt-sm" for="why-a-${idx}">
                <span>Jawaban Kondisi Aktual Lapangan</span>
                <span class="char-counter" id="why-counter-${idx}">${(w.answer || '').length}/${MAX_FREE_TEXT}</span>
              </label>
              <textarea
                id="why-a-${idx}"
                class="text-area"
                style="min-height: 64px;"
                maxlength="${MAX_FREE_TEXT}"
                placeholder="Tuliskan penyebab proses/sistem pada tingkat Why ke-${idx + 1}..."
                data-input="why-answer"
                data-index="${idx}"
              >${escapeHtml(w.answer)}</textarea>
            </div>
          `
            )
            .join('')}
        </div>

        <div class="flex-row">
          ${
            state.fiveWhys.length < 5
              ? `<button type="button" class="btn btn-secondary btn-sm" data-action="add-why">+ Tambah Why ke-${state.fiveWhys.length + 1} (Maks. 5)</button>`
              : '<span class="small muted">Batas 5 tingkat Why telah tercapai.</span>'
          }
          <button
            type="button"
            class="btn btn-ai btn-sm"
            data-action="ai-map-whys-guided"
            ${
              state.loadingAction === 'map_whys_to_akr' ||
              !state.fiveWhys.some((w) => w.answer && w.answer.trim())
                ? 'disabled'
                : ''
            }
          >
            ${state.loadingAction === 'map_whys_to_akr' ? 'Memetakan 5 Whys...' : 'Bantu Usulkan Kandidat AKR dari 5 Whys (AI Opsional)'}
          </button>
        </div>

        <h3 class="section-heading">Pemantik Diagnostik Terkait Gejala (${vrkList.length} Pertanyaan VRK)</h3>
        <p class="small muted" style="margin-top: 0;">
          Jawab <strong>Ya</strong> atau <strong>Tidak</strong> sesuai kondisi nyata lapangan untuk memicu kandidat Akar Masalah (<code>AKR</code>) secara deterministik, atau klik <em>Jadikan Pemantik Why</em> untuk memasukkannya ke rantai 5 Whys di atas.
        </p>

        <div class="vrk-grid">
          ${vrkList
            .map((v) => {
              const currentAns = state.vrkAnswers[v.id] || '';
              const clar = state.vrkClarifications[v.id];
              const yesAkrs =
                (v.opsi_jawaban || []).find((o) => o.label === 'Ya')?.menuju_akr_ids || [];
              return `
                <div class="vrk-item">
                  <div class="flex-row">
                    <span class="code-badge">${v.id}</span>
                    <span class="small muted">(${v.gjl_id})</span>
                    <span class="small muted">→ Bila Ya: ${yesAkrs.join(', ')}</span>
                  </div>
                  <div class="selectable-text">${formatInlineMarkdown(v.pertanyaan_id)}</div>
                  <div class="vrk-actions" role="group" aria-label="Jawaban dan bantuan untuk ${v.id}">
                    <button
                      type="button"
                      class="vrk-opt-btn ${currentAns === 'Ya' ? 'is-yes' : ''}"
                      aria-pressed="${currentAns === 'Ya'}"
                      aria-label="Ya untuk ${v.id}"
                      data-action="answer-vrk"
                      data-vrk="${v.id}"
                      data-val="Ya"
                    >
                      Ya
                    </button>
                    <button
                      type="button"
                      class="vrk-opt-btn ${currentAns === 'Tidak' ? 'is-no' : ''}"
                      aria-pressed="${currentAns === 'Tidak'}"
                      aria-label="Tidak untuk ${v.id}"
                      data-action="answer-vrk"
                      data-vrk="${v.id}"
                      data-val="Tidak"
                    >
                      Tidak
                    </button>
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      aria-label="Jadikan ${v.id} sebagai pemantik 5 Whys"
                      data-action="use-vrk-in-why"
                      data-vrk="${v.id}"
                    >
                      Jadikan Pemantik Why
                    </button>
                    <button
                      type="button"
                      class="btn btn-ai btn-sm"
                      aria-label="Minta contoh lapangan AI untuk ${v.id}"
                      data-action="ai-clarify-vrk"
                      data-vrk="${v.id}"
                      ${state.loadingAction === 'clarify_vrk' ? 'disabled' : ''}
                    >
                      Minta Contoh Lapangan (AI)
                    </button>
                  </div>
                  ${
                    clar
                      ? `
                    <div class="callout callout--info" style="margin: 0.35rem 0 0;">
                      <strong>Penjelasan Lapangan:</strong> ${escapeHtml(clar.penjelasan_lapangan)}
                      ${
                        clar.contoh_kasus_singkat
                          ? `<div class="mt-sm"><strong>Contoh Kasus:</strong> ${escapeHtml(clar.contoh_kasus_singkat)}</div>`
                          : ''
                      }
                    </div>
                  `
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        </div>
      `
          : `
        <div class="why-chain">
          ${state.interactiveWhys
            .map(
              (w) => `
            <div class="why-card">
              <div class="why-card-head">
                <span class="why-step-tag">Why ${w.step}</span>
              </div>
              <div class="small"><strong>Pertanyaan:</strong> ${escapeHtml(w.question)}</div>
              <div class="mt-sm"><strong>Jawaban Anda:</strong> ${escapeHtml(w.answer)}</div>
            </div>
          `
            )
            .join('')}

          ${
            state.interactiveWhys.length < 5
              ? `
            <div class="why-card" style="border-left-color: #0369a1; background: #f8fbff;">
              <div class="why-card-head">
                <span class="why-step-tag why-step-tag--active">Why ${state.interactiveWhys.length + 1} (Aktif)</span>
                ${
                  state.interactiveCanStopEarly
                    ? '<span class="prn-pill prn-pill--primer">Akar sistemik sudah cukup jelas — boleh lanjut ke pemetaan AKR</span>'
                    : ''
                }
              </div>
              <div><strong>${escapeHtml(state.interactiveCurrentQuestion)}</strong></div>
              ${
                state.interactiveHint
                  ? `<div class="small muted mt-sm">${escapeHtml(state.interactiveHint)}</div>`
                  : ''
              }
              ${
                state.interactiveEarlyStopReason
                  ? `<div class="callout callout--success mt-sm">${escapeHtml(state.interactiveEarlyStopReason)}</div>`
                  : ''
              }
              <label class="field-label mt-sm" for="interactiveWhyAnswer">
                <span>Jawaban Anda</span>
                <span class="char-counter" id="interactiveWhyCounter">${state.interactiveDraftAnswer.length}/${MAX_FREE_TEXT}</span>
              </label>
              <textarea
                id="interactiveWhyAnswer"
                class="text-area"
                maxlength="${MAX_FREE_TEXT}"
                placeholder="Jelaskan penyebab proses atau sistem secara singkat dan faktual..."
                data-input="interactive-why-answer"
              >${escapeHtml(state.interactiveDraftAnswer)}</textarea>
              <div class="flex-row mt-sm">
                <button
                  type="button"
                  class="btn btn-ai btn-sm"
                  data-action="ai-five-whys-next"
                  ${state.loadingAction === 'five_whys_step' || !state.interactiveDraftAnswer.trim() ? 'disabled' : ''}
                >
                  ${state.loadingAction === 'five_whys_step' ? 'Memproses Why Berikutnya...' : 'Kirim Jawaban & Minta Why Berikutnya (AI)'}
                </button>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  data-action="set-whys-mode"
                  data-mode="guided"
                >
                  Beralih ke Mode Terpandu Tanpa AI
                </button>
              </div>
            </div>
          `
              : `
            <div class="callout callout--success">
              <strong>5 Tingkat Why Selesai.</strong> Anda dapat memetakan rantai 5 Whys ke kandidat <code>AKR</code> menggunakan AI atau mencentang langsung pada daftar di bawah.
            </div>
          `
          }

          ${
            state.interactiveWhys.length >= 1
              ? `
            <div class="flex-row">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-action="ai-map-whys-interactive"
                ${state.loadingAction === 'map_whys_to_akr' ? 'disabled' : ''}
              >
                ${state.loadingAction === 'map_whys_to_akr' ? 'Memetakan ke AKR...' : 'Petakan Rantai 5 Whys ke Kandidat AKR (AI)'}
              </button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="reset-interactive-whys">
                Ulangi 5 Whys Interaktif
              </button>
            </div>
          `
              : ''
          }
        </div>
      `
      }
      </div>

      ${
        state.aiAkrSuggestions
          ? `
        <div class="callout callout--info mt-md">
          <strong>Usulan Akar Masalah (AI — Wajib Konfirmasi Pengguna):</strong>
          <p class="small">${escapeHtml(state.aiAkrSuggestions.catatan_konfirmasi)}</p>
        </div>
      `
          : ''
      }

      <h3 class="section-heading">Konfirmasi Akar Masalah (AKR) — Terkait Gejala Terpilih (${relatedAkrs.length})</h3>
      <p class="small muted" style="margin-top: 0;">
        Centang atau sesuaikan <strong>Akar Masalah (AKR)</strong> yang paling sesuai dengan temuan 5 Whys Anda. Perhatikan lencana ranah Segitiga LCI:
        <span class="domain-badge domain-OPS">OPS</span> Operasi Lapangan,
        <span class="domain-badge domain-ORG">ORG</span> Organisasi,
        <span class="domain-badge domain-COM">COM</span> Komersial.
      </p>

      <div class="akr-list">
        ${relatedAkrs.map(renderAkrItem).join('')}
      </div>

      <div class="mt-sm">
        <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-all-akrs">
          ${state.showAllAkrs ? 'Sembunyikan Akar Masalah Lainnya' : `Tampilkan Akar Masalah Lainnya (${otherAkrs.length} AKR tambahan)`}
        </button>
      </div>

      ${
        state.showAllAkrs
          ? `
        <div class="akr-list mt-sm">
          ${otherAkrs.map(renderAkrItem).join('')}
        </div>
      `
          : ''
      }

      ${
        state.confirmedAkrIds.length > 0
          ? `
        <div class="callout callout--success mt-md">
          <strong>Akar Masalah Terkonfirmasi (${state.confirmedAkrIds.length}):</strong>
          <div class="flex-row mt-sm">
            ${state.confirmedAkrIds
              .map((id) => {
                const a = akrById.get(id);
                return `<span class="code-badge">${id}</span><span class="domain-badge domain-${a?.ranah_lci || 'OPS'}">${a?.ranah_lci || 'OPS'}</span>`;
              })
              .join(' ')}
          </div>
        </div>
      `
          : ''
      }

      <div class="wizard-nav">
        <button type="button" class="btn btn-secondary" data-action="goto-step" data-step="1">
          ← Kembali ke Langkah 1
        </button>
        <button
          type="button"
          class="btn btn-primary"
          data-action="goto-step"
          data-step="3"
          ${state.confirmedAkrIds.length === 0 ? 'disabled' : ''}
        >
          Lanjut ke Filosofi & Prinsip (Langkah 3) →
        </button>
      </div>
    </section>
  `;
}

function renderStep3(evaluation) {
  return `
    <section class="panel" aria-labelledby="step3-title">
      <div class="panel-header">
        <div>
          <h2 id="step3-title" class="panel-title">Langkah 3 — Landasan Filosofi & Prinsip Konstruksi Ramping (FIL → PRN)</h2>
          <p class="panel-desc">
            Sebelum memilih metode, tinjau filosofi dan prinsip konstruksi ramping yang secara langsung menjawab akar masalah proyek Anda.
          </p>
        </div>
        <span class="code-badge">${evaluation.fil_ids.length} FIL · ${evaluation.prn_primer.length + evaluation.prn_pendukung.length} PRN Aktif</span>
      </div>

      <div class="chain-summary">
        <strong>Rantai Penalaran Saat Ini:</strong>
        <span>${evaluation.selected_gjl_ids.map((id) => `<span class="code-badge">${id}</span>`).join(' ')}</span>
        <span class="chain-arrow">→</span>
        <span>${evaluation.confirmed_akrs
          .map((a) => `<span class="code-badge">${a.id}</span><span class="domain-badge domain-${a.ranah_lci}">${a.ranah_lci}</span>`)
          .join(' ')}</span>
        <span class="chain-arrow">→</span>
        <span>${evaluation.fil_ids.map((id) => `<span class="code-badge">${id}</span>`).join(' ')}</span>
      </div>

      <h3 class="section-heading">Filosofi Induk Terpicu (FIL)</h3>
      <div class="fil-grid">
        ${evaluation.filosofi
          .map(
            (f) => `
          <article class="fil-card">
            <span class="code-badge">${f.id}</span>
            <h3>${formatInlineMarkdown(f.nama)}</h3>
            <p>${formatInlineMarkdown(f.ringkasan)}</p>
            <div class="fil-ref"><strong>Rujukan:</strong> ${formatInlineMarkdown(f.rujukan_teks)}</div>
          </article>
        `
          )
          .join('')}
      </div>

      <div class="prn-columns">
        <div>
          <h3 class="section-heading">
            <span class="prn-pill prn-pill--primer">Prinsip Primer (Bobot AKR = 2)</span>
            <span>(${evaluation.prinsip_detail.primer.length})</span>
          </h3>
          ${evaluation.prinsip_detail.primer
            .map(
              (p) => `
            <div class="prn-card">
              <div class="prn-card-head">
                <div class="flex-row">
                  <span class="code-badge">${p.id}</span>
                  ${p.fil_ids.map((fid) => `<span class="small muted">${fid}</span>`).join(' · ')}
                </div>
                <span class="prn-pill prn-pill--primer">W = ${p.bobot_aktif}</span>
              </div>
              <div><strong>${formatInlineMarkdown(p.nama_id)}</strong></div>
              <div class="prn-en">${escapeHtml(p.nama_en)}</div>
              <div class="selectable-ref">Sumber: ${formatInlineMarkdown(p.sumber_primer)}</div>
            </div>
          `
            )
            .join('')}
        </div>

        <div>
          <h3 class="section-heading">
            <span class="prn-pill prn-pill--sekunder">Prinsip Pendukung (Bobot AKR = 1)</span>
            <span>(${evaluation.prinsip_detail.pendukung.length})</span>
          </h3>
          ${
            evaluation.prinsip_detail.pendukung.length > 0
              ? evaluation.prinsip_detail.pendukung
                  .map(
                    (p) => `
                <div class="prn-card">
                  <div class="prn-card-head">
                    <div class="flex-row">
                      <span class="code-badge">${p.id}</span>
                      ${p.fil_ids.map((fid) => `<span class="small muted">${fid}</span>`).join(' · ')}
                    </div>
                    <span class="prn-pill prn-pill--sekunder">W = ${p.bobot_aktif}</span>
                  </div>
                  <div><strong>${formatInlineMarkdown(p.nama_id)}</strong></div>
                  <div class="prn-en">${escapeHtml(p.nama_en)}</div>
                  <div class="selectable-ref">Sumber: ${formatInlineMarkdown(p.sumber_primer)}</div>
                </div>
              `
                  )
                  .join('')
              : '<div class="callout">Seluruh prinsip aktif pada kombinasi akar masalah ini berstatus Prinsip Primer.</div>'
          }
        </div>
      </div>

      <div class="callout callout--info">
        <strong>Transparansi Rumus Deterministik:</strong>
        Setiap metode dinilai terhadap himpunan prinsip aktif di atas menggunakan rumus
        <code>${escapeHtml(kb.scoring_rule_deterministic.formula)}</code>
        dengan bobot metode <strong>Primer = 2</strong>, <strong>Sekunder = 1</strong>, total bobot prinsip aktif = <code>${evaluation.total_weight}</code>, dan skor maksimal teoretis = <code>${evaluation.max_possible_score}</code>.
        Jika skor sama, pemecah seri (<em>tie-breaker</em>) mengutamakan jumlah prinsip primer cocok (<code>primary_hits</code>).
      </div>

      <div class="wizard-nav">
        <button type="button" class="btn btn-secondary" data-action="goto-step" data-step="2">
          ← Kembali ke Langkah 2 (5 Whys & AKR)
        </button>
        <button type="button" class="btn btn-primary" data-action="goto-step" data-step="4">
          Lihat Rekomendasi Multi-Metode & Rujukan (Langkah 4) →
        </button>
      </div>
    </section>
  `;
}

function renderMethodCard(m, rankIndex, evaluation, cardClass) {
  const secDomains = (m.ranah_lci_sekunder || [])
    .map((r) => `<span class="domain-badge domain-${r}">+${r}</span>`)
    .join(' ');

  const refLinks = (m.refs || [])
    .map((r) => {
      if (r.resolved_url) {
        return `<a href="${escapeHtml(r.resolved_url)}" target="_blank" rel="noopener noreferrer" class="code-badge">${r.id} ↗</a>`;
      }
      return `<a href="#ref-${r.id}" class="code-badge">${r.id}</a>`;
    })
    .join(' ');

  return `
    <article class="method-card ${cardClass}">
      <div class="method-head">
        <div>
          <div class="flex-row">
            <span class="method-rank">#${rankIndex + 1}</span>
            <span class="code-badge">${m.mtd_id}</span>
            <span class="domain-badge domain-${m.ranah}">${m.ranah}</span>
            ${secDomains}
          </div>
          <h4 class="method-title">${escapeHtml(m.nama)}</h4>
        </div>
        <div class="score-box">
          <div class="score-pct">${m.skor_persen.toFixed(1)}%</div>
          <div class="score-sub">Skor ${m.skor_mentah}/${evaluation.max_possible_score} · ${m.primary_hits_count} Primer cocok</div>
          <div class="score-bar-track" aria-hidden="true">
            <div class="score-bar-fill" style="width: ${Math.min(100, m.skor_persen)}%;"></div>
          </div>
        </div>
      </div>

      <div class="method-prn-row" aria-label="Prinsip yang didukung metode ini">
        ${m.matched_principles
          .map(
            (mp) => `
          <span class="prn-pill ${mp.peran_metode === 'Primer' ? 'prn-pill--primer' : 'prn-pill--sekunder'}" title="${escapeHtml(mp.nama_id)} (W=${mp.bobot_prinsip} × ${mp.bobot_metode} = +${mp.kontribusi})">
            ${mp.prn_id} · ${mp.peran_metode} (+${mp.kontribusi})
          </span>
        `
          )
          .join('')}
      </div>

      <div class="method-prasyarat">
        ${formatInlineMarkdown(m.prasyarat_dan_batasan)}
      </div>

      <details class="attr-details">
        <summary>Buka 8 Atribut Lengkap Metode & Rujukan Primer (${m.refs.length} REF)</summary>
        <div class="attr-grid">
          <div class="attr-item">
            <h5>1. Karakteristik</h5>
            <div>${formatInlineMarkdown(m.karakteristik)}</div>
          </div>
          <div class="attr-item">
            <h5>2. Fitur Utama</h5>
            <div>${formatInlineMarkdown(m.fitur_utama)}</div>
          </div>
          <div class="attr-item">
            <h5>3. Konteks Kecocokan</h5>
            <div>${formatInlineMarkdown(m.konteks_kecocokan)}</div>
          </div>
          <div class="attr-item">
            <h5>4. Aktor Kunci</h5>
            <div>${formatInlineMarkdown(m.aktor_kunci)}</div>
          </div>
          <div class="attr-item">
            <h5>5. Tahapan Proses Kerja</h5>
            <div>${formatInlineMarkdown(m.proses_kerja)}</div>
          </div>
          <div class="attr-item">
            <h5>6. Prasyarat Keras & Batasan</h5>
            <div>${formatInlineMarkdown(m.prasyarat_dan_batasan)}</div>
          </div>
          <div class="attr-item">
            <h5>7. Pemetaan Prinsip Konstruksi Ramping</h5>
            <div>
              <strong>Primer:</strong> ${(m.prn_primer || []).map((p) => `${p} (${prnById.get(p)?.nama_id || ''})`).join('; ')}
              <br />
              <strong>Sekunder:</strong> ${(m.prn_sekunder || []).join(', ') || '-'}
            </div>
          </div>
          <div class="attr-item">
            <h5>8. Kajian Literatur & Sitasi Primer</h5>
            <div>${formatInlineMarkdown(m.kajian_literatur)}</div>
            ${refLinks ? `<div class="flex-row mt-sm">${refLinks}</div>` : ''}
          </div>
        </div>
      </details>
    </article>
  `;
}

function renderEscalationPanel(evaluation) {
  if (!evaluation.escalation_active) {
    return `
      <section class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Status Segitiga LCI (OPS / ORG / COM)</h3>
            <p class="panel-desc">
              Seluruh akar masalah terkonfirmasi berada pada ranah Operasi Lapangan (<code>OPS</code>) dan tidak ada eskalasi lintas ranah yang mendesak.
            </p>
          </div>
          <span class="domain-badge domain-OPS">Murni OPS</span>
        </div>
      </section>
    `;
  }

  const esk = evaluation.escalation_summary;
  const orgMtds = evaluation.non_ops_all.filter((m) => m.ranah === 'ORG');
  const comMtds = evaluation.non_ops_all.filter((m) => m.ranah === 'COM');
  const orgListText = orgMtds.map((m) => `${m.mtd_id} ${m.nama}`).join(', ') || 'Big Room / CBA / SBD';
  const comListText = comMtds.map((m) => `${m.mtd_id} ${m.nama}`).join(', ') || 'TVD / IPD';

  const panelExtraClass = esk.has_com ? 'escalation-panel--com' : '';

  return `
    <section class="panel escalation-panel ${panelExtraClass}" aria-labelledby="escalation-title">
      <div class="panel-header">
        <div>
          <h3 id="escalation-title" class="panel-title">Panel Eskalasi Segitiga LCI (ORG / COM) — Aktif Otomatis</h3>
          <p class="panel-desc">
            Perbaikan lapangan (<code>OPS</code>) saja tidak cukup apabila akar masalah atau prasyarat metode menyentuh tata kelola organisasi (<code>ORG</code>) atau kontrak/pengadaan (<code>COM</code>).
          </p>
        </div>
        <div class="flex-row">
          ${esk.has_org ? '<span class="domain-badge domain-ORG">Eskalasi ORG</span>' : ''}
          ${esk.has_com ? '<span class="domain-badge domain-COM">Eskalasi COM</span>' : ''}
        </div>
      </div>

      ${
        esk.direct_org_akrs.length > 0
          ? `
        <div class="callout callout--warn">
          <strong>Perhatian Batas Ranah Organisasi (<code>ORG</code>):</strong>
          Terverifikasi akar masalah lintas disiplin atau tata kelola tim (${esk.direct_org_akrs.map((a) => `<code>${a.akr_id}</code>`).join(', ')}).
          Metode operasi lapangan (<code>OPS</code>) tetap dapat dijalankan, tetapi perbaikan tidak akan optimal tanpa dukungan kolaborasi organisasi (mis. ${escapeHtml(orgListText)}).
        </div>
      `
          : ''
      }

      ${
        esk.direct_com_akrs.length > 0
          ? `
        <div class="callout callout--danger">
          <strong>Perhatian Batas Ranah Komersial (<code>COM</code>):</strong>
          Terverifikasi akar masalah pada struktur kontrak atau mekanisme pengadaan (${esk.direct_com_akrs.map((a) => `<code>${a.akr_id}</code>`).join(', ')}).
          Jangan memaksa metode lapangan (<code>OPS</code>) menutup masalah insentif komersial; pertimbangkan penyelarasan kontrak/pengadaan (${escapeHtml(comListText)}).
        </div>
      `
          : ''
      }

      ${
        evaluation.cross_domain_dependencies.length > 0
          ? `
        <div class="callout">
          <strong>Ketergantungan Lintas Ranah dari Metode <code>OPS</code> Teratas:</strong>
          <ul style="margin: 0.35rem 0 0; padding-left: 1.2rem;">
            ${evaluation.cross_domain_dependencies
              .map(
                (d) =>
                  `<li><strong>${d.mtd_id}</strong> (${escapeHtml(d.nama)}) memiliki ketergantungan sekunder pada ranah ${d.ranah_lci_sekunder.map((r) => `<span class="domain-badge domain-${r}">${r}</span>`).join(' ')}</li>`
              )
              .join('')}
          </ul>
        </div>
      `
          : ''
      }

      ${
        evaluation.non_ops_top.length > 0
          ? `
        <h4 class="section-heading">Kandidat Metode Pendukung Ranah Organisasi & Komersial (ORG / COM)</h4>
        ${evaluation.non_ops_top
          .map((m, idx) =>
            renderMethodCard(
              m,
              idx,
              evaluation,
              m.ranah === 'COM' ? 'method-card--com' : 'method-card--org'
            )
          )
          .join('')}
      `
          : ''
      }
    </section>
  `;
}

function renderStep4(evaluation) {
  const displayedOps = state.showAllOpsMethods ? evaluation.ops_all : evaluation.ops_top;
  const strongMethods = displayedOps.filter((m) => m.skor_persen >= 50);
  const supportingMethods = displayedOps.filter((m) => m.skor_persen < 50);

  return `
    <section class="panel" aria-labelledby="step4-title">
      <div class="panel-header">
        <div>
          <h2 id="step4-title" class="panel-title">Langkah 4 — Rekomendasi Multi-Metode Operasi Lapangan (OPS) & Rujukan</h2>
          <p class="panel-desc">
            Kandidat Multi-Metode Operasi Lapangan (<code>OPS</code>) — diurutkan berdasarkan dukungan terhadap prinsip teridentifikasi, lengkap dengan 8 atribut metode, prasyarat keras, keterbatasan, dan rujukan primer.
          </p>
        </div>
        <div class="flex-row" role="group" aria-label="Tampilan jumlah metode operasi lapangan">
          <button
            type="button"
            class="btn ${!state.showAllOpsMethods ? 'btn-primary' : 'btn-secondary'} btn-sm"
            aria-pressed="${!state.showAllOpsMethods}"
            data-action="set-ops-view"
            data-all="false"
          >
            5 Teratas
          </button>
          <button
            type="button"
            class="btn ${state.showAllOpsMethods ? 'btn-primary' : 'btn-secondary'} btn-sm"
            aria-pressed="${state.showAllOpsMethods}"
            data-action="set-ops-view"
            data-all="true"
          >
            Semua Relevan (${evaluation.ops_all.length})
          </button>
        </div>
      </div>

      <div class="chain-summary">
        <strong>Jejak Keputusan:</strong>
        <span>${evaluation.selected_gjl_ids.join(', ') || '-'}</span>
        <span class="chain-arrow">→</span>
        <span>${evaluation.confirmed_akr_ids.join(', ')}</span>
        <span class="chain-arrow">→</span>
        <span>${evaluation.fil_ids.join(', ')} (${evaluation.prn_primer.length} PRN Primer, ${evaluation.prn_pendukung.length} Pendukung)</span>
        <span class="chain-arrow">→</span>
        <span><strong>${evaluation.ops_top.length} Kandidat OPS Teratas</strong></span>
      </div>

      ${
        strongMethods.length > 0
          ? `
        <h3 class="section-heading">Kandidat Kuat Operasi Lapangan (Skor ≥ 50%)</h3>
        ${strongMethods
          .map((m) => {
            const rankIdx = evaluation.ops_all.findIndex((x) => x.mtd_id === m.mtd_id);
            return renderMethodCard(m, rankIdx, evaluation, 'method-card--top');
          })
          .join('')}
      `
          : ''
      }

      ${
        supportingMethods.length > 0
          ? `
        <h3 class="section-heading">Kandidat Pendukung & Pelengkap (Skor &lt; 50%)</h3>
        ${supportingMethods
          .map((m) => {
            const rankIdx = evaluation.ops_all.findIndex((x) => x.mtd_id === m.mtd_id);
            return renderMethodCard(m, rankIdx, evaluation, '');
          })
          .join('')}
      `
          : ''
      }

      <div class="callout callout--info mt-md">
        <strong>Catatan Anti Single-Method Lock-In:</strong>
        Pemilihan metode konstruksi ramping bersifat komplementer. Gabungkan 2–3 metode yang saling melengkapi (mis. pengendalian komitmen kerja + penataan visual/aliran) sambil selalu mematuhi prasyarat kerasnya.
      </div>
    </section>

    ${renderEscalationPanel(evaluation)}

    <section class="panel" aria-labelledby="ai-and-export-title">
      <div class="panel-header">
        <div>
          <h3 id="ai-and-export-title" class="panel-title">Ringkasan Naratif (AI Opsional) & Ekspor Jejak Keputusan</h3>
          <p class="panel-desc">
            Susun narasi sintesis operasional berbasis hasil deterministik di atas (terkunci <em>whitelist</em> kode), dan ekspor <em>Decision Trace Report</em> lengkap untuk pengajaran, klinik lapangan, maupun validasi riset.
          </p>
        </div>
      </div>

      <div class="export-bar">
        <button
          type="button"
          class="btn btn-ai"
          data-action="ai-explain"
          ${state.loadingAction === 'explain_result' ? 'disabled' : ''}
        >
          ${state.loadingAction === 'explain_result' ? 'Menyusun Ringkasan Naratif...' : 'Susun Ringkasan Naratif (AI)'}
        </button>
        <button type="button" class="btn btn-primary" data-action="export-md">
          Ekspor Jejak Keputusan (Markdown)
        </button>
        <button type="button" class="btn btn-secondary" data-action="export-json">
          Ekspor JSON
        </button>
        <button type="button" class="btn btn-ghost" data-action="copy-md">
          Salin Markdown
        </button>
      </div>

      ${renderAiBanner(4)}

      ${
        state.aiNarrative
          ? `
        <div class="callout callout--success mt-md">
          <strong>Ringkasan Eksekutif (AI — Strictly Grounded):</strong>
          <p class="mt-sm">${escapeHtml(state.aiNarrative.ringkasan_eksekutif)}</p>
          <strong>Alasan Kombinasi Metode:</strong>
          <p class="mt-sm">${escapeHtml(state.aiNarrative.alasan_kombinasi_metode)}</p>
          ${
            state.aiNarrative.langkah_awal_disarankan?.length > 0
              ? `
            <strong>Langkah Awal Disarankan:</strong>
            <ol style="margin: 0.35rem 0 0; padding-left: 1.25rem;">
              ${state.aiNarrative.langkah_awal_disarankan.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
            </ol>
          `
              : ''
          }
          ${
            state.aiNarrative.catatan_eskalasi_lci
              ? `<p class="mt-sm"><strong>Catatan Eskalasi LCI:</strong> ${escapeHtml(state.aiNarrative.catatan_eskalasi_lci)}</p>`
              : ''
          }
        </div>
      `
          : ''
      }
    </section>

    <section class="panel" aria-labelledby="refs-title">
      <div class="panel-header">
        <div>
          <h3 id="refs-title" class="panel-title">Rujukan Literatur Primer Terverifikasi (${evaluation.references.length} REF)</h3>
          <p class="panel-desc">
            Seluruh sitasi primer yang menopang gejala, metodologi <em>5 Whys</em>, akar masalah, filosofi, dan kandidat metode pada sesi ini.
          </p>
        </div>
      </div>

      <ul class="ref-list">
        ${evaluation.references
          .map(
            (r) => `
          <li id="ref-${r.id}" class="ref-item">
            <span class="code-badge">${r.id}</span>
            <div>
              <div>${formatInlineMarkdown(r.sitasi_apa)}</div>
              <div class="flex-row mt-sm">
                ${
                  r.resolved_url
                    ? `<a href="${escapeHtml(r.resolved_url)}" target="_blank" rel="noopener noreferrer" class="small">Buka Tautan / DOI ↗</a>`
                    : ''
                }
                ${r.isbn ? `<span class="small muted">${escapeHtml(r.isbn)}</span>` : ''}
              </div>
            </div>
          </li>
        `
          )
          .join('')}
      </ul>

      <div class="wizard-nav">
        <button type="button" class="btn btn-secondary" data-action="goto-step" data-step="3">
          ← Kembali ke Filosofi & Prinsip (Langkah 3)
        </button>
        <button type="button" class="btn btn-ghost" data-action="reset-session">
          Mulai Diagnosis Baru
        </button>
      </div>
    </section>
  `;
}

function renderFooter() {
  return `
    <footer class="app-footer">
      <div class="app-footer-inner">
        <span>
          <strong>LC Method Selector</strong> · Mesin Deterministik Berbasis Literatur Konstruksi Ramping (<code>${escapeHtml(kbSummary.schema_version)}</code>)
        </span>
        <span>
          Alur Baku: <code>GJL → 5 Whys → AKR → FIL/PRN → MTD + LCI (OPS/ORG/COM) + REF</code>
        </span>
        <span class="usage-stats" aria-label="Statistik pemakaian">
          Pengunjung: ${formatCount(usageStats.visits)} · Analisis selesai: ${formatCount(usageStats.analyses)}
        </span>
      </div>
    </footer>
  `;
}

function render() {
  const app = document.getElementById('app');
  if (!app) return;

  const evaluation = getCurrentEvaluation();

  let stepHtml = '';
  if (state.currentStep === 1) {
    stepHtml = renderStep1();
  } else if (state.currentStep === 2) {
    stepHtml = renderStep2();
  } else if (state.currentStep === 3) {
    stepHtml = evaluation.ready ? renderStep3(evaluation) : renderStep2();
  } else {
    stepHtml = evaluation.ready
      ? state.hasVisitedStep3
        ? renderStep4(evaluation)
        : renderStep3(evaluation)
      : renderStep2();
  }

  app.innerHTML = `
    ${renderHeader()}
    ${renderStepper()}
    <main id="main-content" class="main-container" tabindex="-1">
      ${stepHtml}
    </main>
    ${renderFooter()}
    ${state.toastMessage ? `<div class="toast" role="status" aria-live="polite" aria-atomic="true">${escapeHtml(state.toastMessage)}</div>` : ''}
  `;
}

// Event delegation for smooth, zero-leak interaction
document.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'goto-step') {
    const targetStep = Number(el.dataset.step);
    if (targetStep === 2 && state.selectedGjlIds.length === 0) return;
    if (targetStep === 3 && state.confirmedAkrIds.length === 0) return;
    if (targetStep === 4 && (state.confirmedAkrIds.length === 0 || !state.hasVisitedStep3)) return;
    if (targetStep === 3) state.hasVisitedStep3 = true;
    state.currentStep = targetStep;
    render();
    if (targetStep === 4) {
      const analysisKey = createAnalysisKey({
        selectedGjlIds: state.selectedGjlIds,
        confirmedAkrIds: state.confirmedAkrIds,
        vrkAnswers: state.vrkAnswers,
        fiveWhys: getActiveWhysForReport()
      });
      if (countedAnalysisKeysInPage.has(analysisKey)) return;
      countedAnalysisKeysInPage.add(analysisKey);
      incrementAnalysisCountOnce({
        selectedGjlIds: state.selectedGjlIds,
        confirmedAkrIds: state.confirmedAkrIds,
        vrkAnswers: state.vrkAnswers,
        fiveWhys: getActiveWhysForReport()
      }).then((value) => {
        if (value !== null) {
          usageStats.analyses = value;
          updateUsageStatsDom();
        } else {
          countedAnalysisKeysInPage.delete(analysisKey);
        }
      });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  if (action === 'reset-session') {
    resetSession();
    return;
  }

  if (action === 'set-whys-mode') {
    const nextMode = el.dataset.mode === 'interactive' ? 'interactive' : 'guided';
    if (
      nextMode === 'guided' &&
      state.interactiveWhys.length > 0 &&
      !state.fiveWhys.some((w) => w.answer && w.answer.trim())
    ) {
      const migrated = state.interactiveWhys.map((w, idx) => ({
        step: idx + 1,
        question: w.question || DEFAULT_GUIDED_WHY_QUESTIONS[idx] || '',
        answer: w.answer || '',
        hint: ''
      }));
      while (migrated.length < 3) {
        const idx = migrated.length;
        migrated.push({
          step: idx + 1,
          question: DEFAULT_GUIDED_WHY_QUESTIONS[idx] || '',
          answer: '',
          hint: ''
        });
      }
      state.fiveWhys = migrated.slice(0, 5);
    }
    state.fiveWhysMode = nextMode;
    render();
    return;
  }

  if (action === 'add-why') {
    if (state.fiveWhys.length < 5) {
      const nextIdx = state.fiveWhys.length;
      state.fiveWhys.push({
        step: nextIdx + 1,
        question: DEFAULT_GUIDED_WHY_QUESTIONS[nextIdx] || `Mengapa hal pada Why ${nextIdx} terjadi?`,
        answer: '',
        hint: ''
      });
      render();
    }
    return;
  }

  if (action === 'remove-why') {
    const idx = Number(el.dataset.index);
    if (idx >= 3 && idx < state.fiveWhys.length) {
      state.fiveWhys.splice(idx, 1);
      state.fiveWhys.forEach((w, i) => {
        w.step = i + 1;
      });
      render();
    }
    return;
  }

  if (action === 'answer-vrk') {
    const vrkId = el.dataset.vrk;
    const val = el.dataset.val;
    const wasYes = state.vrkAnswers[vrkId] === 'Ya';
    const toggledOff = state.vrkAnswers[vrkId] === val;
    if (toggledOff) {
      delete state.vrkAnswers[vrkId];
    } else {
      state.vrkAnswers[vrkId] = val;
    }
    // Deterministically merge AKRs triggered by "Ya" answers
    const vrkDerivedAkrs = resolveAkrsFromVrkAnswers(kb, state.vrkAnswers);
    const merged = new Set(state.confirmedAkrIds);
    for (const aid of vrkDerivedAkrs) merged.add(aid);
    // If user switched VRK to "Tidak" or toggled off "Ya", remove AKRs exclusively tied to that VRK
    if (val === 'Tidak' || (wasYes && toggledOff)) {
      const vrkObj = kb.verifikasi.find((v) => v.id === vrkId);
      const yesAkrs =
        (vrkObj?.opsi_jawaban || []).find((o) => o.label === 'Ya')?.menuju_akr_ids || [];
      for (const aid of yesAkrs) {
        if (!vrkDerivedAkrs.includes(aid)) merged.delete(aid);
      }
    }
    state.confirmedAkrIds = [...merged].sort();
    state.aiNarrative = null;
    render();
    return;
  }

  if (action === 'use-vrk-in-why') {
    const vrkObj = kb.verifikasi.find((v) => v.id === el.dataset.vrk);
    if (!vrkObj) return;
    const cleanQ = stripMarkdownFormatting(vrkObj.pertanyaan_id);
    const emptySlot = state.fiveWhys.find((w) => !w.answer.trim());
    if (emptySlot) {
      emptySlot.question = `Terkait ${vrkObj.id}: ${cleanQ}`;
    } else if (state.fiveWhys.length < 5) {
      state.fiveWhys.push({
        step: state.fiveWhys.length + 1,
        question: `Terkait ${vrkObj.id}: ${cleanQ}`,
        answer: '',
        hint: ''
      });
    } else {
      state.fiveWhys[4].question = `Terkait ${vrkObj.id}: ${cleanQ}`;
    }
    render();
    showToast(`Pemantik ${vrkObj.id} dimasukkan ke formulir 5 Whys.`);
    return;
  }

  if (action === 'toggle-all-akrs') {
    state.showAllAkrs = !state.showAllAkrs;
    render();
    return;
  }

  if (action === 'set-ops-view') {
    state.showAllOpsMethods = el.dataset.all === 'true';
    render();
    return;
  }

  if (action === 'reset-interactive-whys') {
    state.interactiveWhys = [];
    state.interactiveCurrentQuestion =
      'Mengapa gejala lapangan yang Anda pilih tersebut terjadi pada kondisi proyek saat ini?';
    state.interactiveHint =
      'Arahkan jawaban pada alur kerja, kesiapan prasyarat, informasi, atau koordinasi—bukan menyalahkan individu.';
    state.interactiveDraftAnswer = '';
    state.interactiveCanStopEarly = false;
    state.interactiveEarlyStopReason = '';
    render();
    return;
  }

  // AI Actions
  if (action === 'ai-intake') {
    const data = await callAiAssist('intake_symptom', {
      text: state.freeTextSymptom
    });
    if (data) {
      state.aiIntakeResult = data;
      render();
      showToast('Kandidat gejala berhasil dipetakan. Silakan konfirmasi pilihan Anda.');
    }
    return;
  }

  if (action === 'ai-clarify-vrk') {
    const vrkId = el.dataset.vrk;
    const data = await callAiAssist('clarify_vrk', { vrk_id: vrkId });
    if (data) {
      state.vrkClarifications[vrkId] = data;
      render();
    }
    return;
  }

  if (action === 'ai-five-whys-next') {
    const answer = state.interactiveDraftAnswer.trim();
    if (!answer) return;
    const nextStepNum = state.interactiveWhys.length + 1;
    const updatedWhys = [
      ...state.interactiveWhys,
      {
        step: nextStepNum,
        question: state.interactiveCurrentQuestion,
        answer
      }
    ];
    state.interactiveWhys = updatedWhys;
    state.interactiveDraftAnswer = '';

    if (updatedWhys.length >= 5) {
      render();
      return;
    }

    const data = await callAiAssist('five_whys_step', {
      gjl_ids: state.selectedGjlIds,
      whys: updatedWhys
    });
    if (data) {
      state.interactiveCurrentQuestion = data.next_question;
      state.interactiveHint = data.process_focus_hint || '';
      state.interactiveCanStopEarly = Boolean(data.can_stop_early);
      state.interactiveEarlyStopReason = data.early_stop_reason || '';
      render();
    } else {
      // Deterministic fallback question so the user is never stuck repeating the same Why
      state.interactiveCurrentQuestion =
        DEFAULT_GUIDED_WHY_QUESTIONS[updatedWhys.length] ||
        `Mengapa penyebab pada Why ${updatedWhys.length} dapat terjadi dalam sistem kerja proyek?`;
      state.interactiveHint =
        'Mode AI sedang tidak aktif. Anda dapat melanjutkan di Mode Terpandu Tanpa AI atau langsung memilih pemantik VRK & Akar Masalah (AKR) di bawah.';
      render();
    }
    return;
  }

  if (action === 'ai-map-whys-guided' || action === 'ai-map-whys-interactive') {
    const whysSource =
      action === 'ai-map-whys-interactive'
        ? state.interactiveWhys
        : state.fiveWhys.filter((w) => w.answer && w.answer.trim());
    if (whysSource.length === 0) return;

    const data = await callAiAssist('map_whys_to_akr', {
      gjl_ids: state.selectedGjlIds,
      whys: whysSource
    });
    if (data) {
      state.aiAkrSuggestions = data;
      render();
      showToast('Kandidat AKR diusulkan AI. Centang untuk mengonfirmasi.');
    }
    return;
  }

  if (action === 'ai-explain') {
    const evaluation = getCurrentEvaluation();
    if (!evaluation.ready) return;
    const data = await callAiAssist('explain_result', {
      user_context: [state.projectContext, state.freeTextSymptom].filter(Boolean).join(' — ').slice(0, MAX_FREE_TEXT),
      deterministic_result: {
        selected_gjl_ids: evaluation.selected_gjl_ids,
        confirmed_akrs: evaluation.confirmed_akrs.map((a) => ({
          id: a.id,
          ranah_lci: a.ranah_lci,
          deskripsi_id: a.deskripsi_id
        })),
        filosofi: evaluation.filosofi.map((f) => ({ id: f.id, nama: f.nama })),
        prn_primer: evaluation.prn_primer,
        prn_pendukung: evaluation.prn_pendukung,
        ops_top: evaluation.ops_top.map((m) => ({
          mtd_id: m.mtd_id,
          nama: m.nama,
          skor_persen: m.skor_persen,
          primary_hits: m.primary_hits,
          secondary_hits: m.secondary_hits,
          prasyarat_dan_batasan: m.prasyarat_dan_batasan
        })),
        escalations: evaluation.escalations,
        non_ops_top: evaluation.non_ops_top.map((m) => ({
          mtd_id: m.mtd_id,
          nama: m.nama,
          ranah: m.ranah,
          skor_persen: m.skor_persen
        })),
        ref_ids: evaluation.references.map((r) => r.id)
      }
    });
    if (data) {
      state.aiNarrative = data;
      render();
      showToast('Ringkasan naratif AI berhasil disusun dan lolos validasi whitelist.');
    }
    return;
  }

  // Export actions
  if (action === 'export-md' || action === 'export-json' || action === 'copy-md') {
    const evaluation = getCurrentEvaluation();
    if (!evaluation.ready) return;
    const sessionSnapshot = {
      projectContext: state.projectContext,
      freeTextSymptom: state.freeTextSymptom,
      fiveWhysMode: state.fiveWhysMode,
      fiveWhys: getActiveWhysForReport(),
      vrkAnswers: state.vrkAnswers,
      aiUsed: state.aiUsed,
      aiNarrative: state.aiNarrative
    };
    const stamp = new Date().toISOString().slice(0, 10);

    if (action === 'export-md') {
      const md = generateDecisionTraceMarkdown(sessionSnapshot, evaluation, kb);
      downloadFile(`decision-trace-lc-${stamp}.md`, md, 'text/markdown;charset=utf-8');
      showToast('Decision Trace Report (Markdown) berhasil diunduh.');
    } else if (action === 'export-json') {
      const jsonObj = generateDecisionTraceJson(sessionSnapshot, evaluation, kb);
      downloadFile(
        `decision-trace-lc-${stamp}.json`,
        JSON.stringify(jsonObj, null, 2),
        'application/json;charset=utf-8'
      );
      showToast('Decision Trace Report (JSON) berhasil diunduh.');
    } else if (action === 'copy-md') {
      const md = generateDecisionTraceMarkdown(sessionSnapshot, evaluation, kb);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(md);
        showToast('Laporan Markdown disalin ke clipboard.');
      } else {
        showToast('Clipboard tidak tersedia di browser ini. Gunakan tombol Ekspor Markdown.');
      }
    }
  }
});

document.addEventListener('change', (event) => {
  const el = event.target;
  if (!el || !el.dataset) return;
  const action = el.dataset.action;

  if (action === 'toggle-gjl') {
    const id = el.dataset.id;
    if (el.checked) {
      if (!state.selectedGjlIds.includes(id)) {
        state.selectedGjlIds = [...state.selectedGjlIds, id].sort();
      }
    } else {
      state.selectedGjlIds = state.selectedGjlIds.filter((x) => x !== id);
      // Clean up VRK answers & clarifications tied to the removed GJL so stale state cannot leak
      const removedVrks = kb.verifikasi.filter((v) => v.gjl_id === id);
      const removedYesAkrs = new Set();
      for (const v of removedVrks) {
        if (state.vrkAnswers[v.id] === 'Ya') {
          const yesOpt = (v.opsi_jawaban || []).find((o) => o.label === 'Ya');
          for (const aid of yesOpt?.menuju_akr_ids || []) removedYesAkrs.add(aid);
        }
        delete state.vrkAnswers[v.id];
        delete state.vrkClarifications[v.id];
      }
      if (removedYesAkrs.size > 0) {
        const remainingVrkAkrs = new Set(resolveAkrsFromVrkAnswers(kb, state.vrkAnswers));
        state.confirmedAkrIds = state.confirmedAkrIds.filter(
          (aid) => !removedYesAkrs.has(aid) || remainingVrkAkrs.has(aid)
        );
      }
    }
    state.aiAkrSuggestions = null;
    state.aiNarrative = null;
    render();
    return;
  }

  if (action === 'toggle-akr') {
    const id = el.dataset.id;
    if (el.checked) {
      if (!state.confirmedAkrIds.includes(id)) {
        state.confirmedAkrIds = [...state.confirmedAkrIds, id].sort();
      }
    } else {
      state.confirmedAkrIds = state.confirmedAkrIds.filter((x) => x !== id);
    }
    state.aiNarrative = null;
    render();
    return;
  }

  if (action === 'load-demo') {
    loadDemoScenario(el.value);
  }
});

document.addEventListener('input', (event) => {
  const el = event.target;
  if (!el || !el.dataset) return;
  const inputType = el.dataset.input;

  if (inputType === 'project-context') {
    state.projectContext = el.value;
    return;
  }

  if (inputType === 'free-text-symptom') {
    state.freeTextSymptom = el.value.slice(0, MAX_FREE_TEXT);
    const counter = document.getElementById('freeTextCounter');
    if (counter) counter.textContent = `${state.freeTextSymptom.length}/${MAX_FREE_TEXT}`;
    const btn = document.querySelector('[data-action="ai-intake"]');
    if (btn) btn.disabled = !state.freeTextSymptom.trim() || state.loadingAction === 'intake_symptom';
    return;
  }

  if (inputType === 'why-question') {
    const idx = Number(el.dataset.index);
    if (state.fiveWhys[idx]) state.fiveWhys[idx].question = el.value;
    return;
  }

  if (inputType === 'why-answer') {
    const idx = Number(el.dataset.index);
    if (state.fiveWhys[idx]) {
      state.fiveWhys[idx].answer = el.value.slice(0, MAX_FREE_TEXT);
      const counter = document.getElementById(`why-counter-${idx}`);
      if (counter) counter.textContent = `${state.fiveWhys[idx].answer.length}/${MAX_FREE_TEXT}`;
      const mapBtn = document.querySelector('[data-action="ai-map-whys-guided"]');
      if (mapBtn) {
        mapBtn.disabled =
          state.loadingAction === 'map_whys_to_akr' ||
          !state.fiveWhys.some((w) => w.answer && w.answer.trim());
      }
    }
    return;
  }

  if (inputType === 'interactive-why-answer') {
    state.interactiveDraftAnswer = el.value.slice(0, MAX_FREE_TEXT);
    const counter = document.getElementById('interactiveWhyCounter');
    if (counter) counter.textContent = `${state.interactiveDraftAnswer.length}/${MAX_FREE_TEXT}`;
    const nextBtn = document.querySelector('[data-action="ai-five-whys-next"]');
    if (nextBtn) {
      nextBtn.disabled =
        state.loadingAction === 'five_whys_step' || !state.interactiveDraftAnswer.trim();
    }
  }
});

// Keyboard support (ArrowLeft/ArrowRight) for WAI-ARIA mode tablist in Step 2
document.addEventListener('keydown', (event) => {
  const tab = event.target.closest?.('[role="tab"][data-action="set-whys-mode"]');
  if (!tab) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const nextMode = tab.dataset.mode === 'guided' ? 'interactive' : 'guided';
  const nextBtn = document.querySelector(`[role="tab"][data-mode="${nextMode}"]`);
  if (nextBtn) {
    nextBtn.click();
    const focused = document.querySelector(`[role="tab"][data-mode="${nextMode}"]`);
    if (focused) focused.focus();
  }
});

// Initial render + non-blocking AI availability probe & usage stats (DOM patch without resetting focus)
render();
probeAiStatus();
loadUsageStats().then((stats) => {
  usageStats.visits = stats.visits;
  usageStats.analyses = stats.analyses;
  updateUsageStatsDom();
});
