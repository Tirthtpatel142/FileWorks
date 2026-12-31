# FileWorks — Android APK & PWA Deployment Guide

FileWorks runs 100% client-side (on-device PDF, Image, Data/Art & Calculator engines) and ships both as an **Installable PWA** and as a **Standalone Offline Capacitor Android APK**.

---

## 1. Standalone Android APK & Installable PWA
- **Isolated On-Device Workspace:** FileWorks stores preferences, IndexedDB workspace history, and presets locally on-device while supporting Firebase Authentication on web/PWA sessions.
- **PWA Shared Browser Session:** Installing FileWorks as a PWA from Chrome or Edge uses your active browser session seamlessly across reloads.
- **Always Up To Date:** Live web builds deploy automatically to `https://tirthtpatel142.github.io/FileWorks/` (backed by `public/sw.js` for fast offline launch), while `.github/workflows/build-apk.yml` continuously builds & publishes `fileworks.apk` to GitHub Releases (`latest`).

---

## 2. Signing, SHA-256 Fingerprint & `assetlinks.json` Setup

To verify ownership of `https://tirthtpatel142.github.io/FileWorks/` when linking Android URLs:

### Step A — Generate or Use Your Release Keystore
```bash
keytool -genkey -v \
  -keystore android.keystore \
  -alias fileworks \
  -keyalg RSA -keysize 2048 -validity 10000
```

Extract its uppercase **SHA-256** fingerprint:
```bash
keytool -list -v -keystore android.keystore -alias fileworks | grep SHA256
```
Example format:
`AB:CD:12:34:...` (32 colon-separated hex pairs)

### Step B — Update `public/.well-known/assetlinks.json`
Replace `REPLACE_WITH_YOUR_RELEASE_OR_DEBUG_SIGNING_SHA256_FINGERPRINT` in `public/.well-known/assetlinks.json` with your exact SHA-256 fingerprint (keep `"package_name": "app.fileworks.twa"`). You may list multiple fingerprints (e.g., both upload key and Play App Signing / debug key) in `sha256_cert_fingerprints`.

After pushing to `main`, verify live reachability:
```bash
curl -I https://tirthtpatel142.github.io/FileWorks/.well-known/assetlinks.json
# Also recommended at domain root if using a custom domain:
# https://YOUR_DOMAIN/.well-known/assetlinks.json
```

> **GitHub Pages Note:** If hosting on `tirthtpatel142.github.io/FileWorks/`, Android Digital Asset Links checks `https://tirthtpatel142.github.io/.well-known/assetlinks.json` at the origin root. Keep a copy of `assetlinks.json` in `https://tirthtpatel142.github.io/.well-known/assetlinks.json` (in your `Tirthtpatel142.github.io` user Pages repo) as well as `public/.well-known/assetlinks.json` in this repository.

### Step C — Add Signing Secrets to GitHub Repository (for Automated Release APKs)
In **GitHub Repo -> Settings -> Secrets and variables -> Actions**, add:
- `ANDROID_KEYSTORE_BASE64`: `base64 -w 0 android.keystore`
- `ANDROID_KEY_ALIAS`: `fileworks`
- `ANDROID_KEYSTORE_PASSWORD`: `<keystore password>`
- `ANDROID_KEY_PASSWORD`: `<key password>`

*(If secrets are omitted, `.github/workflows/build-apk.yml` automatically generates a signing keystore, builds, aligns, and signs `fileworks.apk`, prints its SHA-256 in workflow logs, and uploads it to GitHub Releases `latest`.)*

---

## 3. Firebase Authorized Domains Setup (Critical for Google Sign-In)
In **Firebase Console -> Authentication -> Settings -> Authorized domains**, confirm these domains are listed:
1. `tirthtpatel142.github.io` (GitHub Pages host used by Web & PWA)
2. `localhost` (local development & Vite preview)
3. Any custom domain you attach in the future

---

## 4. `server.ts` Note (Static Hosting & Standalone APK)
GitHub Pages and standalone APKs are static client bundles and cannot run the Express backend (`server.ts`). FileWorks automatically runs all core PDF, Image, Data Art, Calculator, and Pipeline engines in on-device Web Workers / Canvas APIs, and all optional `/api/*` helpers (`/api/v1/currency-rates`, `/api/ai/ocr`, `/api/ai/auto-redact`, `/api/ai/auto-rename`, `/api/pdf/fetch-url`) gracefully fall back locally without throwing runtime errors.
