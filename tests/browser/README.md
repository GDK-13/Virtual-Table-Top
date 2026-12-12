# Testes em navegador real (Chromium headless)

Dependências (só para testar, não fazem parte do app):

    npm i puppeteer-core @sparticuz/chromium

- `node tests/browser/ui-interactions.mjs` — arrastar token (encaixe por tamanho), alinhar/detectar grade, pincel, células, retângulo, polígono, cobrir e desfazer.
- `node tests/browser/audio-sync.mjs` — mestre + 2 jogadores em contextos isolados, WebRTC real (sinalização manual), áudio medido na saída
  (esquerda/direita, distância, abafamento por parede, porta aberta, pausa), relógio, RTT e latência de movimento.
- `node tests/browser/audio-pop.mjs` — painel de áudio em janela separada (`audio.html`): abrir pelo botão "Janela separada", tocar/pausar/mixar
  pelo painel remoto, snapshot de listas, papel jogador e aviso de desconexão.
- `node tests/browser/ficha-sync.mjs` — ficha de personagem (ficha/index.html) embutida: painel do jogador, edição de PV/PD atualiza as barras no
  mestre e para todos, botão de perícia rola no chat de dados, mestre vê/edita a ficha do jogador, navegador vazio puxa a ficha guardada
  (sheet.get → ficha.load) e badge de ficha no chip.
