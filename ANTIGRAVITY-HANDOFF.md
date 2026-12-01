# Geo360 — Documentação de Contexto e Transferência (Google Antigravity)

Este arquivo permite que qualquer nova sessão do **Google Antigravity** (em outro computador) recupere imediatamente todo o contexto técnico, decisões de arquitetura, URLs de produção e próximos passos do projeto **Geo360**.

---

## 1. Visão Geral do Projeto
- **Nome:** Geo360 (`geo360-rastreador-real`)
- **Objetivo:** Sistema de rastreamento familiar estilo **Life360** com visual **Google Material Design 3** (*Google Maps* + *Encontre Meu Dispositivo*), **100% real** (sem dados ou membros simulados), funcionando em navegador/PWA (celular e PC) e com suporte **24 horas mesmo com o app fechado**.
- **URL Online (Produção HTTPS):** `https://geo360-rastreador-real.netlify.app`
- **Painel Netlify:** `https://app.netlify.com/projects/geo360-rastreador-real`
- **Site ID (Netlify):** `45485628-3061-45b5-9324-1df7937a0d4b`

---

## 2. Arquitetura e Arquivos Principais
- **`public/index.html`, `public/styles.css`, `public/app.js`**:
  - Interface mobile-first Material Design 3 (Bottom Sheet no celular, painel lateral no desktop).
  - Mapa interativo com **Leaflet** (OpenStreetMap, Satélite Esri e Noturno Dark) + suporte opcional à **Google Maps JS API** via chave configurável no perfil.
  - **Cookies de Primeira Parte (`CookieStore` em `public/app.js`):** persistem `geo360_device_id`, `geo360_circle_id`, `geo360_consent`, `geo360_auto_gps`, `geo360_profile`, `geo360_gps_cfg`, `geo360_gps_cal` e `geo360_bg_token`.
  - **Calibração Fina de GPS:** permite compensar imprecisão de Wi-Fi no PC (`offset` ou `fixed` salvos nos cookies).
  - **Web Worker (`public/bg-worker.js`) + Fila Offline (`localStorage`):** evita hibernação da aba minimizada e guarda pontos sem internet para envio em lote (`batch`).
  - **PWA Instalável:** `public/manifest.json`, `public/sw.js`, `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png`.
- **`src/identity-bridge.js` → `public/identity-bundle.js`**:
  - Bundle do SDK oficial `@netlify/identity` para login com Google (`oauthLogin('google')`, `handleAuthCallback()`, `getSettings()`, `login()`, `signup()`, `logout()`, `refreshSession()`).
- **`netlify/functions/api.mts`**:
  - Backend serverless (Netlify Functions v2 + `@netlify/blobs` com `consistency: 'strong'`).
  - Rotas: `/api/auth/status`, `/api/auth/sync-session`, `/api/auth/activate-owner`, `/api/circles/create`, `/api/circles/join`, `/api/circles/:id`, `/api/location`, `/api/members/:id`, `/api/places`, `/api/places/:id`, `/api/events`, `/api/bg/token`, `/api/bg/owntracks-config/:token`, `/api/bg-track/:token`.
  - **Conta Proprietária Pré-Cadastrada:** `dionisio.frederico@gmail.com` (*Frederico Dionisio*, papéis `admin`, `owner`, `member`).
- **`netlify/functions/identity.mts`**:
  - Event handler `userSignup` para atribuir papéis de proprietário ao e-mail pré-cadastrado.
- **`server.js`**:
  - Servidor Node.js local opcional para testes em `http://localhost:3360`.
- **`android-24h-app/` + `.github/workflows/build-android-24h-apk.yml`**:
  - Projeto Capacitor 6 com `@capacitor-community/background-geolocation` (`FOREGROUND_SERVICE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`) e workflow GitHub Actions para gerar `Geo360-24h-Android-APK`.

---

## 3. Como Continuar em Outro Computador

### Passo A: Clonar o Repositório e Instalar Dependências
```bash
git clone <URL_DO_SEU_REPOSITORIO_GITHUB>
cd geo360
npm install
```
*(Se precisar reempacotar o `@netlify/identity` após editar `src/identity-bridge.js`:)*
```bash
npx esbuild src/identity-bridge.js --bundle --format=iife --platform=browser --target=es2020 --outfile=public/identity-bundle.js
```

### Passo B: Reconectar ao Site Existente no Netlify
No novo computador, faça login na CLI do Netlify e vincule à pasta do projeto (o `.netlify/state.json` é ignorado pelo `.gitignore`):
```bash
npx netlify-cli login
npx netlify-cli link --id 45485628-3061-45b5-9324-1df7937a0d4b
```
Para publicar novas alterações:
```bash
npx netlify-cli deploy --prod
```

### Passo C: Gerar o APK Android 24h pelo GitHub Actions
Após enviar este repositório para o GitHub, acesse a aba **Actions** no GitHub e execute o workflow **"Compilar Geo360-24h Android APK"** (ou ele rodará automaticamente a cada `push` na branch `main`/`master`). O artefato `Geo360-24h-Android-APK` ficará disponível para download.
