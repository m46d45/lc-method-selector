# BUILD REPORT — LC Method Selector

**Tanggal:** 27 Desember 2026  
**Status:** Selesai dibangun & diverifikasi (`npm test` lulus 15/15, `npm run build` 0 error; belum di-commit/push sesuai aturan)  
**Basis Pengetahuan:** `data/knowledge-base.json` (`1.2.0-sprint2-5whys`) — **100% utuh, tidak diubah** (SHA-256: `41D4C42572CA788366A0483D59E6793C59254E208E95E83375C9F2F9D30BA539`)

---

## 1. Ringkasan Fitur yang Dibangun

### Gelombang 1 — Inti Deterministik 100% Tanpa AI
1. **Stack Ringan & Zero-Database (`Vite 6` + Vanilla ES Modules):**
   - Antarmuka responsif untuk desktop dan ponsel, seluruh aset memakai path relatif (`base: './'`, `./favicon.svg`), siap *auto-deploy* ke Vercel (`vercel.json`).
   - Logo & `public/favicon.svg` menampilkan ikon Segitiga LCI (`OPS` / `ORG` / `COM`) terpadu dengan rantai penalaran 4 tahap.
2. **Mesin Aturan Deterministik (`src/engine.js` — *pure functions*):**
   - Membaca `data/knowledge-base.json` (`3 FIL`, `16 PRN`, `12 GJL`, `27 VRK`, `20 AKR`, `21 MTD` [`16 OPS`, `3 ORG`, `2 COM`], `54 REF`).
   - Menerapkan rumus baku `scoring_rule_deterministic`: bobot AKR (`Primer = 2`, `Pendukung = 1`), bobot metode (`Primer = 2`, `Sekunder = 1`), normalisasi `0–100%` (`SkorMentah(m) / sum(2 * W(p)) * 100%`), dan *tie-breaker* (`primary_hits_count_desc` → `ops_first` → `mtd_id_asc`).
   - **Guardrail Anti-Lompat:** mesin menolak menghasilkan rekomendasi metode (`MTD`) apabila belum ada Akar Masalah (`AKR`) terkonfirmasi, dan antarmuka mewajibkan peninjauan Langkah 3 (`FIL → PRN`) sebelum membuka Langkah 4 (`MTD`).
   - **Pemisahan Keluaran Segitiga LCI:**
     - **Panel Utama (Lapangan — `OPS`):** menampilkan 5 kandidat teratas atau seluruh kandidat relevan (dikelompokkan *Kandidat Kuat ≥ 50%* dan *Kandidat Pendukung < 50%*), skor transparan, lencana prinsip cocok (`Primer`/`Sekunder`), prasyarat keras, 8 atribut lengkap (*expandable*), serta tautan sitasi primer (`REF`) yang dapat diklik.
     - **Panel Eskalasi Segitiga LCI (`ORG` / `COM`):** aktif otomatis apabila terdapat `AKR` bertanda `ORG`/`COM` atau metode `OPS` teratas memiliki ketergantungan lintas ranah (`ranah_lci_sekunder`), lengkap dengan teks peringatan baku dari `.ai-handoff/SPEC.md` dan kandidat metode pendukung `ORG`/`COM`.
