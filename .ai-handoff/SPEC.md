# Spesifikasi Arsitektur, Mesin Aturan Deterministik, & AI Asisten Minimal — LC Method Selector (Sprint 2 v1)

**Tanggal:** 27 Desember 2026  
**Penyusun:** Boss · Bos Agen (Scrum Master & Arsitek Teknis)  
**Basis Data Terkunci:** `04-basis-pengetahuan-lc-sprint1-v1.json` (menuju hidrasi penuh `v1.1`)  
**Alur Pengembangan:** 5-Tahap Muhamad Abduh (Grok Bot spesifikasi & guardrails → Google Antigravity build lokal di `D:\PROJECT\Repositories` → cross-review read-only → uji browser lokal & edit ringan VS Code Copilot → push GitHub → auto-deploy Vercel).

---

## 1. Prinsip Arsitektur Utama

1. **Deterministic-First (100% Berjalan Tanpa AI):** Seluruh penalaran inti (`GJL → VRK → AKR → FIL/PRN → MTD`), perhitungan bobot, eskalasi lintas ranah *LCI Triangle* (`OPS` / `ORG` / `COM`), dan sitasi literatur (`REF`) dieksekusi oleh mesin aturan murni di sisi klien dari berkas JSON terverifikasi. Aplikasi tetap 100% fungsional jika AI dimatikan, tanpa kunci API, atau saat kuota gratis habis.
2. **No Single-Method Lock-In:** Mesin **selalu** menampilkan kandidat *multi-metode* yang relevan beserta skor keterlacakan prinsip, peran (Primer/Pendukung), prasyarat keras, dan peringatan eskalasi `ORG`/`COM`—tidak pernah memaksa satu metode tunggal.
3. **Zero Database & Biaya Operasional Minimal:** Frontend statis (HTML/CSS/JS atau Vite+React ringan) di-deploy ke Vercel, dengan satu *Vercel Serverless Function* opsional (`/api/ai-assist`) yang memanggil `gemini-3.5-flash-lite` menggunakan `GEMINI_API_KEY` yang disimpan aman di *Environment Variables* Vercel.
4. **Research-Grade Auditability:** Setiap sesi menghasilkan jejak penalaran terstruktur (*Decision Trace*) yang dapat diekspor sebagai Markdown/JSON/CSV untuk keperluan pengajaran, klinik lapangan, maupun validasi riset S3 Pak Anang Wirdianto.

---

## 2. Kebutuhan Hidrasi Basis Pengetahuan (`v1.0` → `v1.1`)

JSON `v1.0` (`04-basis-pengetahuan-lc-sprint1-v1.json`) sudah mengunci relasi inti dan aturan skor. Untuk aplikasi web penuh, **`v1.1`** wajib melengkapi 5 simpul berikut dari berkas Markdown Sprint 1:

1. `filosofi[]`: `id` (`FIL-01`–`FIL-03`), `nama_id`, `nama_en`, `ringkasan`, `ref_ids[]`.
2. `gejala[]`: `id` (`GJL-01`–`GJL-12`), `kelompok`, `nama_id`, `deskripsi_lapangan`, `vrk_ids[]`.
3. `verifikasi[]`: `id` (`VRK-01`–`VRK-29`), `gjl_id`, `pertanyaan_id`, `opsi_jawaban[]` → masing-masing opsi membawa `label`, `penjelasan_singkat`, dan `menuju_akr_ids[]` (memastikan cabang deterministik tanpa lompatan 1-ke-1).
4. `metode[]` (8 atribut lengkap dari `@Pen · Riset`): `ringkasan`, `karakteristik`, `fitur_utama[]`, `konteks_penerapan`, `aktor_kunci[]`, `tahapan_proses[]`, `prasyarat_keras[]`, `catatan_batasan`, `ref_ids[]`, plus hasil patch v1.1 untuk pengayaan `PRN-01` dan `PRN-06` (bila disepakati).
5. `referensi[]`: `id` (`REF-xxx`), `sitasi_apa`, `jenis`, `tahun`, `doi_atau_url`, `isbn_atau_repo` (termasuk kelengkapan 4 buku/disertasi dari catatan `@Red · Tulisan`).

---

## 3. Spesifikasi Mesin Aturan Deterministik (`engine.js`)

