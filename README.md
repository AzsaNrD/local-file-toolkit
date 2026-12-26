# Local File Toolkit

Kumpulan 32 tools buat ngurusin PDF, gambar, dan dokumen Office yang jalan di komputermu sendiri. Nggak perlu akun, nggak ada upload, nggak ada batas pemakaian.

Kalau pakai iLovePDF atau Smallpdf, file kamu dikirim dulu ke server mereka. Di sini nggak begitu. Sebagian besar tools jalan langsung di browser. Beberapa lainnya memanggil program yang sudah terpasang di komputermu (Microsoft Office, LibreOffice, Ghostscript), tapi tetap di komputer yang sama. File-nya nggak pernah keluar.

## Download

| Sistem operasi | Cara paling gampang |
|----------------|---------------------|
| **Windows** | Download `Local File Toolkit Setup x.y.z.exe` dari halaman [Releases](https://github.com/AzsaNrD/local-file-toolkit/releases), lalu double click. Nggak perlu install Node.js atau npm. Langkahnya ada di [Windows](#windows). |
| **macOS** | Belum ada installer. Jalankan dari source code lewat Terminal. Langkahnya ada di [macOS](#macos). |
| **Linux** | Belum ada installer. Jalankan dari source code lewat terminal. Langkahnya ada di [Linux](#linux). |

## Daftar isi

- [Daftar tools](#daftar-tools)
- [Instalasi dan cara menjalankan](#instalasi-dan-cara-menjalankan)
  - [Windows](#windows)
  - [macOS](#macos)
  - [Linux](#linux)
- [Cara pakai tools-nya](#cara-pakai-tools-nya)
- [Program tambahan (opsional)](#program-tambahan-opsional)
- [Install sebagai aplikasi dan pakai offline](#install-sebagai-aplikasi-dan-pakai-offline)
- [Kalau ada masalah](#kalau-ada-masalah)
- [Buat developer](#buat-developer)
- [Soal privasi](#soal-privasi)
- [Dukung project ini](#dukung-project-ini)
- [Lisensi](#lisensi)

## Daftar tools

**Edit dan tandai**: Edit PDF (ubah, geser, atau hapus teks, tambah teks, gambar, stabilo, dan bentuk), Watermark PDF, Fill PDF form, Page numbers, Sign PDF, Redact PDF.

**Halaman**: Merge PDF, Split PDF, Delete pages, Replace pages, Rotate PDF, Reorder pages, Pages per sheet (termasuk booklet), Crop PDF.

**Konversi dan kompres**: Make PDF searchable (OCR), Extract text, Compress PDF, PDF to images, Images to PDF, Office to PDF, PDF to Word, Extract images.

**Proteksi dan info**: PDF Properties, Protect or unlock PDF, Edit PDF properties, Compare PDFs.

**Gambar**: Compress image, Resize image, Convert image format, Remove image metadata, Crop image.

**File**: Batch rename.

## Instalasi dan cara menjalankan

Setiap sistem operasi punya langkah lengkapnya sendiri: prerequisites, install, menjalankan, menghentikan, dan update.

### Windows

Ada dua cara. Cara 1 paling gampang, dan nggak butuh Node.js atau npm sama sekali.

#### Cara 1: pakai installer (disarankan)

**Prerequisites:** nggak ada. Node.js dan server-nya sudah ikut di dalam installer. Aman dipakai di komputer yang belum atau sudah terinstall Node.js, dan nggak bentrok dengan versi Node.js yang kamu punya.

1. Download `Local File Toolkit Setup x.y.z.exe` dari halaman [Releases](https://github.com/AzsaNrD/local-file-toolkit/releases).
2. Double click file-nya.
3. Kalau muncul layar biru **SmartScreen**, klik **More info**, lalu **Run anyway**. Peringatan ini muncul karena installer-nya belum ditandatangani sertifikat berbayar, jadi bukan berarti ada yang salah dengan filenya.
4. Pilih folder instalasi, lalu ikuti wizard sampai selesai.
5. Buka **Local File Toolkit** dari shortcut di Desktop atau Start Menu.

**Update:** download installer versi terbaru dari Releases, lalu jalankan. Kalau versi lama masih ada, installer akan menggantinya. Mulai v0.1.2, aplikasi menampilkan banner "Version x.y.z is available" di halaman utama kalau ada rilis baru, dengan tombol **View release** yang membuka halaman Releases. Aplikasi nggak mengunduh atau memasang update sendiri. Pengecekannya bisa dimatikan, lihat [Soal privasi](#soal-privasi).

**Uninstall:** Settings, Apps, Installed apps, lalu cari **Local File Toolkit**.

Buat dipakai di komputer lain, cukup salin file `.exe` installer-nya.

#### Cara 2: dari source code

**Prerequisites:** Node.js 20.9 ke atas (sudah termasuk npm). Git juga dibutuhkan kalau mau clone repo-nya. Kalau repo-nya kamu download sebagai ZIP, Git nggak perlu.

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

Atau download installer-nya langsung dari [nodejs.org](https://nodejs.org) dan [git-scm.com](https://git-scm.com). Tutup lalu buka ulang terminal setelah install, lalu cek:

```powershell
node -v
npm -v
```

`node -v` harus menampilkan `v20.9.0` atau lebih baru.

**Install dan jalankan, pakai file `.bat`:**

1. Download atau clone repo-nya, lalu buka foldernya.
2. Double click **`Jalankan Local File Toolkit.bat`**.
3. Di pertama kali jalan, file ini akan install dependencies dan build aplikasinya. Tunggu beberapa menit.
4. Browser kebuka sendiri di `http://localhost:3000`.

**Menghentikan:** tutup jendela hitamnya.

**Update:** ambil source code terbaru (`git pull`, atau download ZIP-nya lagi), lalu jalankan `.bat` seperti biasa. File ini akan build ulang otomatis kalau source code berubah. Buat maksa build ulang, jalankan `Jalankan Local File Toolkit.bat rebuild` dari terminal.

**Atau lewat terminal:**

```powershell
git clone https://github.com/AzsaNrD/local-file-toolkit.git
cd local-file-toolkit
npm install
npm run build
npm run start
```

Lalu buka [http://localhost:3000](http://localhost:3000). Tekan `Ctrl+C` di terminal buat menghentikan.

### macOS

Belum ada installer buat macOS, jadi aplikasinya dijalankan dari source code lewat Terminal. Semua tools yang jalan di browser bisa dipakai penuh. PDF to Word nggak tersedia di macOS (lihat [Program tambahan](#program-tambahan-opsional)).

**Prerequisites:** Node.js 20.9 ke atas dan Git.

1. Buka **Terminal**: tekan `Cmd + Space`, ketik `Terminal`, lalu Enter.
2. Install [Homebrew](https://brew.sh) kalau belum punya. Cek dulu dengan `brew -v`. Kalau muncul `command not found`, jalankan:
   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```
   Di akhir proses, Homebrew menampilkan beberapa baris "Next steps". Jalankan baris itu supaya `brew` dikenali.
3. Install Node.js dan Git:
   ```bash
   brew install node git
   ```
4. Cek hasilnya:
   ```bash
   node -v
   npm -v
   git --version
   ```
   `node -v` harus menampilkan `v20.9.0` atau lebih baru.

**Install:**

```bash
git clone https://github.com/AzsaNrD/local-file-toolkit.git
cd local-file-toolkit
npm install
npm run build
```

**Menjalankan:**

```bash
npm run start
```

Lalu buka [http://localhost:3000](http://localhost:3000) di browser.

**Menghentikan:** tekan `Ctrl+C` di Terminal.

**Lain kali, jalankan lagi:**

```bash
cd local-file-toolkit
npm run start
```

**Update:**

```bash
cd local-file-toolkit
git pull
npm install
npm run build
```

Kalau Node.js dan Git sudah terinstall dari dulu, lewati langkah 2 sampai 4 dan langsung ke **Install**.

### Linux

Belum ada installer buat Linux, jadi aplikasinya dijalankan dari source code lewat terminal. Contoh di bawah pakai Debian atau Ubuntu. Di distro lain, pakai package manager bawaannya.

**Prerequisites:** Node.js 20.9 ke atas dan Git.

```bash
sudo apt install git
```

Buat Node.js, jangan pakai `apt install nodejs` begitu saja, karena versi di repository bawaan sering lebih lama dari 20.9. Install lewat [nodejs.org](https://nodejs.org/en/download) atau [nvm](https://github.com/nvm-sh/nvm). Cek hasilnya:

```bash
node -v
npm -v
git --version
```

**Install:**

```bash
git clone https://github.com/AzsaNrD/local-file-toolkit.git
cd local-file-toolkit
npm install
npm run build
```

**Menjalankan:**

```bash
npm run start
```

Lalu buka [http://localhost:3000](http://localhost:3000) di browser.

**Menghentikan:** tekan `Ctrl+C` di terminal.

**Update:**

```bash
cd local-file-toolkit
git pull
npm install
npm run build
```

## Cara pakai tools-nya

Langkahnya sama di semua sistem operasi. Aplikasinya tersedia dalam bahasa Inggris dan Indonesia: klik **EN / ID** di sebelah tombol tema buat menggantinya. Nama tombol di README ini memakai versi Inggris.

1. Buka halaman utama. Bingung mau pakai tools yang mana? Drop file-nya di mana saja di halaman itu, nanti yang tampil cuma tools yang bisa membukanya. Bisa juga cari tools lewat kolom search (tekan `/` atau `Ctrl+K` biar langsung bisa ngetik, di macOS bisa juga `Cmd+K`), atau filter per kelompok, misalnya Edit and mark atau Pages. Di halaman tools, daftar lengkapnya ada di sisi kiri (di HP, lewat tombol menu).
2. Klik kartu tools yang kamu mau. Tools yang sering dipakai bisa disematkan lewat ikon pin di pojok kartunya.
3. Drag and drop file ke area yang tersedia, atau klik area itu buat pilih file.
4. Atur opsinya kalau ada. Kalau tombol utama masih mati, lihat teks kecil di sebelahnya. Di situ tertulis apa yang kurang, misalnya "Add at least 2 PDFs to merge."
5. Klik tombol utamanya. Progress bar menampilkan persentase dan sudah berapa detik berjalan. Kalau filenya banyak, kelihatan juga file mana yang lagi diproses. Berubah pikiran? Klik **Cancel**, file dan pilihanmu tetap ada.
6. Di layar hasil, kamu bisa ganti nama file dulu (ekstensinya tetap), lalu klik **Download**. Kalau hasilnya banyak, pakai **Download all as ZIP**.
7. Hasilnya bisa langsung dipakai di tools lain lewat **Use in another tool**, jadi nggak perlu download dan upload ulang. Hasilnya kurang pas? **Change options** (atau **Back to editing**) membawa kamu balik tanpa perlu memasukkan file lagi. Mau mulai dari awal? Klik **Start over**.

### Edit PDF: apa yang bisa dan nggak bisa

- Klik teks buat memilih, double click buat mengubah kata-katanya, drag buat menggeser. Font, ukuran, warna, tebal, miring, dan perataan diatur di panel kanan.
- Kalau huruf yang kamu ketik ada di font bawaan PDF-nya, hasilnya pakai font yang sama. Kalau nggak ada, aplikasi memakai font pengganti yang lebar hurufnya setara, dan memberi tahu kamu.
- Gambar dan bentuk yang sudah ada di PDF juga bisa dipilih, digeser, diubah ukurannya lewat sudutnya, atau dihapus. Data gambarnya nggak dikompres ulang, jadi kualitasnya tetap. Garis dan bentuk yang saling menempel dianggap satu gambar (misalnya garis tabel atau grafik). Teks di atasnya terpisah, jadi nggak ikut bergeser.
- Teks menyesuaikan baris di dalam paragrafnya sendiri. Paragraf di bawahnya nggak ikut terdorong, dan teks nggak mengalir ke halaman berikutnya. Kalau perubahannya besar, pakai bagian **Bigger changes: edit in Word** di halaman yang sama (butuh Microsoft Word di Windows).
- PDF hasil scan isinya satu gambar besar, jadi tulisannya nggak bisa diubah. Klik gambarnya dulu kalau mau menggesernya. Kamu tetap bisa menambah teks, gambar, dan bentuk di atasnya.
- Jangan pakai kotak dari Edit PDF buat menutupi data rahasia, karena teks di bawahnya masih ada. Pakai **Redact PDF**.

### File besar

Nggak ada batas ukuran file. Kalau file-nya besar (di atas 50 atau 100 MB, tergantung tools-nya), aplikasi menampilkan peringatan, tapi kamu tetap bisa lanjut. Batas sebenarnya adalah memori komputermu dan browser: file dibaca utuh ke memori, jadi file yang terlalu besar bisa bikin tab berhenti merespons. Batas jumlah file per proses tetap ada.

## Program tambahan (opsional)

Hampir semua tools langsung jalan tanpa install apa-apa. Empat yang di bawah ini beda, karena mereka butuh program lain di komputer yang sama. Kalau programnya belum ada, kartunya menampilkan "Needs ...", dan halaman tools-nya menjelaskan cara install-nya.

| Tools | Program | Windows | macOS | Linux |
|-------|---------|---------|-------|-------|
| PDF to Word | Microsoft Word | Bisa | Nggak bisa | Nggak bisa |
| Office to PDF | Microsoft Office, atau LibreOffice sebagai cadangan | Bisa | Lewat LibreOffice | Lewat LibreOffice |
| Compress PDF | Ghostscript | Bisa | Bisa | Bisa |
| Protect or unlock PDF | Ghostscript | Bisa | Bisa | Bisa |

### Microsoft Office (PDF to Word dan Office to PDF)

Dua tools ini membuka file kamu di Word, Excel, atau PowerPoint yang terpasang, secara tersembunyi, lalu menyimpannya. Hasilnya jauh lebih rapi dibanding konverter lain.

- **Tutup dulu Word, Excel, dan PowerPoint.** Tools ini sengaja nggak menyentuh program Office yang lagi terbuka, supaya dokumenmu nggak ikut tertutup. PDF to Word akan menolak jalan sampai Word ditutup. Office to PDF pindah ke LibreOffice kalau ada.
- PDF hasil scan nggak punya teks yang bisa dikonversi. Jalankan **Make PDF searchable** dulu.
- PDF atau dokumen Office yang diberi password akan ditolak. Buka password-nya dulu.
- Cuma jalan di Windows. Di macOS dan Linux, PDF to Word nggak tersedia.

### LibreOffice

| OS | Cara install |
|----|--------------|
| Windows | `winget install TheDocumentFoundation.LibreOffice`, atau download dari [libreoffice.org](https://www.libreoffice.org/download/download/) |
| macOS | `brew install --cask libreoffice` |
| Linux (Debian/Ubuntu) | `sudo apt install libreoffice` |

Aplikasi akan nyari LibreOffice di lokasi default tiap OS, lalu nyari `soffice` di `PATH`. Kalau kamu install di tempat lain, salin [.env.local.example](.env.local.example) jadi `.env.local`, lalu isi `LIBREOFFICE_PATH` dengan path lengkap ke file `soffice`.

### Ghostscript

Protect or unlock PDF menyalin gambar tanpa mengubah kualitasnya. Compress PDF memang mengecilkan gambar, karena itu tujuannya.

| OS | Cara install |
|----|--------------|
| Windows | Download installer dari [ghostscript.com](https://www.ghostscript.com/releases/gsdnld.html) |
| macOS | `brew install ghostscript` |
| Linux (Debian/Ubuntu) | `sudo apt install ghostscript` |

Di Windows, installer Ghostscript nggak menambahkan dirinya ke `PATH`, jadi aplikasi langsung scan `C:\Program Files\gs\<versi>\bin\`. Kamu nggak perlu setting apa-apa. Di macOS dan Linux, aplikasi nyari `gs` di `PATH` dan di lokasi Homebrew yang umum. Kalau kamu install di tempat lain, isi `GHOSTSCRIPT_PATH` di `.env.local`.

Habis install program baru, refresh halamannya supaya kartunya dicek ulang. Kalau kamu pakai aplikasi desktop di Windows, tutup lalu buka lagi aplikasinya.

## Install sebagai aplikasi dan pakai offline

Kalau kamu menjalankan dari source code dengan production build (`npm run build`, lalu `npm run start`, atau lewat file `.bat`), browser akan menawarkan buat install Local File Toolkit sebagai jendela sendiri. Service worker menyimpan halaman dan script yang pernah dibuka, jadi tools yang jalan di browser tetap bisa dibuka walaupun server-nya sudah dimatikan. Office to PDF, PDF to Word, Compress PDF, dan Protect or unlock PDF butuh server lokal, jadi nggak jalan dalam mode ini. Dev server nggak pernah mendaftarkan service worker.

## Kalau ada masalah

| Gejala | Penyebab dan solusi |
|--------|---------------------|
| `node` atau `npm` nggak dikenali | Node.js belum terinstall, atau terminal belum dibuka ulang setelah install. |
| `brew: command not found` di macOS | Homebrew baru diinstall. Jalankan baris "Next steps" yang muncul di akhir instalasi Homebrew, atau buka Terminal baru. |
| `Setting up fake worker failed` | Jalankan `npm install` lagi. |
| Kartu menampilkan "Needs Microsoft Word", "Needs LibreOffice", atau "Needs Ghostscript" | Programnya belum terpasang atau nggak ketemu. Lihat bagian [Program tambahan](#program-tambahan-opsional). |
| PDF to Word bilang "Microsoft Word is open" | Simpan pekerjaanmu, tutup Word, lalu coba lagi. |
| PDF to Word atau Office to PDF gagal di file yang diberi password | Buka password filenya dulu. |
| Port 3000 sudah dipakai | Jalankan `npm run start -- -p 3001`, lalu buka `http://localhost:3001`. |
| SmartScreen memblokir installer | Klik **More info**, lalu **Run anyway**. |

## Buat developer

### Command yang tersedia

| Command | Fungsinya |
|---------|-----------|
| `npm run dev` | Jalankan dev server (cocok buat ngoprek kode, buka di `http://localhost:3000`) |
| `npm run build` | Production build (sekalian cek lint dan type) |
| `npm run start` | Jalankan hasil production build |
| `npm run lint` | Jalankan ESLint saja |
| `npm test` | Jalankan test otomatis di `tests/` (butuh Node.js 22.18 ke atas) |
| `npm run electron:run` | Jalankan versi desktop tanpa install |
| `npm run electron:dir` | Build folder aplikasi desktop tanpa installer |
| `npm run electron:build` | Build installer Windows ke `dist-electron/` |

`npm install` juga menyiapkan file yang dibutuhkan saat runtime di `public/`, di antaranya `pdf.worker.min.mjs` (buat render PDF), `browser-image-compression.js` (buat compress gambar), dan folder `edit-fonts/` (font pengganti buat Edit PDF). Kalau muncul error `Setting up fake worker failed`, jalankan `npm install` sekali lagi.

### Build installer Windows sendiri

Langkah ini cuma buat yang mau bikin file installer, misalnya buat diunggah ke Releases. Pemakai biasa nggak perlu. Installer-nya harus di-build di Windows, dan butuh Node.js.

```powershell
npm install
npm run electron:build
```

Hasilnya ada di `dist-electron\Local File Toolkit Setup <versi>.exe`. File ini sudah berisi semua yang dibutuhkan, jadi komputer yang menjalankannya nggak perlu Node.js atau npm.

Aplikasi desktop ini belum bisa update sendiri. Tiap ada versi baru, naikkan `version` di `package.json`, build installer-nya lagi, lalu upload ke Releases dengan tag `vX.Y.Z` (misalnya `v0.1.2`). Banner "versi baru tersedia" membaca release terbaru dari GitHub, jadi formatnya harus `vX.Y.Z`.

### Struktur project

- `src/lib/tools.ts`: satu-satunya sumber daftar tools. Grid di halaman utama dan setiap halaman tools membaca dari sini.
- `src/lib/pdf/`, `src/lib/image/`: logika pemrosesan file, terpisah dari tampilan. Mesin Edit PDF ada di `src/lib/pdf/edit/`.
- `src/app/tools/<slug>/page.tsx`: satu halaman per tools, pakai layout `ToolShell` dan state machine `useToolRun`. Sidebar-nya di `src/components/AppShell.tsx`.
- `src/lib/i18n-id.ts`: semua teks aplikasi dalam bahasa Indonesia, dengan teks Inggris sebagai kuncinya. Menambah teks baru di layar? Bungkus dengan `t("...")`, lalu tulis terjemahannya di sini. Kalau lupa, TypeScript yang mengingatkan.
- `src/app/api/`: route buat tools yang jalan di sisi server.
- `src/lib/libreoffice.ts`, `src/lib/ghostscript.ts`, `src/lib/word.ts`, `src/lib/office-pdf.ts`: deteksi dan pemanggilan program eksternal.
- `tests/`: test otomatis, terutama untuk memastikan isi yang dihapus atau disensor benar-benar hilang dari file hasil.
- `electron/`, `scripts/`: wrapper aplikasi desktop dan script buat build installer.

## Soal privasi

Tools yang jalan di browser (`mode: "client"` di `src/lib/tools.ts`) nggak mengirim isi file lewat jaringan. Kalau mau mengecek sendiri, buka tab Network di browser pas kamu pakai tools-nya.

Tools sisi server cuma mengirim file ke route `/api/...` di `localhost`. Server menghapus folder kerja sementaranya begitu selesai menjawab, termasuk kalau terjadi error.

Aplikasi desktop punya satu pengecualian: ia menanyakan ke GitHub (`api.github.com`) apakah ada versi baru, paling sering sekali setiap beberapa jam, lalu menampilkan banner kalau ada. Isi file-mu nggak ikut terkirim, tapi GitHub bisa melihat alamat IP-mu seperti pada permintaan web biasa. Aplikasi nggak mengunduh atau memasang apa pun sendiri. Mau mematikannya? Klik **Turn off update check** di halaman utama, dan setelah itu aplikasi nggak menghubungi GitHub sama sekali. Versi web dan dev server nggak melakukan pengecekan ini.

## Dukung project ini

Aplikasi ini gratis dan tanpa iklan. Kalau kebantu, kamu bisa kirim dukungan lewat [halaman ini](https://tako.id/azsa_nrd), atau kasih star di GitHub.

## Lisensi

[MIT](LICENSE)