3. **Antarmuka 4-Langkah Wizard (Bahasa Indonesia Baku):**
   - **Langkah 1 — Gejala Lapangan (`GJL`):** 4 kelompok katalog gejala (`Kelompok A–D`), kolom konteks proyek, input keluhan bebas maks. 600 karakter dengan penghitung langsung, dan tombol opsional *"Bantu Petakan Gejala (AI Opsional)"* dengan *fallback* halus.
   - **Langkah 2 — Penelusuran Akar Masalah dengan *5 Whys* (`GJL → Why 1..5 → AKR`):**
     - **Mode 5 Whys Terpandu (100% Tanpa AI):** formulir berjenjang *Why 1–3* (dapat ditambah hingga *Why 5* atau berhenti dini di *Why 3/4*), kotak pengingat *anti-blaming*, daftar pemantik diagnostik `VRK` (`Ya`/`Tidak` otomatis memicu kandidat `AKR` terkait atau dapat diadopsi menjadi pertanyaan *Why*), serta daftar centang konfirmasi `AKR` beserta lencana `OPS`/`ORG`/`COM`.
     - **Mode 5 Whys Interaktif (AI Minimal — Opsional):** terhubung ke `/api/ai-assist` (`five_whys_step` & `map_whys_to_akr`) dengan perpindahan halus kembali ke mode terpandu bila AI belum aktif.
   - **Langkah 3 — Landasan Filosofi & Prinsip (`FIL → PRN`):** gerbang pedagogis wajib sebelum daftar metode, menampilkan filosofi induk (*TFV*, *Lean Thinking*, *Respect & Kaizen*), Prinsip Primer & Pendukung beserta bobot kumulatif `W(p)`, dan transparansi rumus deterministik.
   - **Langkah 4 — Rekomendasi Multi-Metode, Eskalasi LCI, & Rujukan (`MTD` + `REF`):** panel multi-metode `OPS`, panel eskalasi `ORG`/`COM`, tombol opsional *"Susun Ringkasan Naratif (AI)"*, register rujukan primer terverifikasi (termasuk rujukan metodologi *5 Whys* `REF-009, REF-010, REF-052, REF-053, REF-054`), serta tombol **Ekspor *Decision Trace Report* (Markdown, JSON, & Salin Markdown)** yang merekam lengkap `GJL → Why 0..5 → VRK → AKR → FIL/PRN → MTD → REF`.
   - Dilengkapi *selector* **Uji Skenario** (4 skenario resmi dari `uji_telusur_skenario`) di bilah navigasi untuk demonstrasi cepat dan verifikasi QA.

### Gelombang 2 — Lapisan AI Asisten Minimal Opsional (`api/ai-assist.js`)
1. **Satu Vercel Serverless Function (`api/ai-assist.js`):**
   - Menggunakan `process.env.GEMINI_API_KEY` (hanya di server, **tidak pernah** masuk ke *bundle* klien) dan model `gemini-3.5-flash-lite` (`temperature: 0.2`, `responseMimeType: "application/json"`).
   - Mendukung seluruh aksi terkunci dari `.ai-handoff/SPEC.md`:
     - `intake_symptom` (keluhan maks. 600 karakter → maks. 3 kandidat `GJL`, dilarang menyebut metode)
     - `five_whys_step` (fasilitator *5 Whys* bertahap dengan *early-stop*, dilarang menyebut `AKR`/`PRN`/`MTD`)
     - `map_whys_to_akr` (usulan 1–3 kandidat `AKR`, memaksa `ranah_lci` dari `data/knowledge-base.json`, dilarang menyebut metode)
     - `explain_result` (narasi sintesis *strictly grounded* dengan validator *whitelist* kode sisi server)
     - `clarify_vrk` (klarifikasi pertanyaan `VRK` tanpa mengarahkan `Ya`/`Tidak` dan tanpa menyebut `AKR`/`PRN`/`MTD`)
2. **Proteksi & Validator (`src/validators.js`):**
   - *Rate limit* ringan per IP (`15` permintaan/jam per IP), *timeout* `8000 ms` (`AbortController`), validasi panjang input (`<= 600` karakter), validasi *whitelist* kode (`GJL`/`VRK`/`AKR`/`FIL`/`PRN`/`MTD`/`REF`) dan deteksi kebocoran metode, serta status rapi `ai_unavailable` (`fallback: true`) apabila `GEMINI_API_KEY` belum dipasang.
   - Terintegrasi ke *middleware* lokal `vite.config.js` (`configureServer` & `configurePreviewServer`) sehingga pengujian lokal di `127.0.0.1` bersih tanpa galat `404` di konsol browser.

---

## 2. Daftar Berkas yang Dibuat

