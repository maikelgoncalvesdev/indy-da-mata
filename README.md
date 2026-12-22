# Indy da Mata

Releitura em 3D do velho Indy, feita com HTML, JavaScript e three.js.
Traçado no formato do Indianapolis Motor Speedway — retângulo arredondado com duas
retas longas (front/back stretch), quatro curvas de 90° e duas retas curtas (*short
chutes*) — com ~2 km de volta. Câmera atrás do carro e grid de 10 em fila dupla.
Você escolhe seu piloto entre 12 animais da fauna brasileira, a cor do kart, o tamanho
da prova (3, 5 ou 10 voltas) e a dificuldade, larga em último e tem 9 CPUs pela frente.

## Como rodar

O jogo usa ES modules, então **precisa ser servido por HTTP** (abrir o `index.html`
direto pelo Explorer não funciona — o navegador bloqueia os módulos em `file://`).

```powershell
node serve.mjs
# abre http://localhost:5173
```

Para jogar no celular, na mesma rede: `node serve.mjs --lan` (sem isso o servidor só
aceita conexões do próprio computador). A porta é opcional: `node serve.mjs 8080`.

Qualquer outro servidor estático também serve (`npx serve`, `python -m http.server`, Live Server do VS Code).

O three.js vem de CDN (`cdn.jsdelivr.net`), então a primeira execução precisa de internet.

## Controles

| Tecla | Controle | Ação |
|---|---|---|
| `↑` / `W` | RT | acelerar |
| `↓` / `S` | LT | frear / ré |
| `←` `→` / `A` `D` | analógico esq. | dirigir |
| `X` / `E` | A | turbo |
| `Espaço` | B | freio de mão |
| `B` | X | olhar para trás |
| `C` | Y | trocar câmera (perseguição / cabine / afastada) |
| `Esc` / `Enter` | Start | pausar (e `Enter` larga, no menu) |
| `M` | | ligar/desligar som |
| `H` | | mostrar/ocultar os painéis |
| `G` | | qualidade gráfica (alto / médio / rápido) |
| `R` | | reiniciar a prova |

Música e efeitos têm volumes separados em "Som", no menu e na pausa. Em telas de toque aparecem os botões na base e a pausa no alto. O jogo pausa sozinho
quando a janela perde o foco.

## Dicas de pilotagem

O kart chega a ~285 km/h, mas o pneu só segura ~250 km/h no meio da curva. Além disso
ele escorrega, solta fumaça e perde tempo: fora da linha ideal, **aliviar o pé é mais
rápido** que fazer a curva embaixo.

- **Linha ideal**: a faixa escura de borracha no asfalto (o *groove*) é calculada como
  o traçado de curvatura mínima — abre na reta, tangencia por dentro, abre de novo.
  Seguindo por ela dá para carregar bem mais velocidade.
- **Vácuo**: colado atrás de outro kart você ganha até 6,5% de velocidade final, e o
  turbo recarrega até quatro vezes mais rápido. O indicador VÁCUO acende no painel.
- **Turbo**: o tanque cheio dura 3,5 s. O melhor uso é sair do vácuo já com ele aceso.
- **Largada perfeita**: comece a acelerar no último meio segundo da contagem.
- Sair para a grama derruba a velocidade; no muro, a perda depende do ângulo.

O painel DELTA compara a volta atual com a sua melhor, no mesmo ponto da pista. A melhor
volta e a melhor prova de cada combinação de voltas e dificuldade ficam salvas.

## Qualidade gráfica

`G` alterna três níveis. Os dois passes caros são o **bloom** (reprocessa a tela
inteira várias vezes) e o **céu como fonte de luz** (`scene.environment`, que
custa samples por pixel em todo material). As sombras ficam ligadas nos três:
a luz rasante do fim de tarde é metade do visual e sai barata perto dos outros
dois.

| Nível | Bloom | Céu iluminando | Sombras | Resolução |
|---|---|---|---|---|
| alto | sim | sim | 2048 | até 2× |
| **médio** (padrão) | não | sim | 1024 | até 1,5× |
| rápido | não | não | 1024 | 1× |

Se a placa não der conta durante a corrida, o jogo desce para o rápido sozinho e, no
limite, reduz a resolução. Escolher um nível com `G` fixa a escolha (só a resolução
continua se ajustando).

No nível rápido a luz ambiente é reforçada para cobrir o que o céu deixa de
iluminar, então os karts ficam um pouco mais foscos, mas nada some. O bloom vem
dos addons do three.js pelo mesmo CDN — se o import falhar, o jogo simplesmente
renderiza sem ele.

## Estrutura

