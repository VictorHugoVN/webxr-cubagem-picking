# Sistema de Auxílio à Cubagem e Picking via WebXR

Aplicação de Realidade Aumentada na Web feita com **Three.js** e a **WebXR Device API**
(`immersive-ar` + `hit-test`, com `dom-overlay` e `anchors` opcionais). Nenhuma solução
legada (AR.js, ARToolkit, WebVR) é usada.

## Requisitos atendidos

| Requisito | Onde |
|---|---|
| Three.js + WebXR (sem legado) | `src/main.js` (`renderer.xr`, `ARButton`, `requestHitTestSource`) |
| Hit-testing (reticle, só superfícies horizontais) | `render()` em `src/main.js` |
| Estabilidade da posição | Anchor WebXR criada na pose confirmada (fallback: espaço de referência local) |
| Caixas aleatórias (largura × altura × profundidade) | `randomBox()` em `src/packer.js` |
| Cor pelo volume (vermelho V>X, verde Y<V≤X, azul V≤Y) | `classifyVolume()` e `LIMITS` em `src/packer.js` |
| Regras de empilhamento | `Container.findSlot()` – mesma cor; azul sobre verde/vermelha; verde sobre vermelha |
| Módulo A – Cubagem (palete) | modo **Cubagem**: cada toque sorteia e empilha uma caixa |
| Módulo B – Picking (caçamba) | modo **Picking**: guia translúcido no local ideal; se não der, a caixa é destacada em rosa, o contorno pisca e o motivo é exibido |

## Executar

```bash
npm install
npm run dev        # https://<ip-da-sua-maquina>:5173 (certificado autoassinado)
npm test           # testes da lógica de empilhamento
npm run build      # gera dist/
```

WebXR exige **HTTPS** (ou `localhost`). Opções para testar no celular Android:

1. `npm run dev`, abrir `https://<IP-do-PC>:5173` no Chrome do celular e aceitar o certificado; ou
2. USB debugging + `adb reverse tcp:5173 tcp:5173` e abrir `https://localhost:5173`; ou
3. publicar no GitHub Pages (workflow incluído em `.github/workflows/deploy.yml`:
   *Settings → Pages → Source: GitHub Actions*).

Requer Chrome no Android com **Google Play Services para RA (ARCore)**. Safari/iOS não oferece
`immersive-ar` na WebXR.

## Como funciona o empilhamento

O contêiner (palete 1,20 × 0,80 m / caçamba 1,60 × 0,90 m) é discretizado numa grade de 5 cm com
um mapa de alturas. Para cada caixa sorteada (também testada girada 90°) o algoritmo escolhe a
posição mais baixa e mais próxima da cabine, desde que:

1. ≥ 70% da base esteja apoiada no mesmo nível;
2. a cor do que está embaixo tenha rank ≥ ao da caixa (vermelha 3 > verde 2 > azul 1);
3. a altura máxima do volume não seja ultrapassada.

Se nenhuma posição servir, devolve o motivo (`color`, `height` ou `space`), exibido na tela.

## Ajustes

`src/packer.js`: `LIMITS` (X e Y, em m³), `SUPPORT_MIN`, faixa de dimensões em `randomBox()`.
`src/main.js`: tamanhos do palete/caçamba em `MODES`.

## Observação sobre marcador

O módulo B posiciona a caçamba numa superfície detectada pelo hit-test (a "posição específica").
O `image-tracking` da WebXR (marcador de imagem) ainda é experimental e pouco suportado, por isso
não é requisito para rodar; pode ser adicionado como `optionalFeatures` para ancorar a caçamba
em um marcador impresso.