| Berkas | Deskripsi |
|---|---|
| `package.json` | Konfigurasi proyek ES Modules, skrip `dev`, `build`, `preview`, dan `test` (`node --test`). |
| `package-lock.json` | Lockfile dependensi (`vite` saja di `devDependencies`, `0` vulnerabilities). |
| `vite.config.js` | Konfigurasi Vite (`base: './'`) + *middleware* lokal `/api/ai-assist` untuk `dev` dan `preview`. |
| `vercel.json` | Konfigurasi deployment statis Vercel (`dist`) + fungsi serverless `api/ai-assist.js`. |
| `.gitignore` | Pengecualian `node_modules/`, `dist/`, `.env*`, `.vercel/`. |
| `index.html` | Dokumen HTML utama dengan `./favicon.svg` relatif dan modul `./src/main.js`. |
| `public/favicon.svg` | Logo & favicon SVG profesional (ikon Segitiga LCI + rantai 4-tahap). |
| `src/engine.js` | Mesin aturan deterministik murni (*scoring*, *tie-breaker*, eskalasi LCI, pencocokan `REF`). |
| `src/validators.js` | Validator *whitelist* kode entitas, panjang input, dan guardrail anti-lompat/anti-halusinasi AI. |
| `src/report.js` | Generator *Decision Trace Report* (Markdown & JSON) + formatter inline Markdown aman XSS. |
| `src/main.js` | Antarmuka 4-langkah wizard deterministik-first + integrasi opsional `/api/ai-assist`. |
| `src/styles.css` | Stylesheet responsif bergaya akademik/teknik sipil dengan pewarnaan semantik `OPS`/`ORG`/`COM`. |
| `api/ai-assist.js` | Vercel Serverless Function untuk AI asisten minimal (`gemini-3.5-flash-lite`). |
| `tests/engine.test.js` | Unit tests keutuhan KB, guardrail anti-lompat, 4 *golden unit tests*, resolusi `VRK`, dan laporan ekspor. |
| `tests/fixtures-and-validators.test.js` | Unit tests struktur 10 kasus `UJI-01`–`UJI-10`, validator *whitelist* AI, dan endpoint `/api/ai-assist`. |

---

## 3. Hasil Verifikasi (`npm test`, `npm run build`, & Audit)

### A. Hasil `npm test` (`node --test tests/*.test.js`)
- **Total:** `15` tes — **`15` lulus, `0` gagal** (~130 ms):
  1. Keutuhan basis pengetahuan (`3 FIL`, `16 PRN`, `12 GJL`, `27 VRK`, `20 AKR`, `21 MTD` [`16 OPS`, `3 ORG`, `2 COM`], `54 REF`, `five_whys_methodology_refs`).
  2. Guardrail anti-lompat (`GJL` tanpa `AKR` diblokir).
  3. **Golden Unit Test #1** (*Skenario 1 — Making-Do & Jadwal Mingguan Meleset*): urutan, skor mentah, skor %, `primary_hits`, `secondary_hits`, `non_ops_top`, dan `escalations` cocok 100%.
  4. **Golden Unit Test #2** (*Skenario 2 — Trade Stacking & WIP Menumpuk*): cocok 100%.
  5. **Golden Unit Test #3** (*Skenario 3 — Logistik Proyek Padat & Eskalasi Pengadaan `COM`*): cocok 100%, eskalasi `AKR-20 [COM]` terpicu.
  6. **Golden Unit Test #4** (*Skenario 4 — Cacat Mutu, Variasi Regu, & Eskalasi Budaya `ORG`*): cocok 100%, eskalasi `AKR-18 [ORG]` terpicu.
  7. Resolusi deterministik `VRK` → `AKR`.
  8. Ekspor *Decision Trace Report* (Markdown & JSON) memuat lengkap `GJL → Why 1..N → AKR → FIL/PRN → MTD → REF`.
  9. Struktur & konsistensi 10 kasus uji `tests/fixtures/free-text-symptoms.json` (`UJI-01`–`UJI-10`), termasuk kesesuaian `VRK → AKR → FIL/PRN` dan eskalasi.
  10. Validasi panjang input (`<= 600` karakter).
  11. Validator *whitelist* `intake_symptom` (membuang `GJL-99`, membatasi maks. 3, menolak bocoran nama/kode metode).
  12. Validator *whitelist* `five_whys_step` (menolak bocoran kode `AKR`/`PRN`/`MTD` & nama metode).
  13. Validator *whitelist* `map_whys_to_akr` (membuang `AKR-99`, memaksa `ranah_lci` resmi dari `knowledge-base.json`).
  14. Validator *whitelist* `explain_result` (menolak kode palsu `MTD-99`, `PRN-99`, `REF-999`).
  15. Endpoint `/api/ai-assist`: `GET`/`POST` tanpa `GEMINI_API_KEY` mengembalikan `ai_unavailable` (`fallback: true`), menolak aksi tak valid (`400`), input `> 600` karakter (`400`), dan membatasi *rate limit* `15/jam` per IP.

