import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { resolveAkrsFromVrkAnswers, evaluateDecision } from '../src/engine.js';
import {
  buildKnowledgeBaseWhitelist,
  buildExplainPayloadWhitelist,
  validateInputText,
  validateIntakeSymptomOutput,
  validateFiveWhysStepOutput,
  validateMapWhysToAkrOutput,
  validateExplainResultOutput
} from '../src/validators.js';
import aiAssistHandler, {
  DEFAULT_MODEL_NAME,
  DEFAULT_TIMEOUT_MS,
  RATE_LIMIT_MAX_ENTRIES,
  RATE_LIMIT_WINDOW_MS,
  resolveModelName,
  setRequestTimeoutMs,
  checkRateLimit,
  getRateLimitStoreSize,
  resetRateLimitStore
} from '../api/ai-assist.js';
import { MAX_LOCAL_BODY_BYTES, createAiAssistMiddleware } from '../vite.config.js';

const kb = JSON.parse(
  readFileSync(new URL('../data/knowledge-base.json', import.meta.url), 'utf8')
);
const fixtures = JSON.parse(
  readFileSync(new URL('./fixtures/free-text-symptoms.json', import.meta.url), 'utf8')
);
const whitelist = buildKnowledgeBaseWhitelist(kb);

test('Free-text symptom fixtures UJI-01..UJI-10 have valid structure and refer to locked KB codes', () => {
  assert.equal(fixtures.total_cases, 10);
  assert.equal(fixtures.cases.length, 10);

  for (let i = 0; i < fixtures.cases.length; i += 1) {
    const c = fixtures.cases[i];
    const expectedId = `UJI-${String(i + 1).padStart(2, '0')}`;
    assert.equal(c.id, expectedId);
    assert.equal(typeof c.keluhan_pengguna, 'string');
    assert.ok(c.keluhan_pengguna.trim().length > 10);
    assert.ok(c.keluhan_pengguna.length <= 600, `${c.id} exceeds 600-char limit`);
    assert.ok(Array.isArray(c.expected_gjl_ids) && c.expected_gjl_ids.length >= 1);

    for (const gid of c.expected_gjl_ids) {
      assert.ok(whitelist.GJL.has(gid), `${c.id} has unknown GJL: ${gid}`);
    }
    for (const vid of c.expected_vrk_yes) {
      assert.ok(whitelist.VRK.has(vid), `${c.id} has unknown VRK: ${vid}`);
    }
    for (const aid of c.expected_akr_ids) {
      assert.ok(whitelist.AKR.has(aid), `${c.id} has unknown AKR: ${aid}`);
    }

    if (c.deterministic_expected) {
      const vrkMap = Object.fromEntries(c.expected_vrk_yes.map((v) => [v, 'Ya']));
      const resolvedAkrs = resolveAkrsFromVrkAnswers(kb, vrkMap);
      assert.deepEqual(
        resolvedAkrs,
        [...c.expected_akr_ids].sort(),
        `${c.id} VRK->AKR resolution mismatch`
      );

      const evalRes = evaluateDecision(kb, {
        selectedGjlIds: c.expected_gjl_ids,
        confirmedAkrIds: resolvedAkrs
      });
      assert.deepEqual(evalRes.fil_ids, [...c.deterministic_expected.fil_ids].sort());
      assert.deepEqual(evalRes.prn_primer, [...c.deterministic_expected.prn_primer].sort());
      assert.deepEqual(evalRes.prn_pendukung, [...c.deterministic_expected.prn_pendukung].sort());
      assert.deepEqual(
        evalRes.escalations.map((e) => ({ akr_id: e.akr_id, ranah_lci: e.ranah_lci })),
        c.deterministic_expected.escalations
      );
    } else {
      // UJI-10 edge case: ambiguous symptom without deterministic AKR expectation
      assert.equal(c.id, 'UJI-10');
      assert.equal(c.expected_akr_ids.length, 0);
    }
  }
});

test('Validator rejects free-text inputs exceeding 600 characters', () => {
  assert.equal(validateInputText('').valid, false);
  assert.equal(validateInputText('a'.repeat(600)).valid, true);
  assert.equal(validateInputText('a'.repeat(601)).valid, false);
});