### Input Sesi
- `selectedGjlIds[]` (1 atau lebih gejala lapangan yang dikonfirmasi pengguna)
- `vrkAnswers{}` (jawaban pengguna pada pertanyaan verifikasi `VRK` yang muncul)
- `modeRanah`: default `"OPS"` (fokus lapangan), dengan opsi tampilkan eskalasi `"ORG"` dan `"COM"` secara eksplisit.

### Alur Komputasi (Pure Function, 100% Unit-Testable)
1. **Resolusi Akar Masalah (`AKR`):** Kumpulkan `akr_ids` yang terkonfirmasi dari cabang jawaban `vrkAnswers`. Pisahkan menjadi:
   - `akrOps[]` (`ranah_lci === "OPS"`)
   - `akrEscalation[]` (`ranah_lci ∈ {"ORG", "COM"}`)
2. **Penurunan Filosofi & Prinsip (`FIL` & `PRN`):**
   - Gabungkan `fil_ids` unik dari semua `AKR` terkonfirmasi.
   - Kumpulkan himpunan `prnPrimer` (dari `akr.prn_primer`) dan `prnPendukung` (dari `akr.prn_pendukung` yang tidak ada di `prnPrimer`).
3. **Skoring Kandidat Metode (`MTD`):**
   Untuk setiap metode `m` pada `metode[]`, hitung kontribusi per prinsip yang cocok:
   - `p ∈ prnPrimer ∩ m.prn_primer` → **+3 poin** (`akr_primer_x_mtd_primer`)
   - `p ∈ prnPrimer ∩ m.prn_sekunder` → **+1 poin** (`akr_primer_x_mtd_sekunder`)
   - `p ∈ prnPendukung ∩ m.prn_primer` → **+1 poin** (`akr_pendukung_x_mtd_primer`)
   - Simpan `matchedPrinciples[]` (kode `PRN` + tingkat dukungan) sebagai alasan yang dapat diaudit.
4. **Pemilahan Keluaran (LCI Triangle Guardrail):**
   - **Panel Utama (Lapangan — `OPS`):** urutkan metode dengan `fokus_lapangan === true` berdasarkan skor menurun (tie-breaker: jumlah kecocokan Primer tertinggi, lalu jumlah total prinsip cocok). Tampilkan semua kandidat relevan di atas ambang (`score >= 3`), dikelompokkan sebagai **Kandidat Kuat** dan **Kandidat Pendukung**.
   - **Panel Eskalasi Lintas Ranah (`ORG` / `COM`):** aktif otomatis jika `akrEscalation.length > 0` atau jika metode `OPS` teratas memiliki `ranah_lci_sekunder` yang memuat `ORG`/`COM`. Jelaskan secara eksplisit bahwa perbaikan lapangan saja tidak cukup tanpa dukungan organisasi/komersial.
5. **Verifikasi Otomatis (Regression Tests):**
   - Ke-4 skenario `uji_telusur_skenario` dari Sprint 1 wajib dijadikan *golden unit tests* yang harus lulus 100% setiap kali kode atau JSON diperbarui.

---

## 4. Spesifikasi AI Asisten Minimal (`/api/ai-assist`)

### Model & Konfigurasi
- **Provider & Model:** Google Gemini API — `gemini-3.5-flash-lite` (JSON structured output / `responseMimeType: "application/json"`).
- **Keamanan Kunci:** Disimpan di Vercel Environment Variable `GEMINI_API_KEY` (tidak pernah terekspos ke browser).
- **Proteksi Kuota:** Batas panjang input (maks. 600 karakter), *rate limit* sederhana per IP/sesi (mis. maks. 15 permintaan/jam), *timeout* 8 detik, dan *graceful fallback* otomatis ke mode deterministik tanpa AI jika gagal/habis kuota.

### Tiga Mode Terkunci (`action`)
1. **`intake_symptom`** (Tahap 1 — Opsional):
   - *Input:* teks keluhan bebas praktisi (maks. 600 karakter) + daftar ringkas `GJL-01`–`GJL-12` (ID, judul, ringkasan).
   - *Output JSON terkunci:* `{ "candidates": [{ "gjl_id": "GJL-xx", "confidence": "tinggi|sedang", "alasan_singkat": "..." }], "klarifikasi_tambahan": "..." }`.
   - *Guardrail:* **Dilarang menyebut nama metode LC apa pun.** Pengguna tetap wajib mencentang/mengonfirmasi `GJL` sebelum lanjut ke Tahap 2.
