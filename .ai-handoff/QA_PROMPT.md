# QA CHECKLIST (Read-Only) — Untuk VS Code Copilot

Instruksi untuk VS Code Copilot:
> Lakukan tinjauan **read-only** terhadap seluruh perubahan di repo ini dengan mengacu pada `.ai-handoff/SPEC.md`, `.ai-handoff/TASK.md`, dan `.ai-handoff/BUILD_REPORT.md`. **Jangan ubah kode dan jangan commit/push dulu.** Tulis hasil tinjauan singkat dan tajam ke `.ai-handoff/QA_REPORT.md`.

Poin wajib diperiksa:
1. **Keutuhan Basis Pengetahuan:** `data/knowledge-base.json` tidak berubah isinya (`21` metode, `16` prinsip, `54` referensi, `12` gejala, `20` akar masalah).
2. **Kebenaran Mesin Deterministik (`src/engine.js`):** rumus `Primer = 2, Sekunder = 1` dinormalisasi `0–100%`, *tie-breaker* `primary_hits`, 4 *golden unit tests* lulus 100%, tidak pernah melompat dari `GJL` langsung ke `MTD`.
3. **Alur *5 Whys* & Mode Tanpa AI:** Langkah 2 (*5 Whys*) berjalan mulus 100% tanpa `GEMINI_API_KEY`, dan ekspor *Decision Trace Report* memuat rantai lengkap `GJL → Why 1..5 → AKR → FIL/PRN → MTD → REF`.
4. **Keamanan `/api/ai-assist`:** `GEMINI_API_KEY` hanya dibaca di server (`process.env`), tidak terekspos di bundle klien, ada batas panjang input & validator *whitelist* kode, serta *graceful fallback* bila kunci tidak ada.
5. **Kualitas Build & Browser:** `npm test` lulus semua, `npm run build` bersih, favicon/aset memakai path relatif, dan tidak ada galat konsol di browser lokal.
