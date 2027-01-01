const API_ROOT = 'https://abacus.jasoncameron.dev';
export const NAMESPACE = 'lc-method-selector-m46d45';
export const TIMEOUT_MS = 5000;

const VISIT_SESSION_KEY = `${NAMESPACE}-visit-counted`;
const countedAnalysisKeys = new Set();

function isBrowserEnvironment() {
  return (
    typeof window !== 'undefined'
    && typeof document !== 'undefined'
    && typeof sessionStorage !== 'undefined'
    && typeof fetch === 'function'
    && typeof AbortController === 'function'
  );
}

export function formatCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  return Math.round(value).toLocaleString('id-ID');
}

function counterValue(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const value = payload.value;
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= 0
    ? value
    : null;
}

async function requestCounter(action, key, missingIsZero = false, onSuccess = null) {
  if (!isBrowserEnvironment()) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${API_ROOT}/${action}/${NAMESPACE}/${key}`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal
    });
    if (response.status === 404 && missingIsZero) return 0;
    if (!response.ok) return null;
    const value = counterValue(await response.json());
    if (value !== null && onSuccess) onSuccess(value);
    return value;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function hasCountedVisit() {
  try {
    return sessionStorage.getItem(VISIT_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markVisitCounted() {
  try {
    sessionStorage.setItem(VISIT_SESSION_KEY, '1');
  } catch {
    // The failure is non-critical; a repeat hit may occur in another page load.
  }
}

export async function loadUsageStats() {
  if (!isBrowserEnvironment()) return { visits: null, analyses: null };

  let visitsPromise;
  if (hasCountedVisit()) {
    visitsPromise = requestCounter('get', 'visits', true);
  } else {
    visitsPromise = requestCounter('hit', 'visits', true, markVisitCounted);
  }

  const [visits, analyses] = await Promise.all([
    visitsPromise,
    requestCounter('get', 'analyses', true)
  ]);
  return { visits, analyses };
}

export async function incrementAnalysisCount() {
  if (!isBrowserEnvironment()) return null;
  return requestCounter('hit', 'analyses');
}

export function createAnalysisKey(input = {}) {
  const stableSorted = (values) => [...new Set(Array.isArray(values) ? values : [])]
    .filter((value) => typeof value === 'string')
    .sort();
  const vrkAnswers = input.vrkAnswers && typeof input.vrkAnswers === 'object'
    ? Object.entries(input.vrkAnswers)
      .filter(([, value]) => typeof value === 'string')
      .sort(([idA], [idB]) => idA.localeCompare(idB))
    : [];
  const fiveWhys = Array.isArray(input.fiveWhys)
    ? input.fiveWhys.map((why) => ({
      step: why?.step || 0,
      question: why?.question || '',
      answer: why?.answer || ''
    }))
    : [];

  return JSON.stringify({
    gjl: stableSorted(input.selectedGjlIds),
    akr: stableSorted(input.confirmedAkrIds),
    vrk: vrkAnswers,
    whys: fiveWhys
  });
}

export async function incrementAnalysisCountOnce(input = {}) {
  if (!isBrowserEnvironment()) return null;

  const key = createAnalysisKey(input);
  if (countedAnalysisKeys.has(key)) return null;

  const value = await incrementAnalysisCount();
  if (value !== null) countedAnalysisKeys.add(key);
  return value;
}