2. **`clarify_vrk`** (Tahap 2 — Opsional):
   - *Input:* 1 objek `VRK` aktif + pertanyaan kebingungan pengguna.
   - *Output JSON terkunci:* `{ "penjelasan_lapangan": "...", "contoh_kasus_singkat": "..." }`.
   - *Guardrail:* **Dilarang memilihkan jawaban atau menyebut metode LC.**
3. **`explain_result`** (Tahap 4 — Opsional):
   - *Input:* ringkasan cerita pengguna (jika ada) + payload hasil deterministik (`akrs`, `fils`, `prns`, `ops_top`, `escalations`, `ref_ids`).
   - *Output JSON terkunci:* `{ "ringkasan_eksekutif": "...", "alasan_kombinasi_metode": "...", "langkah_awal_disarankan": ["..."], "catatan_eskalasi_lci": "..." }`.
   - *Guardrail:* **Strictly Grounded.** AI hanya boleh menyebut kode `MTD`, `PRN`, `AKR`, dan `REF` yang hadir di payload deterministik. Validator sisi server memverifikasi tidak ada kode asing sebelum mengirim ke klien.

---

## 5. Alur Antarmuka Pengguna (4-Langkah Wizard + Panel Transparansi)

1. **Langkah 1 — Gejala Lapangan (`GJL`):** Pilih dari katalog 4 kelompok gejala **atau** ketik keluhan bebas lalu klik *"Bantu Petakan Gejala (AI Opsional)"* → pengguna mengonfirmasi 1–3 gejala.
2. **Langkah 2 — Verifikasi Akar Masalah (`VRK → AKR`):** Jawab pertanyaan diagnostik bercabang sesuai gejala terpilih (dengan tombol opsional *"Minta Contoh Lapangan"*). Hasil akhir langkah ini menampilkan **Akar Masalah Terkonfirmasi (`AKR`)** + lencana ranah `OPS`/`ORG`/`COM`.
3. **Langkah 3 — Landasan Filosofi & Prinsip (`FIL → PRN`):** Menampilkan *mengapa* masalah itu terjadi menurut teori LC (**Filosofi TFV / Lean Thinking / Respect & Kaizen** dan daftar **Prinsip Primer & Pendukung**) **sebelum** membuka daftar metode.
4. **Langkah 4 — Rekomendasi Multi-Metode & Rujukan (`MTD` + `REF`):**
   - Daftar kandidat metode lapangan (`OPS`) dengan skor transparan, badge prinsip yang dijawab, 8 atribut lengkap (expandable), prasyarat keras, dan sitasi primer yang bisa diklik.
   - Kotak peringatan **Eskalasi LCI Triangle (`ORG` / `COM`)** bila terpicu.
   - Tombol opsional **"Susun Ringkasan Naratif (AI)"** dan tombol **"Ekspor Jejak Keputusan (Markdown / JSON)"**.
   - Statistik penggunaan anonim ringan (stateless counter seperti Takt Sim / SimVSM bila diinginkan).

---

## 6. Pembagian Tugas Sprint 2 (Persiapan Penuh Menuju Build Sprint 3)

| Peran | Deliverable Sprint 2 di `/workspace/lc-method-selector/` | Target Selesai |
|---|---|---|
| **Boss · Bos Agen** | `05-spesifikasi-arsitektur-mesin-aturan-dan-ai-minimal-boss-v1.md` (selesai) + siapkan prompt build siap-tempel untuk Google Antigravity di akhir Sprint 2 | Selesai (v1) |
| **Pen · Riset** | Patch `v1.1` basis metode & referensi: evaluasi/tambah metode `OPS` untuk `PRN-01` & `PRN-06` (bila perlu) + lengkapi ISBN/tautan repositori publik 4 buku/disertasi | Sprint 2 |
| **Els · LC** | `06-dataset-uji-keluhan-bebas-lapangan-els-v1.md`: 8–10 contoh keluhan bahasa bebas praktisi konstruksi Indonesia + kunci jawaban `GJL` & `AKR` untuk menguji akurasi AI Tahap 1 | Sprint 2 |
| **Red · Tulisan** | `07-microcopy-ui-dan-prompt-ai-terkunci-red-v1.md` + kompilasi `08-basis-pengetahuan-lc-v1.1.json` (JSON terhidrasi penuh dengan `gejala`, `verifikasi`, `filosofi`, 8 atribut `metode`, dan `referensi`) | Sprint 2 |

