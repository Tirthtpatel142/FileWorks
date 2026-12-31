<div align="center">

<a href="https://tirthtpatel142.github.io/FileWorks/">
  <img src="./docs/assets/hero-banner.svg" alt="FileWorks — Unified PDF, Image & Precision Workstation" width="100%" />
</a>

<br /><br />

[![Deploy FileWorks to GitHub Pages](https://github.com/Tirthtpatel142/FileWorks/actions/workflows/deploy.yml/badge.svg)](https://github.com/Tirthtpatel142/FileWorks/actions/workflows/deploy.yml)
[![Build Android APK](https://github.com/Tirthtpatel142/FileWorks/actions/workflows/build-apk.yml/badge.svg)](https://github.com/Tirthtpatel142/FileWorks/actions/workflows/build-apk.yml)
[![Latest Release](https://img.shields.io/github/v/release/Tirthtpatel142/FileWorks?sort=semver&label=Release&color=2563EB&style=flat-square)](https://github.com/Tirthtpatel142/FileWorks/releases)
[![Tools](https://img.shields.io/badge/Tools-170%2B%20On--Device-10B981?style=flat-square)](https://tirthtpatel142.github.io/FileWorks/)
[![Android APK](https://img.shields.io/badge/Android-fileworks.apk-38BDF8?style=flat-square&logo=android&logoColor=white)](https://github.com/Tirthtpatel142/FileWorks/releases/latest/download/fileworks.apk)

<p>
  <a href="https://tirthtpatel142.github.io/FileWorks/">
    <img src="https://img.shields.io/badge/Launch%20Web%20App-Live%20on%20GitHub%20Pages-2563EB?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Launch Live Web App" />
  </a>
  &nbsp;
  <a href="https://github.com/Tirthtpatel142/FileWorks/releases/latest/download/fileworks.apk">
    <img src="https://img.shields.io/badge/Download%20Android%20APK-fileworks.apk-059669?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK" />
  </a>
  &nbsp;
  <a href="https://github.com/Tirthtpatel142/FileWorks/releases">
    <img src="https://img.shields.io/badge/Releases-v1.0.0%20%26%20Latest-1E293B?style=for-the-badge&logo=github&logoColor=white" alt="GitHub Releases" />
  </a>
</p>

<p>
  <strong>170 client-side PDF, Image, Data/Art, Calculator &amp; Archive tools</strong> running locally in your browser, installable PWA, or standalone offline Android APK — with a refined Liquid-Glass workspace, multi-step automated pipelines, and instant visual previews.
</p>

</div>

<img src="./docs/assets/section-divider.svg" alt="" width="100%" />

## Three Specialized Studios

<div align="center">
  <img src="./docs/assets/studios-showcase.svg" alt="PDF Studio (66), Image Studio (60 + 312 Filters), and Extra & ZIP Lab (44)" width="100%" />
</div>

<br />

<details>
<summary><strong>Explore Full Tool Capabilities (66 PDF · 60 Image + 312 Filters · 44 Extra · Multi-Step Pipelines)</strong></summary>

<br />

| Studio | Count | Highlighted Capabilities |
| :--- | :---: | :--- |
| **PDF Studio** | **66 Tools** | Merge, Split (individual page downloads + `.zip`), Rotate, Crop, Reorder, Watermark, Page Numbers, Headers/Footers, PDF ↔ Word / Excel / PPT / HTML / URL / Markdown, `pdfjs-dist` Multi-Page Canvas Sheets & Password Unlock Prompt, Certify, Redact, Encryption & Strict Decryption (`#32`), Bookmarks/TOC (`#63`), Standalone Invoice Generator (`#66`) |
| **Image Studio** | **60 Tools + 312 Filters** | Batch Resize/Crop, Format Converters (PNG, JPEG, WebP, SVG, ICO), Round Corners & Screenshot Frame, EXIF Inspector, AES-GCM File Vault, Pixel Art / ASCII Matrix (`#58` RGB & Mono), LSB Steganography (`#59`), QR & Code128 Barcode Studio (`#60`), Spot Heal & Color Grading Shaders |
| **Extra & ZIP Lab** | **44 Tools** | Scientific, Loan/APR, BMI & Percentage Calculators, Real-Time Spot Currency Converter (`#05`), Unit & Timezone Converters, Text/Binary/Hex/Morse/Cipher/Base64/Unicode Tools, Compression & Nested ZIP Header Lab (`#44`) |
| **Pipelines & System** | **Unified** | Chain multiple PDF/Image operations in sequence, re-run from History, inspect exported `.zip` archives (`AssetPreviewModal`), save workspace presets, and browse freely in **Guest Preview Mode** (authenticated gate on download/save/export/copy) |

</details>

<img src="./docs/assets/section-divider.svg" alt="" width="100%" />

## On-Device Architecture

<div align="center">
  <img src="./docs/assets/architecture-flow.svg" alt="FileWorks On-Device Processing Architecture" width="100%" />
</div>

- **Privacy-First Local Execution:** Core document manipulation, image shaders, cryptography, and archive generation execute directly inside browser Web Workers, HTML5 Canvas, Web Crypto (`AES-GCM`), and WebAssembly — files stay on your device.
- **Preview-First Workflow:** Configure tool parameters first, inspect crisp multi-page `pdfjs-dist` canvas sheets or image renders directly in the workspace, and export single files or bundled `.zip` packages.
- **Guest Mode Preview:** Visitors can explore all 170 tools and preview interfaces freely, while exports, downloads, clipboard copies, and shares stay gated until sign-in.
- **Mobile, Tablet & Laptop Ready:** Locked `100dvh` responsive shell with independent scrolling panes, anchored floating bottom navigation on phones, and Chromium 80+ / Android 11+ CSS compatibility downleveling.

<img src="./docs/assets/section-divider.svg" alt="" width="100%" />

## Multi-Platform Delivery

| Target | Entry Point | Storage & Offline Support |
| :--- | :--- | :--- |
| **Web Workstation** | [`tirthtpatel142.github.io/FileWorks`](https://tirthtpatel142.github.io/FileWorks/) | GitHub Pages static bundle · Firebase Auth & UID-isolated Firestore + IndexedDB history |
| **Installable PWA** | Browser **Install App** prompt (`manifest.webmanifest`) | Service Worker (`public/sw.js`) safe chunk caching & automatic update banner |
| **Android APK (Offline)** | [`fileworks.apk`](https://github.com/Tirthtpatel142/FileWorks/releases/latest/download/fileworks.apk) (`app.fileworks.twa`) | Capacitor 7 standalone Android app · Edge-to-edge safe-area insets · Chunked Binder download & native Share bridge |

<img src="./docs/assets/section-divider.svg" alt="" width="100%" />

## Tech Stack

<table>
  <tr>
    <td><strong>Frontend & Motion</strong></td>
    <td>React 19 · TypeScript · Vite 8 · Tailwind CSS 4 · Motion · Lucide Icons</td>
  </tr>
  <tr>
    <td><strong>Document & Image</strong></td>
    <td><code>pdf-lib</code> · <code>pdfjs-dist</code> · <code>@pdfsmaller/pdf-encrypt-lite</code> · JSZip · QRCode · jsQR · Marked</td>
  </tr>
  <tr>
    <td><strong>Mobile & Build</strong></td>
    <td>Capacitor 7 Android · PostCSS &amp; LightningCSS (Android 11+ WebView compat) · GitHub Actions CI</td>
  </tr>
  <tr>
    <td><strong>Auth & Optional API</strong></td>
    <td>Firebase Auth &amp; Firestore · Optional Express server (<code>server.ts</code>) for local development</td>
  </tr>
</table>

<img src="./docs/assets/section-divider.svg" alt="" width="100%" />

## Local Development & Verification

**Prerequisites:** Node.js `20+` (or `22+`)

```bash
# 1. Clone the repository
git clone https://github.com/Tirthtpatel142/FileWorks.git
cd FileWorks

# 2. Install dependencies
npm install

# 3. Start local dev server (optional: set GEMINI_API_KEY in .env.local for AI helpers)
npm run dev
```

### Build & Test Commands

```bash
npm run lint                       # TypeScript strict typecheck (tsc --noEmit)
npx tsx --test src/**/*.test.ts    # Full unit test suite (56 tests)
npx vite build --base=/FileWorks/  # GitHub Pages production bundle
npx vite build --base=./           # Relative offline Capacitor / APK bundle
```

<img src="./docs/assets/section-divider.svg" alt="" width="100%" />

## Documentation & Policies

- [Android APK & PWA Deployment Guide](./docs/ANDROID_TWA_SETUP.md)
- [Privacy Policy](./public/privacy.html) · [Terms of Service](./public/terms.html)

<div align="center">
  <br />
  <sub>Built with precision for fast, private, multi-platform file workflows · <strong>FileWorks</strong></sub>
</div>
