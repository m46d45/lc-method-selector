import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCount,
  loadUsageStats,
  incrementAnalysisCount,
  incrementAnalysisCountOnce,
  createAnalysisKey,
  NAMESPACE
} from '../src/usageStats.js';

test('formatCount uses Indonesian formatting and fallback', () => {
  assert.equal(formatCount(1234), '1.234');
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(null), '—');
  assert.equal(formatCount(-1), '—');
  assert.equal(formatCount(Number.NaN), '—');
});

test('usage stats do not access the network outside a browser', async () => {
  const previousFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('network should not be called');
  };

  try {
    assert.deepEqual(await loadUsageStats(), { visits: null, analyses: null });
    assert.equal(await incrementAnalysisCount(), null);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('analysis key changes with input and remains stable for repeated navigation', () => {
  const base = {
    selectedGjlIds: ['GJL-02', 'GJL-01'],
    confirmedAkrIds: ['AKR-03', 'AKR-01'],
    vrkAnswers: { 'VRK-02b': 'Tidak', 'VRK-01a': 'Ya' },
    fiveWhys: [
      { step: 1, question: 'Mengapa?', answer: 'A' },
      { step: 2, question: 'Mengapa?', answer: 'B' }
    ]
  };
  const repeated = {
    selectedGjlIds: ['GJL-01', 'GJL-02'],
    confirmedAkrIds: ['AKR-01', 'AKR-03'],
    vrkAnswers: { 'VRK-01a': 'Ya', 'VRK-02b': 'Tidak' },
    fiveWhys: [
      { step: 1, question: 'Mengapa?', answer: 'A' },
      { step: 2, question: 'Mengapa?', answer: 'B' }
    ]
  };
  const changed = {
    ...repeated,
    confirmedAkrIds: ['AKR-01', 'AKR-04']
  };

  assert.equal(createAnalysisKey(base), createAnalysisKey(repeated));
  assert.notEqual(createAnalysisKey(base), createAnalysisKey(changed));
});

test('404 analysis and visit reads fall back to zero', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousSessionStorage = globalThis.sessionStorage;
  const previousFetch = globalThis.fetch;

  const store = new Map();
  store.set(`${NAMESPACE}-visit-counted`, '1');
  globalThis.window = {};
  globalThis.document = {};
  globalThis.sessionStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value))
  };
  globalThis.fetch = async (url) => new Response('Not Found', { status: 404 });

  try {
    assert.deepEqual(await loadUsageStats(), { visits: 0, analyses: 0 });
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.sessionStorage = previousSessionStorage;
    globalThis.fetch = previousFetch;
  }
});

test('usage stats failures never throw and never transmit user input data', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousSessionStorage = globalThis.sessionStorage;
  const previousFetch = globalThis.fetch;

  const store = new Map();
  globalThis.window = {};
  globalThis.document = {};
  globalThis.sessionStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value))
  };

  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    throw new Error('Network unreachable');
  };

  try {
    const loaded = await loadUsageStats();
    assert.deepEqual(loaded, { visits: null, analyses: null });

    const secretInput = {
      selectedGjlIds: ['GJL-01'],
      confirmedAkrIds: ['AKR-01'],
      vrkAnswers: { 'VRK-01a': 'Ya' },
      fiveWhys: [{ step: 1, question: 'Mengapa?', answer: 'RAHASIA-PROYEK-XYZ-123' }]
    };
    const inc = await incrementAnalysisCountOnce(secretInput);
    assert.equal(inc, null);

    assert.ok(calls.length >= 3);
    for (const c of calls) {
      assert.match(c.url, new RegExp(`^https://abacus\\.jasoncameron\\.dev/(get|hit)/${NAMESPACE}/(visits|analyses)$`));
      assert.equal(c.url.includes('RAHASIA'), false);
      assert.equal(c.url.includes('GJL-01'), false);
      assert.equal(c.init.method, 'GET');
      assert.equal(c.init.body, undefined);
      assert.equal(c.init.credentials, 'omit');
      assert.equal(c.init.referrerPolicy, 'no-referrer');
    }
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.sessionStorage = previousSessionStorage;
    globalThis.fetch = previousFetch;
  }
});