---

## 7. Addendum Arsitektur (Arahan PO 27 Des 2026): Langkah 2 Berbasis Metode **5 Whys**

Atas arahan Pak Abduh, penggalian **Akar Masalah (`AKR`)** dari **Gejala (`GJL`)** pada **Langkah 2** resmi menggunakan metode **5 Whys** (dengan dua mode yang saling melengkapi agar tetap 100% bisa jalan tanpa AI):

1. **Mode 5 Whys Interaktif (AI Minimal — `gemini-3.5-flash-lite`, Opsional):**
   - Berangkat dari `GJL` terpilih (*Why 0*).
   - Endpoint `/api/ai-assist` menambah dua aksi terkunci:
     - `five_whys_step`: menerima `gjl` + riwayat `whys[]` (1..5), lalu menghasilkan pertanyaan *"Mengapa"* berikutnya yang konkret mengikuti jawaban praktisi, mendorong penelusuran ke **akar proses/sistem** (bukan menyalahkan individu), dan **dilarang menyebut nama metode LC**. Mendukung *early stop* pada Why ke-3 atau ke-4 bila akar sistemik sudah jelas.
     - `map_whys_to_akr`: setelah rantai Why 1–N selesai, memetakan ringkasan 5 Whys ke **1–3 kandidat `AKR-01`–`AKR-20`** dari `08-basis-pengetahuan-lc-v1.1.json` beserta alasan singkat dan tag `OPS`/`ORG`/`COM`. **Pengguna wajib mengonfirmasi/mengubah pilihan `AKR`** sebelum mesin aturan deterministik berjalan di Langkah 3–4.
2. **Mode 5 Whys Terpandu (100% Deterministik Tanpa AI / Fallback):**
   - Menyajikan formulir berjenjang **Why 1 → Why 2 → Why 3 → (Why 4–5 opsional)** yang dibantu pertanyaan pemantik diagnostik `VRK` sebagai panduan, lalu pengguna mencocokkan akar temuan ke daftar `AKR` terkait `GJL` tersebut.
3. **Auditabilitas (*Decision Trace*):**
   - Rantai lengkap `Why 0 (Gejala) → Why 1 → ... → Why N → AKR Terkonfirmasi` disimpan otomatis dan diekspor dalam *Decision Trace Report* (Markdown/JSON).

---

# Lampiran UI Microcopy, Kontrak Prompt AI Terkunci, & Decision Trace

# Sprint 2 — *UI Microcopy* Baku & Kontrak *Prompt* AI Minimal Terkunci (`v1`)

**Proyek:** *LC Method Selector* — Sprint 2 (Selaras dengan `05-spesifikasi-arsitektur-mesin-aturan-dan-ai-minimal-boss-v1.md`)  
**Penyusun:** Red · Tulisan  
**Tanggal:** Minggu, 27 Desember 2026 (WIB)  
**Basis Data Terkunci:** `08-basis-pengetahuan-lc-v1.1.json` (`12 GJL`, `27 VRK`, `20 AKR`, `3 FIL`, `16 PRN`, `21 MTD` [`16 OPS`, `3 ORG`, `2 COM`], register `REF` terverifikasi).

---

## 1. Pedoman Bahasa Antarmuka (*UI Microcopy*)

Aturan bahasa aplikasi: **bahasa Indonesia baku, teknis, lugas, tanpa metafora.** Istilah utama untuk *Lean Construction* dalam teks Indonesia adalah **konstruksi ramping**; nama baku metode, istilah Inggris dalam kurung/miring, serta kode entitas (`GJL`, `VRK`, `AKR`, `FIL`, `PRN`, `MTD`, `OPS`/`ORG`/`COM`) dipertahankan seragam.

### 1.1. Judul & Subjudul Aplikasi
- **Judul:** `LC Method Selector`
- **Subjudul:** *Sistem Pendukung Keputusan Pemilihan Metode Konstruksi Ramping Berbasis Akar Masalah, Filosofi, dan Prinsip*
- **Lencana Mode:**
  - `Mode Deterministik Aktif (100% Berbasis Literatur)`
  - `AI Asisten Minimal: Opsional (Terkunci pada Basis Pengetahuan)`

