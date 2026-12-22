/**
 * Texto e tinta dos cartazes: cada piloto imprime o menu com as suas cores.
 *
 *   field  papel de fundo           near  folhagem e chão da frente (sempre escuro)
 *   sun    disco do sol             ink   texto sobre `field`
 *   far    serra ao longe           pop   botão de largar e detalhes
 */
export const POSTERS = {
  'Onça': {
    field: 0x0f6b60, sun: 0xf0643a, far: 0x0b5249, near: 0x07302d, ink: 0xfff0d0, pop: 0xf2b705,
    line: 'Nada, escala e não pede licença para ultrapassar.',
  },
  'Jaguatirica': {
    field: 0xf4dba8, sun: 0x2b8f86, far: 0xe0b56c, near: 0x173f3c, ink: 0x16302f, pop: 0xf0672a,
    line: 'Menor que a onça. E cansada de ouvir isso.',
  },
  'Macaco': {
    field: 0xf6bd45, sun: 0xfff1cf, far: 0xe8983a, near: 0x4f1720, ink: 0x3a1016, pop: 0xff5a4a,
    line: 'Abre coco com pedra. Trocar marcha é fácil.',
  },
  'Quati': {
    field: 0xf8b583, sun: 0xfde8bd, far: 0xe58a72, near: 0x35174a, ink: 0x32133f, pop: 0xffc24a,
    line: 'Anda em bando. Na reta, é cada um por si.',
  },
  'Tucano': {
    field: 0x35b5ad, sun: 0xffe3a3, far: 0x22958f, near: 0x0c2e3a, ink: 0x08262f, pop: 0xff9320,
    line: 'Em chegada apertada, ganha no bico.',
  },
  'Arara': {
    field: 0xf9e6c4, sun: 0xf4583e, far: 0x9ccaa8, near: 0x0e4637, ink: 0x0e3358, pop: 0xffcb3a,
    line: 'Avisa que vai passar. O autódromo inteiro ouve.',
  },
  'Capivara': {
    field: 0xf5977a, sun: 0xffe2ad, far: 0xe07766, near: 0x123c33, ink: 0x35120f, pop: 0xffd166,
    line: 'Amiga de todo mundo, até a luz apagar.',
  },
  'Tatu': {
    field: 0x2e4466, sun: 0xf3e4c4, far: 0x253858, near: 0x121d33, ink: 0xf7ecd6, pop: 0xf2545f,
    line: 'Já vem de capacete de fábrica.',
  },
  'Jacaré': {
    field: 0xffb5a4, sun: 0xfff0cf, far: 0xf08f86, near: 0x143a24, ink: 0x14321f, pop: 0xb9e04a,
    line: 'Fica horas parado. Depois não fica mais.',
  },
  'Lobo-guará': {
    field: 0xcfdcc6, sun: 0xf07f3c, far: 0x9fbaa0, near: 0x2a4438, ink: 0x2e1310, pop: 0xff8f4a,
    line: 'Ouve o motor do rival antes de vê-lo.',
  },
  'Tamanduá': {
    field: 0x1f58ab, sun: 0xffb730, far: 0x19478c, near: 0x0c234d, ink: 0xfff4da, pop: 0xffb730,
    line: 'Mostra a língua para quem fica para trás.',
  },
  'Preguiça': {
    field: 0x66894f, sun: 0xfae6b6, far: 0x4f7040, near: 0x20341d, ink: 0xfff6df, pop: 0xf7a1bf,
    line: 'Dorme quinze horas por dia. Nas outras, acelera.',
  },
};

export const CREAM = 0xfff3da;