test('Whitelist validator for intake_symptom blocks fake GJL codes and any method leak', () => {
  // Valid response with fake GJL-99 filtered out and capped at 3
  const valid = validateIntakeSymptomOutput(
    {
      candidates: [
        { gjl_id: 'GJL-01', confidence: 'tinggi', alasan_singkat: 'Pekerjaan dimulai tanpa prasyarat lengkap.' },
        { gjl_id: 'GJL-99', confidence: 'tinggi', alasan_singkat: 'Kode palsu harus dibuang.' },
        { gjl_id: 'GJL-02', confidence: 'sedang', alasan_singkat: 'Jadwal mingguan sering meleset.' },
        { gjl_id: 'GJL-03', confidence: 'sedang', alasan_singkat: 'Regu menumpuk.' },
        { gjl_id: 'GJL-04', confidence: 'sedang', alasan_singkat: 'Kandidat ke-4 harus dipotong.' }
      ],
      klarifikasi_tambahan: 'Apakah gambar kerja sering terlambat?'
    },
    kb
  );
  assert.equal(valid.valid, true);
  assert.deepEqual(
    valid.data.candidates.map((c) => c.gjl_id),
    ['GJL-01', 'GJL-02', 'GJL-03']
  );

  // Method leak via name or acronym or MTD code must be rejected
  const leakByName = validateIntakeSymptomOutput(
    {
      candidates: [
        { gjl_id: 'GJL-01', confidence: 'tinggi', alasan_singkat: 'Sebaiknya gunakan Last Planner System.' }
      ],
      klarifikasi_tambahan: ''
    },
    kb
  );
  assert.equal(leakByName.valid, false);

  const leakByCode = validateIntakeSymptomOutput(
    {
      candidates: [{ gjl_id: 'GJL-01', confidence: 'tinggi', alasan_singkat: 'Cocok dengan MTD-01.' }],
      klarifikasi_tambahan: ''
    },
    kb
  );
  assert.equal(leakByCode.valid, false);
});

test('Whitelist validator for five_whys_step blocks AKR/PRN/MTD leaks', () => {
  const ok = validateFiveWhysStepOutput(
    {
      next_step: 2,
      next_question: 'Mengapa gambar revisi baru diterima mandor setelah regu mulai bekerja?',
      process_focus_hint: 'Telusuri alur distribusi dokumen dan verifikasi prasyarat.',
      can_stop_early: false,
      early_stop_reason: ''
    },
    kb
  );
  assert.equal(ok.valid, true);

  const leakAkr = validateFiveWhysStepOutput(
    {
      next_step: 2,
      next_question: 'Apakah ini termasuk AKR-01 sehingga perlu LPS?',
      process_focus_hint: '',
      can_stop_early: false,
      early_stop_reason: ''
    },
    kb
  );
  assert.equal(leakAkr.valid, false);
});

test('Whitelist validator for map_whys_to_akr filters fake AKRs and forces official ranah_lci from KB', () => {
  const res = validateMapWhysToAkrOutput(
    {
      recommended_akrs: [
        // AI mistakenly claims AKR-20 is OPS; validator MUST override to COM from KB!
        { akr_id: 'AKR-20', ranah_lci: 'OPS', confidence: 'tinggi', alasan_singkat: 'Pengadaan berbasis harga terendah.' },
        { akr_id: 'AKR-99', ranah_lci: 'OPS', confidence: 'tinggi', alasan_singkat: 'Kode palsu.' }
      ],
      catatan_konfirmasi: 'Silakan konfirmasi.'
    },
    kb
  );
  assert.equal(res.valid, true);
  assert.equal(res.data.recommended_akrs.length, 1);
  assert.equal(res.data.recommended_akrs[0].akr_id, 'AKR-20');
  assert.equal(res.data.recommended_akrs[0].ranah_lci, 'COM');
});