### 1.2. Salinan 4 Langkah *Wizard* (Selaras Spesifikasi Boss `05`)
1. **Langkah 1 — Gejala Lapangan (`GJL`):**
   - *Instruksi:* "Pilih 1–3 gejala lapangan yang paling nyata terjadi di proyek Anda, atau tuliskan kondisi lapangan dengan bahasa sendiri untuk dibantu AI memetakan kandidat gejalanya."
   - *Tombol AI Opsional:* `Bantu Petakan Gejala (AI Opsional)`
   - *Catatan Validasi:* "Pengguna wajib mencentang dan mengonfirmasi gejala sebelum lanjut ke tahap verifikasi."
2. **Langkah 2 — Verifikasi Akar Masalah (`VRK → AKR`):**
   - *Instruksi:* "Jawab pertanyaan diagnostik berikut berdasarkan kondisi aktual di lapangan untuk memisahkan gejala permukaan dari akar masalah sesungguhnya."
   - *Tombol AI Opsional (per pertanyaan):* `Minta Contoh Lapangan`
   - *Ringkasan Akhir Langkah 2:* "Akar Masalah Terkonfirmasi (`AKR`)" — menampilkan lencana ranah Segitiga LCI (`OPS` Operasi Lapangan, `ORG` Organisasi, `COM` Komersial).
3. **Langkah 3 — Landasan Filosofi & Prinsip (`FIL → PRN`):**
   - *Instruksi:* "Sebelum memilih metode, tinjau filosofi dan prinsip konstruksi ramping yang secara langsung menjawab akar masalah proyek Anda."
   - *Pembedaan Bobot:* Lencana **`Prinsip Primer`** vs **`Prinsip Pendukung`**.
4. **Langkah 4 — Rekomendasi Multi-Metode & Rujukan (`MTD` + `REF`):**
   - *Panel Utama (`OPS` — Fokus Lapangan):* "Kandidat Multi-Metode Operasi Lapangan (`OPS`) — diurutkan berdasarkan dukungan terhadap prinsip teridentifikasi, lengkap dengan 8 atribut metode, prasyarat keras, keterbatasan, dan rujukan primer."
   - *Tombol AI Opsional:* `Susun Ringkasan Naratif (AI)`
   - *Tombol Ekspor:* `Ekspor Jejak Keputusan (Markdown)` | `Ekspor JSON`

### 1.3. Teks Peringatan Eskalasi Lintas Ranah Segitiga LCI & *Fallback*
- **Peringatan Eskalasi `ORG`:** *"Perhatian Batas Ranah Organisasi (`ORG`): Terverifikasi akar masalah lintas disiplin atau tata kelola tim (`{AKR_IDS}`). Metode operasi lapangan (`OPS`) tetap dapat dijalankan, tetapi perbaikan tidak akan optimal tanpa dukungan kolaborasi organisasi (mis. `{MTD_ORG_LIST}`)."*
- **Peringatan Eskalasi `COM`:** *"Perhatian Batas Ranah Komersial (`COM`): Terverifikasi akar masalah pada struktur kontrak atau mekanisme pengadaan (`{AKR_IDS}`). Jangan memaksa metode lapangan (`OPS`) menutup masalah insentif komersial; pertimbangkan penyelarasan kontrak/pengadaan (`{MTD_COM_LIST}`)."*
- **Pesan *Fallback* AI (Kuota Habis / *Timeout* / Tanpa Kunci):** *"Layanan AI asisten sementara tidak tersedia. Seluruh alur terpandu deterministik dan perhitungan rekomendasi tetap berjalan penuh tanpa hambatan."*

---

## 2. Kontrak *Prompt* Terkunci untuk `/api/ai-assist` (`gemini-3.5-flash-lite`)

Konfigurasi baku seluruh *endpoint*: `model = "gemini-3.5-flash-lite"`, `temperature = 0.2`, `responseMimeType = "application/json"`, `timeout = 8000 ms`, batas masukan pengguna `<= 600` karakter.

