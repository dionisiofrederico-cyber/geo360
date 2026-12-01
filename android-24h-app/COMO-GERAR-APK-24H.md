# Como usar o Rastreamento 24 Horas (Com App Fechado)

## Opção 1 — Ativação Imediata em 1 Minuto (Android & iPhone, sem compilar nada!)
1. Abra https://geo360-rastreador-real.netlify.app e clique no botão verde **Modo 24h** no topo.
2. Copie a **Sua URL Exclusiva de Transmissão 24h** (`https://geo360-rastreador-real.netlify.app/api/bg-track/bgk_...`).
3. Instale o transmissor nativo gratuito **Traccar Client** na loja oficial:
   - **Android (Play Store):** `https://play.google.com/store/apps/details?id=org.traccar.client`
   - **iPhone (App Store):** `https://apps.apple.com/br/app/traccar-client/id843156974`
4. No Traccar Client, cole a sua URL Exclusiva em **URL do Servidor**, conceda permissão de localização **"Permitir o tempo todo"** e ative a chave **Status do serviço**.
5. Pronto! Mesmo fechando o navegador, bloqueando a tela ou reiniciando o celular, sua localização e bateria chegam 24h/dia ao vivo no seu mapa do Geo360!

---

## Opção 2 — Compilar o `Geo360-24h.apk` Nativo Próprio (Android)
O diretório `android-24h-app` já está integrado ao `@capacitor-community/background-geolocation` (que o `app.js` detecta automaticamente via `window.Capacitor.Plugins.BackgroundGeolocation` e inicia o `FOREGROUND_SERVICE_LOCATION` em segundo plano).

### Para gerar o `.apk` automaticamente na nuvem (sem precisar instalar Android Studio no PC):
1. Crie um repositório no seu GitHub e envie a pasta `geo360`:
   ```bash
   git add .
   git commit -m "Geo360 24h APK"
   git push -u origin main
   ```
2. Na aba **Actions** do seu repositório no GitHub, o workflow **Compilar Geo360-24h Android APK** vai rodar automaticamente e gerar o arquivo **`Geo360-24h-Android-APK`** pronto para baixar e instalar no celular!
3. Ao instalar o APK no Android, aceite **"Permitir o tempo todo"** na permissão de localização e desative a restrição de bateria para o app `Geo360 24h`.
