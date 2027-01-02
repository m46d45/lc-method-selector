import { resolveAkrsFromVrkAnswers } from './engine.js';

/**
 * Pure state helpers for tracking confirmed AKR IDs alongside their provenance
 * (`manual` and/or `vrk`), so removing a GJL or toggling a VRK answer never
 * deletes an AKR that the user explicitly selected manually.
 */

export function syncConfirmedAkrIds(state) {
  const origins = state.confirmedAkrOrigins || {};
  const active = [];
  for (const [id, origin] of Object.entries(origins)) {
    if (origin && (origin.manual || origin.vrk)) {
      active.push(id);
    } else {
      delete origins[id];
    }
  }
  state.confirmedAkrIds = active.sort((a, b) => a.localeCompare(b));
  return state.confirmedAkrIds;
}

export function resetConfirmedAkrs(state) {
  state.confirmedAkrOrigins = {};
  state.confirmedAkrIds = [];
  return state;
}

export function setConfirmedAkrsFromScenario(kb, state, akrIds = [], vrkAnswers = {}) {
  const vrkDerived = new Set(resolveAkrsFromVrkAnswers(kb, vrkAnswers));
  const scenarioAkrs = new Set(akrIds);
  const origins = {};
  for (const id of new Set([...scenarioAkrs, ...vrkDerived])) {
    origins[id] = {
      manual: scenarioAkrs.has(id) && !vrkDerived.has(id),
      vrk: vrkDerived.has(id)
    };
  }
  state.confirmedAkrOrigins = origins;
  syncConfirmedAkrIds(state);
  return state;
}

export function toggleManualAkr(state, akrId, checked) {
  if (!state.confirmedAkrOrigins) state.confirmedAkrOrigins = {};
  const prev = state.confirmedAkrOrigins[akrId] || { manual: false, vrk: false };
  state.confirmedAkrOrigins[akrId] = {
    manual: Boolean(checked),
    vrk: Boolean(prev.vrk)
  };
  syncConfirmedAkrIds(state);
  return state;
}

export function applyVrkAnswer(kb, state, vrkId, val) {
  if (!state.confirmedAkrOrigins) state.confirmedAkrOrigins = {};
  const wasYes = state.vrkAnswers[vrkId] === 'Ya';
  const toggledOff = state.vrkAnswers[vrkId] === val;
  if (toggledOff) {
    delete state.vrkAnswers[vrkId];
  } else {
    state.vrkAnswers[vrkId] = val;
  }

  const vrkObj = kb.verifikasi.find((v) => v.id === vrkId);
  const yesAkrs =
    (vrkObj?.opsi_jawaban || []).find((o) => o.label === 'Ya')?.menuju_akr_ids || [];
  const vrkDerivedSet = new Set(resolveAkrsFromVrkAnswers(kb, state.vrkAnswers));

  if (state.vrkAnswers[vrkId] === 'Ya') {
    for (const aid of yesAkrs) {
      const prev = state.confirmedAkrOrigins[aid] || { manual: false, vrk: false };
      state.confirmedAkrOrigins[aid] = { manual: Boolean(prev.manual), vrk: true };
    }
  } else if (val === 'Tidak' || (wasYes && toggledOff)) {
    for (const aid of yesAkrs) {
      if (!vrkDerivedSet.has(aid) && state.confirmedAkrOrigins[aid]) {
        state.confirmedAkrOrigins[aid].vrk = false;
        if (!state.confirmedAkrOrigins[aid].manual) {
          delete state.confirmedAkrOrigins[aid];
        }
      }
    }
  }

  syncConfirmedAkrIds(state);
  return state;
}

export function toggleGjlSelection(kb, state, gjlId, checked) {
  if (!state.confirmedAkrOrigins) state.confirmedAkrOrigins = {};
  if (checked) {
    if (!state.selectedGjlIds.includes(gjlId)) {
      state.selectedGjlIds = [...state.selectedGjlIds, gjlId].sort();
    }
    return state;
  }

  state.selectedGjlIds = state.selectedGjlIds.filter((x) => x !== gjlId);
  const removedVrks = kb.verifikasi.filter((v) => v.gjl_id === gjlId);
  const removedYesAkrs = new Set();
  for (const v of removedVrks) {
    if (state.vrkAnswers[v.id] === 'Ya') {
      const yesOpt = (v.opsi_jawaban || []).find((o) => o.label === 'Ya');
      for (const aid of yesOpt?.menuju_akr_ids || []) removedYesAkrs.add(aid);
    }
    delete state.vrkAnswers[v.id];
    if (state.vrkClarifications) {
      delete state.vrkClarifications[v.id];
    }
  }

  if (removedYesAkrs.size > 0) {
    const remainingVrkAkrs = new Set(resolveAkrsFromVrkAnswers(kb, state.vrkAnswers));
    for (const aid of removedYesAkrs) {
      if (!remainingVrkAkrs.has(aid) && state.confirmedAkrOrigins[aid]) {
        state.confirmedAkrOrigins[aid].vrk = false;
        if (!state.confirmedAkrOrigins[aid].manual) {
          delete state.confirmedAkrOrigins[aid];
        }
      }
    }
    syncConfirmedAkrIds(state);
  }
  return state;
}