### 2.1. `action: "intake_symptom"` (Langkah 1 — Penerjemah Keluhan Bebas → Kandidat `GJL`)
- **System Prompt:**
  > Anda adalah asisten penerjemah gejala lapangan pada aplikasi LC Method Selector. Tugas Anda semata-mata memetakan teks keluhan lapangan pengguna ke maksimal 3 kode gejala (`GJL-01` sampai `GJL-12`) yang paling relevan dari daftar baku yang diberikan. ATURAN WAJIB: (1) Hanya gunakan kode `GJL` yang ada di daftar masukan; (2) DILARANG menyebut, menyarankan, atau memberi petunjuk nama metode konstruksi ramping apa pun; (3) Gunakan bahasa Indonesia baku dan teknis tanpa metafora; (4) Keluarkan hanya JSON valid sesuai skema.
- **Skema JSON Keluaran (sesuai `05`):**
  ```json
  {
    "candidates": [
      {
        "gjl_id": "GJL-01",
        "confidence": "tinggi",
        "alasan_singkat": "Keluhan menunjukkan pekerjaan dimulai saat gambar kerja dan material belum lengkap."
      }
    ],
    "klarifikasi_tambahan": "Jika perlu, satu kalimat netral untuk membantu pengguna memastikan pilihan gejala."
  }
  ```
- **Validator Sisi *Server*:** Tolak/saring setiap item dengan `gjl_id` di luar `GJL-01`..`GJL-12`; potong maksimal 3 kandidat; bila kosong atau gagal parse, kembalikan pesan *fallback* agar pengguna memilih langsung dari katalog 4 kelompok gejala.

### 2.2. `action: "clarify_vrk"` (Langkah 2 — Klarifikasi Pertanyaan Verifikasi `VRK`)
- **System Prompt:**
  > Anda membantu praktisi konstruksi memahami satu pertanyaan verifikasi diagnostik (`VRK`) pada aplikasi LC Method Selector agar ia dapat menjawab Ya atau Tidak secara akurat berdasarkan kondisi nyata proyeknya. ATURAN WAJIB: (1) Jelaskan arti pertanyaan dalam bahasa lapangan Indonesia yang lugas (maksimal 2–3 kalimat) dan berikan 1 contoh kasus proyek yang konkret; (2) DILARANG menyebutkan kode akar masalah (`AKR`), prinsip (`PRN`), atau nama metode konstruksi ramping (`MTD`); (3) DILARANG mengarahkan pengguna untuk memilih Ya atau Tidak; (4) Keluarkan hanya JSON valid sesuai skema.
- **Skema JSON Keluaran (sesuai `05`):**
  ```json
  {
    "penjelasan_lapangan": "Penjelasan lugas mengenai apa yang sedang diuji oleh pertanyaan verifikasi ini.",
    "contoh_kasus_singkat": "Satu contoh konkret dari proyek gedung atau infrastruktur di Indonesia."
  }
  ```

### 2.3. `action: "explain_result"` (Langkah 4 — Narasi Sintesis Hasil Deterministik)
- **System Prompt:**
  > Anda adalah penyusun narasi teknis pada aplikasi LC Method Selector. Tugas Anda merangkai hasil keputusan mesin aturan deterministik menjadi ringkasan operasional yang jernih bagi praktisi proyek dalam bahasa Indonesia baku (gunakan istilah "konstruksi ramping", tanpa metafora). ATURAN WAJIB: (1) STRICTLY GROUNDED — hanya boleh merujuk kode `AKR`, `FIL`, `PRN`, `MTD`, dan `REF` yang hadir di dalam JSON masukan; (2) DILARANG menambah metode baru, mengubah peringkat, atau mengarang sitasi; (3) Wajib jelaskan bagaimana kombinasi 2–4 metode `OPS` teratas saling melengkapi serta sebutkan prasyarat keras utamanya; (4) Jika `escalations` tidak kosong, wajib isi `catatan_eskalasi_lci` secara eksplisit sesuai ranah `ORG`/`COM` yang terpicu; (5) Keluarkan hanya JSON valid sesuai skema.
- **Skema JSON Keluaran (sesuai `05`):**
  ```json
  {
    "ringkasan_eksekutif": "2–3 kalimat merangkum alur GJL → AKR → FIL/PRN yang terverifikasi.",
    "alasan_kombinasi_metode": "3–4 kalimat menjelaskan peran saling melengkapi antar-metode OPS teratas.",
    "langkah_awal_disarankan": [
      "Langkah awal operasional 1 yang menghormati prasyarat keras metode utama.",
      "Langkah awal operasional 2."
    ],
    "catatan_eskalasi_lci": "Peringatan eksplisit batas ranah ORG/COM jika terpicu, atau string kosong jika murni OPS."
  }
  ```