test('Whitelist validator for explain_result strictly blocks any fabricated MTD/PRN/REF code', () => {
  const scenario = kb.uji_telusur_skenario[0];
  const evaluation = evaluateDecision(kb, {
    selectedGjlIds: scenario.gjls,
    confirmedAkrIds: scenario.akrs
  });
  const allowedCodes = buildExplainPayloadWhitelist(evaluation);

  const validNarrative = validateExplainResultOutput(
    {
      ringkasan_eksekutif: 'Berdasarkan GJL-01 dan AKR-01, prinsip PRN-10 menjadi prioritas utama.',
      alasan_kombinasi_metode: 'Kombinasi MTD-01 dan MTD-06 saling melengkapi (REF-001).',
      langkah_awal_disarankan: ['Mulai lookahead planning untuk menghilangkan hambatan prasyarat.'],
      catatan_eskalasi_lci: ''
    },
    allowedCodes
  );
  assert.equal(validNarrative.valid, true);

  // Hallucinated MTD-99, PRN-99, REF-999 must be rejected!
  const fakeCodes = validateExplainResultOutput(
    {
      ringkasan_eksekutif: 'Gunakan MTD-99 untuk menyelesaikan PRN-99 berdasarkan REF-999.',
      alasan_kombinasi_metode: 'Kombinasi dengan MTD-01.',
      langkah_awal_disarankan: ['Langkah 1'],
      catatan_eskalasi_lci: ''
    },
    allowedCodes
  );
  assert.equal(fakeCodes.valid, false);
  assert.deepEqual(fakeCodes.unauthorizedCodes.sort(), ['MTD-99', 'PRN-99', 'REF-999']);
});