### B. Hasil `npm run build` (`vite build`)
- Lulus **`0` error** dalam ~130 ms:
  - `dist/index.html` (`0.99 kB`, path relatif `./favicon.svg`, `./assets/...`)
  - `dist/favicon.svg` (`1.32 kB`)
  - `dist/assets/index-*.css` (`15.80 kB`)
  - `dist/assets/index-*.js` (`152.02 kB`, gzip `41.27 kB`)
- Audit *bundle*: `GEMINI_API_KEY` **tidak ditemukan** di berkas hasil *build* `dist/assets/*.js`.

### C. Verifikasi Probe Server Lokal (`http://127.0.0.1:5173`)
- `GET /` → `HTTP 200`
- `GET /favicon.svg` → `HTTP 200`
- `GET /api/ai-assist` → `HTTP 200` (`{"ok":true,"ai_available":false,"status":"ai_unavailable","model":"gemini-3.5-flash-lite"}`)
- `POST /api/ai-assist` (tanpa kunci API) → `HTTP 200` (`{"ok":false,"code":"ai_unavailable","fallback":true,...}`)

---

## 4. Cara Menjalankan Server Lokal untuk Uji Browser

Jalankan salah satu perintah berikut di terminal (jika PowerShell memblokir skrip `npm.ps1`, gunakan `npm.cmd`):

```powershell
# Mode pengembangan (hot reload + /api/ai-assist lokal)
npm.cmd run dev
# Buka browser: http://127.0.0.1:5173
```

Atau untuk menguji hasil *production build* (`dist/`):

```powershell
npm.cmd run build
npm.cmd run preview
# Buka browser: http://127.0.0.1:4173
```

Untuk menguji mode AI lokal (opsional — tidak wajib):
```powershell
$env:GEMINI_API_KEY="KUNCI_API_ANDA"
npm.cmd run dev
```

Untuk menjalankan ulang seluruh *unit tests*:
```powershell
npm.cmd test
```

---

## 5. Catatan Risiko & Batasan

1. **In-Memory Rate Limit pada Vercel Serverless:** Penyimpanan penghitung *rate limit* (`Map` per IP di `api/ai-assist.js`) bersifat *in-memory* per *warm instance* sesuai prinsip *zero-database*. Untuk skala trafik sangat tinggi di produksi, proteksi dapat ditingkatkan di tingkat *Vercel Firewall / Edge Rate Limiting*.
2. **Ketergantungan Model Gemini:** Pemanggilan AI sungguhan ke `gemini-3.5-flash-lite` belum diuji langsung karena tidak ada `GEMINI_API_KEY` pada lingkungan lokal. Namun, seluruh skema payload, timeout `8000 ms`, validator *whitelist*, dan *graceful fallback* `ai_unavailable` sudah terverifikasi lewat unit test dan probe HTTP lokal.
3. **Pelaksanaan `npm` di Windows PowerShell:** Di mesin Windows dengan kebijakan eksekusi skrip ketat (`ExecutionPolicy`), gunakan `npm.cmd` (bukan `npm`) saat menjalankan dari PowerShell.
4. **Catatan Data `REF-037` & `REF-047`:** Tanpa mengubah `data/knowledge-base.json`, *helper* `normalizeUrlForDisplay` di `src/engine.js` secara otomatis melengkapi kurung tutup `)` yang hilang pada tautan DOI ASCE saat ditampilkan sebagai tautan klik di antarmuka dan laporan.