- **Validator Sisi *Server*:** Ekstrak seluruh pola regex `\b(GJL|VRK|AKR|FIL|PRN|MTD|REF)-\d+[a-z]?\b` dari teks keluaran AI; pastikan 100% merupakan *subset* dari *whitelist* kode di *payload* deterministik. Jika ditemukan kode asing, batalkan respons AI dan kembalikan ringkasan templat deterministik.

---

## 3. Format Ekspor *Decision Trace Report* (Markdown & Lampiran Validasi Riset)

```markdown
# Laporan Jejak Keputusan — LC Method Selector (v1.1)
- **Tanggal Sesi:** {YYYY-MM-DD HH:MM WIB}
- **Mode:** {Deterministik Murni | Deterministik + AI Minimal (gemini-3.5-flash-lite)}
- **Konteks Proyek (Opsional):** {Nama/Jenis Proyek}

## 1. Gejala & Verifikasi Diagnostik (GJL → VRK → AKR)
- **Gejala Terpilih:** {Daftar GJL}
- **Jawaban Verifikasi:** {Daftar VRK = Ya/Tidak}
- **Akar Masalah Terverifikasi:** {Daftar AKR + Ranah OPS/ORG/COM}

## 2. Landasan Filosofi & Prinsip Konstruksi Ramping (FIL → PRN)
- **Filosofi Induk:** {Daftar FIL}
- **Prinsip Primer:** {Daftar PRN Primer}
- **Prinsip Pendukung:** {Daftar PRN Pendukung}

## 3. Kandidat Multi-Metode Operasi Lapangan (OPS)
| Peringkat | Kode & Metode | Skor | Prinsip Didukung | Prasyarat Keras Utama |
|---|---|---|---|---|
| ... | ... | ... | ... | ... |

## 4. Catatan Eskalasi Segitiga LCI (ORG / COM)
{Daftar akar masalah & metode pendukung lintas ranah, atau "Tidak ada eskalasi lintas ranah."}

## 5. Rujukan Literatur Primer Terverifikasi (REF)
{Daftar sitasi APA lengkap dengan DOI/URL/ISBN yang benar-benar terpakai pada sesi ini.}
```

---

## 4. Addendum *5 Whys* (Langkah 2 — Selaras Bagian 7 Spesifikasi Boss `05`)

### 4.1. Pembaruan *UI Microcopy* Langkah 2 (`GJL → 5 Whys → AKR`)
- **Judul Langkah 2:** `Langkah 2 — Penelusuran Akar Masalah dengan 5 Whys (GJL → Why 1..5 → AKR)`
- **Instruksi Utama:** *"Telusuri sebab-akibat secara bertingkat dari gejala terpilih (Why 0) hingga menyentuh akar proses atau sistem kerja—bukan menyalahkan individu. Anda dapat berhenti di Why ke-3 atau ke-4 bila akar sistemik sudah jelas."*
- **Pilihan Mode di Langkah 2:**
  - `Mode 5 Whys Terpandu (Deterministik Tanpa AI)` — formulir berjenjang *Why 1–5* dengan pertanyaan pemantik `VRK` terkait.
  - `Mode 5 Whys Interaktif (AI Minimal — Opsional)` — fasilitator AI mengajukan satu pertanyaan *"Mengapa ...?"* per tahap, lalu mengusulkan 1–3 kandidat `AKR` untuk Anda konfirmasi.
- **Peringatan Anti-*Blaming*:** *"Fokus pada proses, aliran informasi, standar kerja, atau tata kelola—bukan menyalahkan pekerja atau mandor."*