test('Serverless /api/ai-assist gracefully returns ai_unavailable when GEMINI_API_KEY is absent', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  function makeMockRes() {
    return {
      headers: {},
      statusCode: 200,
      body: null,
      setHeader(k, v) {
        this.headers[k] = v;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      }
    };
  }

  try {
    // GET status check
    const getRes = makeMockRes();
    await aiAssistHandler({ method: 'GET', headers: {} }, getRes);
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.body.ai_available, false);
    assert.equal(getRes.body.status, 'ai_unavailable');

    // POST valid intake_symptom without key -> graceful fallback ai_unavailable
    const postRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          action: 'intake_symptom',
          payload: { text: 'Jadwal mingguan selalu meleset dan pekerjaan sering tertunda.' }
        }
      },
      postRes
    );
    assert.equal(postRes.statusCode, 200);
    assert.equal(postRes.body.ok, false);
    assert.equal(postRes.body.code, 'ai_unavailable');
    assert.equal(postRes.body.fallback, true);

    // POST input > 600 chars -> 400 invalid_input
    const tooLongRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          action: 'intake_symptom',
          payload: { text: 'x'.repeat(650) }
        }
      },
      tooLongRes
    );
    assert.equal(tooLongRes.statusCode, 400);
    assert.equal(tooLongRes.body.code, 'invalid_input');

    // POST unknown action -> 400 invalid_action
    const badActionRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: {},
        body: { action: 'hack_prompt', payload: {} }
      },
      badActionRes
    );
    assert.equal(badActionRes.statusCode, 400);
    assert.equal(badActionRes.body.code, 'invalid_action');

    // Rate limit enforcement test (15 allowed, 16th blocked)
    resetRateLimitStore();
    for (let i = 0; i < 15; i += 1) {
      assert.equal(checkRateLimit('10.0.0.99', 1000000).allowed, true);
    }
    assert.equal(checkRateLimit('10.0.0.99', 1000000).allowed, false);
    resetRateLimitStore();
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Serverless /api/ai-assist sends key in header, handles timeout/upstream error, and grounds explain_result on server KB', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'dummy-test-key-never-logged';
  resetRateLimitStore();

  function makeMockRes() {
    return {
      headers: {},
      statusCode: 200,
      body: null,
      setHeader(k, v) {
        this.headers[k] = v;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      }
    };
  }

  try {
    // 1. Verify API key is sent in x-goog-api-key header, NOT URL query string
    let capturedUrl = '';
    let capturedHeaders = {};
    globalThis.fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers || {};
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        {
                          gjl_id: 'GJL-01',
                          confidence: 'tinggi',
                          alasan_singkat: 'Pekerjaan dimulai tanpa kesiapan prasyarat.'
                        }
                      ],
                      klarifikasi_tambahan: ''
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const okRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.0.10' },
        body: {
          action: 'intake_symptom',
          payload: { text: 'Pekerjaan sering dipaksa mulai walau gambar dan material belum lengkap.' }
        }
      },
      okRes
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.ok, true);
    assert.equal(capturedUrl.includes('?key='), false, 'API key must never appear in query string');
    assert.equal(capturedHeaders['x-goog-api-key'], 'dummy-test-key-never-logged');

    // 2. Real timeout using real timer and AbortSignal returns friendly ai_timeout fallback
    setRequestTimeoutMs(40);
    let capturedSignal = null;
    let abortEventFired = false;
    const tStart = Date.now();
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        capturedSignal = init?.signal;
        assert.ok(capturedSignal instanceof AbortSignal, 'fetch must receive a real AbortSignal');
        assert.equal(capturedSignal.aborted, false);
        capturedSignal.addEventListener(
          'abort',
          () => {
            abortEventFired = true;
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true }
        );
      });
    const timeoutRes = makeMockRes();
    try {
      await aiAssistHandler(
        {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.11' },
          body: {
            action: 'intake_symptom',
            payload: { text: 'Jadwal mingguan sering meleset.' }
          }
        },
        timeoutRes
      );
    } finally {
      setRequestTimeoutMs(DEFAULT_TIMEOUT_MS);
    }
    const elapsedMs = Date.now() - tStart;
    assert.equal(abortEventFired, true, 'Real timer must fire AbortSignal abort event');
    assert.equal(capturedSignal.aborted, true);
    assert.ok(elapsedMs >= 25, `Expected real timer delay >= 25ms, got ${elapsedMs}ms`);
    assert.equal(timeoutRes.statusCode, 200);
    assert.equal(timeoutRes.body.ok, false);
    assert.equal(timeoutRes.body.code, 'ai_timeout');
    assert.equal(timeoutRes.body.fallback, true);
    assert.match(timeoutRes.body.message, /batas waktu/i);

    // 3. Upstream HTTP 500 returns graceful ai_unavailable fallback
    globalThis.fetch = async () => new Response('Server Error', { status: 500 });
    const errRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.0.12' },
        body: {
          action: 'intake_symptom',
          payload: { text: 'Material menumpuk di lapangan.' }
        }
      },
      errRes
    );
    assert.equal(errRes.statusCode, 200);
    assert.equal(errRes.body.ok, false);
    assert.equal(errRes.body.code, 'ai_unavailable');
    assert.equal(errRes.body.fallback, true);

    // 4. explain_result rejects forged AKR codes that do not exist in server KB
    const fakeAkrRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.0.13' },
        body: {
          action: 'explain_result',
          payload: {
            deterministic_result: {
              selected_gjl_ids: ['GJL-01'],
              confirmed_akrs: [{ id: 'AKR-99', deskripsi_id: 'Palsu' }],
              ops_top: [{ mtd_id: 'MTD-99', nama: 'Metode Palsu' }]
            }
          }
        }
      },
      fakeAkrRes
    );
    assert.equal(fakeAkrRes.statusCode, 400);
    assert.equal(fakeAkrRes.body.code, 'invalid_input');

    // 5. explain_result ignores forged client ops_top and enforces server KB whitelist
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      ringkasan_eksekutif: 'Berdasarkan AKR-01, gunakan MTD-99 segera.',
                      alasan_kombinasi_metode: 'Kombinasi MTD-99 dan MTD-01.',
                      langkah_awal_disarankan: ['Langkah 1'],
                      catatan_eskalasi_lci: ''
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const spoofedMtdRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.0.14' },
        body: {
          action: 'explain_result',
          payload: {
            deterministic_result: {
              selected_gjl_ids: ['GJL-01'],
              confirmed_akrs: [{ id: 'AKR-01' }],
              ops_top: [{ mtd_id: 'MTD-99', nama: 'Metode Palsu' }]
            }
          }
        }
      },
      spoofedMtdRes
    );
    assert.equal(spoofedMtdRes.statusCode, 200);
    assert.equal(spoofedMtdRes.body.ok, false);
    assert.equal(spoofedMtdRes.body.code, 'ai_guardrail_fallback');
    assert.equal(spoofedMtdRes.body.fallback, true);
  } finally {
    setRequestTimeoutMs(DEFAULT_TIMEOUT_MS);
    globalThis.fetch = prevFetch;
    resetRateLimitStore();
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test('GEMINI_MODEL configuration uses default gemini-3.5-flash-lite and enforces model whitelist', async () => {
  const prevModel = process.env.GEMINI_MODEL;
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;

  function makeMockRes() {
    return {
      headers: {},
      statusCode: 200,
      body: null,
      setHeader(k, v) {
        this.headers[k] = v;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      }
    };
  }

  try {
    delete process.env.GEMINI_MODEL;
    assert.equal(resolveModelName(), DEFAULT_MODEL_NAME);
    assert.equal(DEFAULT_MODEL_NAME, 'gemini-3.5-flash-lite');

    // Allowed override works
    process.env.GEMINI_MODEL = 'gemini-2.5-flash-lite';
    assert.equal(resolveModelName(), 'gemini-2.5-flash-lite');

    let capturedUrl = '';
    process.env.GEMINI_API_KEY = 'dummy-test-key-never-logged';
    resetRateLimitStore();
    globalThis.fetch = async (url) => {
      capturedUrl = String(url);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        { gjl_id: 'GJL-01', confidence: 'tinggi', alasan_singkat: 'Prasyarat belum siap.' }
                      ],
                      klarifikasi_tambahan: ''
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const getAllowedRes = makeMockRes();
    await aiAssistHandler({ method: 'GET', headers: {} }, getAllowedRes);
    assert.equal(getAllowedRes.body.model, 'gemini-2.5-flash-lite');

    const postAllowedRes = makeMockRes();
    await aiAssistHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.1.1' },
        body: { action: 'intake_symptom', payload: { text: 'Pekerjaan sering terhenti di tengah jalan.' } }
      },
      postAllowedRes
    );
    assert.equal(postAllowedRes.body.ok, true);
    assert.equal(postAllowedRes.body.model, 'gemini-2.5-flash-lite');
    assert.ok(capturedUrl.includes('/models/gemini-2.5-flash-lite:generateContent'));

    // Disallowed / path-injection model falls back to default
    process.env.GEMINI_MODEL = '../evil-model?foo=1';
    assert.equal(resolveModelName(), 'gemini-3.5-flash-lite');

    const getBlockedRes = makeMockRes();
    await aiAssistHandler({ method: 'GET', headers: {} }, getBlockedRes);
    assert.equal(getBlockedRes.body.model, 'gemini-3.5-flash-lite');
  } finally {
    globalThis.fetch = prevFetch;
    resetRateLimitStore();
    if (prevModel !== undefined) process.env.GEMINI_MODEL = prevModel;
    else delete process.env.GEMINI_MODEL;
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    else delete process.env.GEMINI_API_KEY;
  }
});

