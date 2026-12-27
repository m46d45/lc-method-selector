# BUILD TASK — LC Method Selector (Untuk Google Antigravity)

> **Aturan Kerja Utama:**
> 1. Baca `.ai-handoff/SPEC.md` dan `data/knowledge-base.json` sebelum menulis kode.
> 2. **JANGAN jalankan `git commit` atau `git push`.** Semua perubahan harus diverifikasi dulu lewat `npm test`, uji browser lokal (`http://127.0.0.1:...`), dan QA *read-only* di VS Code Copilot.
> 3. Jangan ubah angka bobot, kode entitas (`GJL`, `VRK`, `AKR`, `FIL`, `PRN`, `MTD`, `REF`), atau isi sitasi di `data/knowledge-base.json`.
> 4. Setelah selesai, tulis ringkasan pekerjaan, daftar berkas, hasil `npm test`, dan cara menjalankan server lokal ke **`.ai-handoff/BUILD_REPORT.md`**.

---

## Ringkasan Proyek
**LC Method Selector** adalah aplikasi web pemilihan metode *Lean Construction* (Konstruksi Ramping) berbasis penalaran ilmiah yang tidak pernah melompat langsung dari gejala ke satu metode tunggal:

`Gejala Lapangan (GJL)` → `Penggalian Akar Masalah dengan 5 Whys (AKR)` → `Filosofi & Prinsip LC (FIL → PRN)` → `Rekomendasi Multi-Metode (MTD) + Eskalasi Segitiga LCI (OPS/ORG/COM) + Rujukan Primer (REF)`.

---

## Gelombang 1 — Inti Deterministik 100% Tanpa AI (Kerjakan Terlebih Dahulu)
1. **Stack Ringan & Zero-Database:**
   - Aplikasi web statis modern (Vite + vanilla ES Modules atau React ringan + CSS bersih, responsif untuk desktop & ponsel, siap auto-deploy ke Vercel).
   - Sertakan logo & `favicon.svg` relatif (`./favicon.svg`) bergaya profesional akademik/teknik sipil (ikon Segitiga LCI / rantai 4-tahap yang rapi).
2. **Mesin Aturan Deterministik (`src/engine.js` — pure functions):**
   - Baca `data/knowledge-base.json` (`3 FIL`, `16 PRN`, `12 GJL`, `27 VRK`, `20 AKR`, `21 MTD`, `54 REF`).
   - Terapkan rumus baku dari `scoring_rule_deterministic` (`Primer = 2`, `Sekunder = 1`, normalisasi `0–100%`, *tie-breaker* `primary_hits`).
   - Pisahkan keluaran menjadi:
     - **Panel Utama (Lapangan — `OPS`):** tampilkan multi-metode (`3–5` kandidat teratas atau seluruh kandidat relevan dengan skor transparan, badge prinsip yang dijawab, 8 atribut lengkap *expandable*, prasyarat keras, dan sitasi primer yang dapat diklik).
     - **Panel Eskalasi Segitiga LCI (`ORG` / `COM`):** aktif otomatis bila ada `AKR` bertanda `ORG`/`COM` atau metode `OPS` teratas memiliki ketergantungan lintas ranah.
3. **Antarmuka 4-Langkah Wizard (Bahasa Indonesia baku sesuai glosarium `.ai-handoff/SPEC.md`):**
   - **Langkah 1 — Gejala Lapangan (`GJL`):** pilih dari 4 kelompok gejala **atau** tulis keluhan bebas (tombol opsional *"Bantu Petakan Gejala (AI)"* yang menampilkan status *fallback* halus bila AI belum aktif).
   - **Langkah 2 — Penggalian Akar Masalah dengan Metode *5 Whys* (`GJL → Why 1..5 → AKR`):**
     - **Mode Terpandu (100% Tanpa AI):** formulir berjenjang *Why 1 → Why 5* (boleh berhenti di Why ke-3/4 bila akar sistemik tercapai, dengan pemantik `VRK` terkait gejala), lalu pengguna mencentang/mengonfirmasi `AKR` yang sesuai.
     - **Mode AI Interaktif (Opsional):** terhubung ke `/api/ai-assist` (`five_whys_step` & `map_whys_to_akr`) bila tersedia.
   - **Langkah 3 — Landasan Filosofi & Prinsip (`FIL → PRN`):** wajib ditampilkan **sebelum** daftar metode, menjelaskan landasan teori (*TFV*, *Lean Thinking*, *Respect & Kaizen*) beserta Prinsip Primer & Pendukung yang terpicu.
   - **Langkah 4 — Rekomendasi Multi-Metode, Eskalasi LCI, & Rujukan (`MTD` + `REF`):** tampilkan daftar multi-metode dengan transparansi skor, prasyarat keras, eskalasi `ORG`/`COM`, tombol opsional *"Susun Ringkasan Naratif (AI)"*, dan tombol **Ekspor *Decision Trace Report* (Markdown & JSON)** yang merekam lengkap `GJL → Why 1..5 → AKR → FIL/PRN → MTD → REF`.
4. **Unit Tests Wajib (`npm test`):**
   - Uji keempat *golden unit tests* dari `uji_telusur_skenario` pada `data/knowledge-base.json` (verifikasi urutan peringkat, skor persentase, dan pemicu eskalasi `ORG`/`COM`).
   - Uji struktur `tests/fixtures/free-text-symptoms.json` (`10` kasus uji `UJI-01`–`UJI-10`).
   - Uji validator *whitelist* kode agar AI tidak mungkin menyisipkan kode `MTD`/`PRN`/`REF` palsu.

---

## Gelombang 2 — Lapisan AI Asisten Minimal Opsional (`api/ai-assist.js`)
1. Buat satu **Vercel Serverless Function** di `api/ai-assist.js` memakai `process.env.GEMINI_API_KEY` dan model `gemini-3.5-flash-lite` (`responseMimeType: "application/json"`).
2. Dukung 4 aksi terkunci dari `.ai-handoff/SPEC.md`:
   - `intake_symptom` (keluhan bebas maks. 600 karakter → maks. 3 kandidat `GJL`, dilarang menyebut metode)
   - `five_whys_step` (fasilitator *5 Whys* bertahap ke akar sistemik, dilarang menyebut metode)
   - `map_whys_to_akr` (usulkan 1–3 kandidat `AKR` untuk dikonfirmasi pengguna)
   - `explain_result` (narasi sintesis dari hasil deterministik, **strictly grounded** dengan validator *whitelist* sisi server)
3. Proteksi wajib: *rate limit* ringan per IP, *timeout* 8 detik, validasi panjang input, tidak pernah mengirim/membocorkan `GEMINI_API_KEY` ke klien, dan mengembalikan kode status rapi (`ai_unavailable`) bila `GEMINI_API_KEY` belum dipasang agar UI otomatis memakai mode deterministik tanpa error.

---

## Output Wajib Sebelum Selesai
1. Pastikan `npm test` dan `npm run build` lulus `0` error.
2. Tulis laporan ringkas ke **`.ai-handoff/BUILD_REPORT.md`** berisi:
   - Ringkasan fitur Gelombang 1 & 2 yang dibangun
   - Daftar berkas yang dibuat
   - Hasil `npm test` dan `npm run build`
   - Perintah menjalankan server lokal (`127.0.0.1`) untuk uji browser
   - Catatan risiko/batasan jika ada.