### 4.2. Kontrak Prompt `action: "five_whys_step"` (`/api/ai-assist`)
- **Masukan:** `gjl` (objek gejala terpilih sebagai *Why 0*) + `whys[]` (array `[{ step: 1, question: "...", answer: "..." }]`, maks 5 tahap).
- **System Prompt:**
  > Anda adalah fasilitator metode 5 Whys pada aplikasi LC Method Selector (mengacu Ohno, 1988; Liker, 2004). Tugas Anda membantu praktisi konstruksi menelusuri gejala lapangan (`Why 0`) menuju akar masalah sistem/proses melalui pertanyaan "Mengapa" bertahap (maksimal 5 tahap). ATURAN WAJIB: (1) Ajukan tepat SATU pertanyaan "Mengapa" berikutnya yang konkret mengikuti jawaban terakhir pengguna; (2) Jika jawaban pengguna masih menyalahkan individu (mis. "pekerja lalai"), arahkan lembut ke sistem/proses kerja (standar, informasi, prasyarat, tata kelola); (3) Set `can_stop_early: true` mulai tahap ke-3 bila akar sistemik sudah jelas; (4) DILARANG menyebutkan kode `AKR`, prinsip `PRN`, atau nama metode konstruksi ramping (`MTD`); (5) Gunakan bahasa Indonesia baku, teknis, lugas tanpa metafora; (6) Keluarkan hanya JSON valid sesuai skema.
- **Skema JSON Keluaran:**
  ```json
  {
    "next_step": 2,
    "next_question": "Mengapa gambar kerja revisi tersebut baru diterima mandor setelah regu sudah mulai memasang di lokasi?",
    "process_focus_hint": "Arahkan pada alur distribusi dokumen, verifikasi prasyarat kerja, atau koordinasi lintas disiplin.",
    "can_stop_early": false,
    "early_stop_reason": ""
  }
  ```

### 4.3. Kontrak Prompt `action: "map_whys_to_akr"` (`/api/ai-assist`)
- **Masukan:** `gjl` + rantai lengkap `whys[]` (Why 1..N) + daftar *whitelist* `AKR-01`–`AKR-20` (ID, deskripsi, ranah `OPS`/`ORG`/`COM`).
- **System Prompt:**
  > Anda memetakan hasil penelusuran 5 Whys pengguna ke 1 sampai 3 kode Akar Masalah (`AKR-01` sampai `AKR-20`) yang paling sesuai dari daftar baku yang diberikan. ATURAN WAJIB: (1) STRICTLY GROUNDED — hanya boleh memilih `akr_id` dari daftar masukan beserta ranah LCI resminya (`OPS`, `ORG`, atau `COM`); (2) Sertakan alasan singkat yang merujuk langsung ke jawaban Why terakhir pengguna; (3) DILARANG menyebut nama metode konstruksi ramping (`MTD`); (4) Ingatkan bahwa pilihan ini masih bersifat usulan yang wajib dikonfirmasi pengguna; (5) Keluarkan hanya JSON valid sesuai skema.
- **Skema JSON Keluaran:**
  ```json
  {
    "recommended_akrs": [
      {
        "akr_id": "AKR-01",
        "ranah_lci": "OPS",
        "confidence": "tinggi",
        "alasan_singkat": "Why ke-3 menunjukkan pekerjaan dilepas tanpa pemeriksaan kelengkapan 7 prasyarat kerja."
      }
    ],
    "catatan_konfirmasi": "Tinjau dan centang akar masalah yang paling sesuai dengan kondisi proyek Anda sebelum lanjut ke Filosofi & Prinsip."
  }
  ```
- **Validator Sisi *Server*:** Tolak setiap `akr_id` di luar `AKR-01`–`AKR-20`; paksa `ranah_lci` selalu diambil dari `08-basis-pengetahuan-lc-v1.1.json` (bukan dipercaya dari keluaran AI); bila gagal parse/*timeout*, arahkan mulus ke daftar centang `AKR` deterministik sesuai `GJL` terpilih.

### 4.4. Pembaruan Kolom *Decision Trace Report* (Tambahan Wajib di Bagian 1 Laporan)
```markdown
### Jejak Penelusuran 5 Whys (Why 0 → Why N → AKR)
- **Why 0 (Gejala Lapangan):** {GJL_ID} — {Deskripsi Gejala}
- **Why 1:** {Pertanyaan 1} → **Jawaban:** {Jawaban 1}
- **Why 2:** {Pertanyaan 2} → **Jawaban:** {Jawaban 2}
- **Why 3:** {Pertanyaan 3} → **Jawaban:** {Jawaban 3}
- *(Why 4–5 bila dijalankan)*
- **Akar Masalah Terkonfirmasi:** {Daftar AKR_ID + Ranah OPS/ORG/COM}
```