test('Rate limiter supports sliding-window expiry and enforces hard size cap with oldest-entry eviction on IP spikes', () => {
  resetRateLimitStore();
  try {
    // 1. Sliding window expiry test
    const t0 = 1_000_000;
    for (let i = 0; i < 15; i += 1) {
      assert.equal(checkRateLimit('192.0.2.1', t0 + i * 1000).allowed, true);
    }
    assert.equal(checkRateLimit('192.0.2.1', t0 + 20_000).allowed, false);

    // After full 1-hour window passes, the same IP is allowed again
    const afterExpiry = t0 + RATE_LIMIT_WINDOW_MS + 20_000;
    const postExpiry = checkRateLimit('192.0.2.1', afterExpiry);
    assert.equal(postExpiry.allowed, true);
    assert.equal(postExpiry.remaining, 14);

    // 2. High IP spike hard-cap & oldest-entry eviction test
    resetRateLimitStore();
    const spikeStart = 5_000_000;
    // Exhaust ip-0 first so we can verify it gets evicted as the oldest entry
    for (let i = 0; i < 15; i += 1) {
      checkRateLimit('198.51.100.0', spikeStart);
    }
    assert.equal(checkRateLimit('198.51.100.0', spikeStart).allowed, false);

    const totalDistinctIps = RATE_LIMIT_MAX_ENTRIES + 150;
    for (let i = 1; i <= totalDistinctIps; i += 1) {
      const res = checkRateLimit(`198.51.100.${i}`, spikeStart + i);
      assert.equal(res.allowed, true);
      assert.ok(
        getRateLimitStoreSize() <= RATE_LIMIT_MAX_ENTRIES,
        `Store size ${getRateLimitStoreSize()} exceeded cap ${RATE_LIMIT_MAX_ENTRIES}`
      );
    }

    assert.equal(getRateLimitStoreSize(), RATE_LIMIT_MAX_ENTRIES);
    // Most recent IP is still tracked (2nd hit -> remaining 13)
    const recentRes = checkRateLimit(`198.51.100.${totalDistinctIps}`, spikeStart + totalDistinctIps + 1);
    assert.equal(recentRes.allowed, true);
    assert.equal(recentRes.remaining, 13);

    // Oldest IP (198.51.100.0) was evicted, so it starts fresh (remaining 14) instead of blocked
    const evictedRes = checkRateLimit('198.51.100.0', spikeStart + totalDistinctIps + 2);
    assert.equal(evictedRes.allowed, true);
    assert.equal(evictedRes.remaining, 14);
    assert.equal(getRateLimitStoreSize(), RATE_LIMIT_MAX_ENTRIES);
  } finally {
    resetRateLimitStore();
  }
});

