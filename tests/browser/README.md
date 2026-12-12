# Testes em navegador real (Chromium headless)

Dependências (só para testar, não fazem parte do app):

    npm i puppeteer-core @sparticuz/chromium

- `node tests/browser/ui-interactions.mjs` — arrastar token (encaixe por tamanho), alinhar/detectar grade, pincel, células, retângulo, polígono, cobrir e desfazer.
- `node tests/browser/audio-sync.mjs` — mestre + 2 jogadores em contextos isolados, WebRTC real (sinalização manual), áudio medido na saída
  (esquerda/direita, distância, abafamento por parede, porta aberta, pausa), relógio, RTT e latência de movimento.