```
index.html        markup + HUD + importmap do three.js
css/style.css     HUD da corrida (painéis, tacômetro, minimapa, pausa)
css/poster.css    menu e pódio: tipografia e arranjo em cada formato de tela
fonts/            Caprasimo e Barlow Semi Condensed (licença OFL, junto dos arquivos)
serve.mjs         servidor estático sem dependências
src/track.js      matemática do oval, linha de corrida ideal, geometria, muros e alambrado
src/car.js        física do kart, vácuo e batidas
src/kart.js       modelo 3D do kart (carenagem, asas, mecânica) e das rodas
src/animals.js    os 12 bichos: cabeças, macacão, caudas e o bandeirinha
src/stage.js      cartaz do menu e do pódio: papel recortado, palco 3D e confete
src/poster.js     cores e frase de cada piloto no cartaz
src/sdf.js        escultura por campo de distância, usada nos bichos
src/ai.js         piloto da CPU (perfil de velocidade, escolha de faixa, turbo) e dificuldades
src/input.js      teclado, controle e botões de toque
src/scenery.js    céu, serras, arquibancadas, boxes, pit lane, torre de bandeirada, mata, miolo
src/effects.js    fumaça de pneu, poeira, faíscas e marcas no asfalto
src/portraits.js  retratos 3D dos animais, gerados uma vez no boot para a interface
src/meshutil.js   fusão de geometrias por material (corta draw calls)
src/postfx.js     bloom opcional (addons do three, com fallback)
src/hud.js        painéis, tacômetro, minimapa, avisos e telas
src/synth.js      cálculo de todos os sons (motor, pista, torcida, instrumentos, bichos)
src/synth-worker.js  roda o synth.js fora da linha principal
src/audio.js      mixagem: motor, rivais no espaço, avisos, eco e volumes
src/music.js      trilha: baião no menu e na pausa, batucada na última volta e samba no pódio
src/main.js       montagem da cena, luz, câmeras, regras da prova e recordes
```

## Ajustes rápidos

- Tamanho da corrida: `LAP_OPTIONS` no topo de [src/main.js](src/main.js) — os
  valores viram os botões do menu, e o escolhido fica salvo no `localStorage`.
  A volta tem ~2 km e leva ~28 s, então 3 voltas ≈ 1 min 30 e 10 voltas ≈ 4 min 50
- Formato e tamanho da pista: `TRACK` no topo de [src/track.js](src/track.js)
  (`longStraight`, `shortChute`, `radius`, `width`) — a geometria toda é derivada desses
  quatro números
- Grid: `CPU_COUNT` e a lista `ANIMALS` em [src/main.js](src/main.js) — cada animal é um
  piloto: nome, número, pelagem (`color`), anatomia (`kind`) e as cores da equipe
  (`paint` na carenagem, `suit` no macacão e nas faixas). As cores e a frase do cartaz
  ficam em [src/poster.js](src/poster.js), pelo nome. O jogador larga sempre em último
- Cores de kart no menu: `PAINTS` em [src/main.js](src/main.js). A escolha fica salva por
  piloto, e os rivais correm sempre na cor da própria equipe
- Dificuldade: `DIFFICULTIES` em [src/ai.js](src/ai.js) — aderência usada nas curvas,
  velocidade final, elástico e uso do turbo
- Física do carro: `CAR_SPEC` em [src/car.js](src/car.js) (`latGrip` é a aderência em
  curva; `draftTop` e `turboTop`, os ganhos de vácuo e turbo). Ela roda em passo fixo de
  120 Hz, então se comporta igual em qualquer taxa de quadros
- Hora do dia: `SUN_DIR` e o gradiente de `skyTexture()` em
  [src/scenery.js](src/scenery.js), mais a cor/intensidade do `sun` e o
  `toneMappingExposure` em [src/main.js](src/main.js)
- Linha de corrida (e portanto o desenho do groove e o traçado da CPU):
  `solveRacingLine()` em [src/track.js](src/track.js) — recalculada sozinha a cada carga,
  mesmo que você mude o formato da pista
- Patrocinadores do muro: `SPONSORS` em [src/track.js](src/track.js)
- Pit lane: `PIT` em [src/track.js](src/track.js) — onde a bifurcação começa e
  termina (em metros a partir da linha de chegada), onde o muro divisor entra e
  sai, e o número de garagens. A largura acompanha `TRACK.width`; o apron e o
  muro interno abrem espaço para ela automaticamente

## Boxes

A pit lane é uma **bifurcação da pista principal**, com a mesma largura e o
mesmo asfalto, encostada nela — não um corredor à parte. No fim da reta o
asfalto abre a partir da própria pista; nas duas pontas as pistas se tocam, e é
por ali que se entra e se sai. No miolo, um muro divisor separa as duas, então
quem entrou fica do lado dos boxes até a saída.

Dirigir na pit lane não tem penalidade de superfície — não há pit stop, é só um
caminho alternativo e mais longo.

O contorno dessa faixa vem de uma função só, `pitBounds()` em
[src/track.js](src/track.js): ela desenha o asfalto, guia o muro externo e
limita o carro. Como as três coisas leem a mesma fonte, o asfalto que se vê é
exatamente o asfalto onde dá para dirigir.