test('Local Vite API middleware enforces 64 KiB body size limit and validates JSON payloads', async () => {
  assert.equal(MAX_LOCAL_BODY_BYTES, 64 * 1024);

  function makeMiddlewareRes() {
    return {
      statusCode: 200,
      headers: {},
      rawBody: '',
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value;
      },
      end(body = '') {
        this.rawBody = String(body);
      }
    };
  }

  let handlerCalled = false;
  let capturedReqBody = null;
  const middleware = createAiAssistMiddleware(async (req, res) => {
    handlerCalled = true;
    capturedReqBody = req.body;
    res.status(200).json({ ok: true, received: true });
  });

  // 1. Oversized body (> 64 KiB) returns HTTP 413 without calling handler
  const oversizedChunk1 = Buffer.alloc(40 * 1024, 'a');
  const oversizedChunk2 = Buffer.alloc(24 * 1024 + 1, 'b');
  const oversizedReq = Readable.from([oversizedChunk1, oversizedChunk2]);
  oversizedReq.method = 'POST';
  oversizedReq.headers = {};
  const oversizedRes = makeMiddlewareRes();
  await middleware(oversizedReq, oversizedRes);
  assert.equal(oversizedRes.statusCode, 413);
  assert.equal(handlerCalled, false);
  const oversizedJson = JSON.parse(oversizedRes.rawBody);
  assert.equal(oversizedJson.ok, false);
  assert.equal(oversizedJson.code, 'payload_too_large');

  // 2. Exact 64 KiB valid JSON body passes through to handler
  const prefix = '{"padding":"';
  const suffix = '"}';
  const exactPad = 'x'.repeat(MAX_LOCAL_BODY_BYTES - prefix.length - suffix.length);
  const exactBody = `${prefix}${exactPad}${suffix}`;
  assert.equal(Buffer.byteLength(exactBody, 'utf8'), MAX_LOCAL_BODY_BYTES);
  const validReq = Readable.from([Buffer.from(exactBody, 'utf8')]);
  validReq.method = 'POST';
  validReq.headers = {};
  const validRes = makeMiddlewareRes();
  await middleware(validReq, validRes);
  assert.equal(validRes.statusCode, 200);
  assert.equal(handlerCalled, true);
  assert.equal(capturedReqBody.padding.length, exactPad.length);

  // 3. Invalid JSON within 64 KiB returns HTTP 400 invalid_json
  handlerCalled = false;
  const badJsonReq = Readable.from([Buffer.from('{not valid json', 'utf8')]);
  badJsonReq.method = 'POST';
  badJsonReq.headers = {};
  const badJsonRes = makeMiddlewareRes();
  await middleware(badJsonReq, badJsonRes);
  assert.equal(badJsonRes.statusCode, 400);
  assert.equal(handlerCalled, false);
  assert.equal(JSON.parse(badJsonRes.rawBody).code, 'invalid_json');
});
