import { z } from 'zod';

import type { NormalizedBox } from './finder-replace';
import type { OfficeCategoryCode } from './vocabulary';

/**
 * Chat IA acotado del Finder Replace (Prompt 18). El servidor interpreta la instrucción con
 * reglas fijas (sin IA: rechazar no cuesta nada) y SOLO acepta 5 intenciones. A la IA nunca le
 * llega el texto libre del diseñador: le llega una instrucción en inglés armada con plantillas
 * y los parámetros reconocidos (color, dirección, objeto), y solo puede tocar la zona de la
 * máscara. Español, inglés y francés.
 */

export const CHAT_INTENTS = [
  'change_color',
  'resize',
  'remove_object',
  'other_option',
  'move',
] as const;
export type ChatIntent = (typeof CHAT_INTENTS)[number];

/** Motivos de rechazo (la UI los explica; ninguno consume regeneraciones ni llama a la IA). */
export const CHAT_REJECTIONS = [
  'empty',
  /** Fuera del set: "rediseña la sala en estilo nórdico". */
  'out_of_scope',
  /** Dos cambios en un mensaje: se pide uno a la vez. */
  'multiple',
  /** Intención clara pero sin el dato: "cámbiale el color" (¿a cuál?). */
  'missing_detail',
] as const;
export type ChatRejection = (typeof CHAT_REJECTIONS)[number];

export const CHAT_MAX_LENGTH = 280;

export const finderChatInputSchema = z
  .object({
    sessionId: z.uuid(),
    message: z.string().max(CHAT_MAX_LENGTH),
  })
  .strict();
export type FinderChatInput = z.infer<typeof finderChatInputSchema>;

export type ChatColor =
  | 'gray'
  | 'charcoal'
  | 'blue'
  | 'navy'
  | 'red'
  | 'green'
  | 'black'
  | 'white'
  | 'beige'
  | 'brown'
  | 'yellow'
  | 'orange'
  | 'pink'
  | 'purple'
  | 'teal'
  | 'cream'
  | 'oak'
  | 'walnut';
export type ChatMaterial = 'fabric' | 'leather' | 'mesh' | 'wood' | 'metal';
export type ChatShade = 'light' | 'dark';
export type ChatSize = 'larger' | 'smaller';
export type ChatDirection = 'left' | 'right' | 'forward' | 'back';
/** Objeto a quitar: el reemplazado ("quítala") u otro de la foto, por su tipo. */
export type ChatTargetKind = 'table' | 'chair' | 'sofa' | 'storage' | 'screen' | 'other';

export type ChatParams =
  | {
      intent: 'change_color';
      color: ChatColor | null;
      material: ChatMaterial | null;
      shade: ChatShade | null;
    }
  | { intent: 'resize'; size: ChatSize }
  | { intent: 'move'; direction: ChatDirection }
  | { intent: 'remove_object'; target: ChatTargetKind | 'self'; nearby: boolean }
  | { intent: 'other_option' };

export type ChatParse = { ok: true; params: ChatParams } | { ok: false; reason: ChatRejection };

/* ───────── Vocabulario (texto normalizado: minúsculas, sin acentos) ───────── */

const COLORS: [ChatColor, string[]][] = [
  ['navy', ['azul marino', 'navy', 'bleu marine', 'marino']],
  ['charcoal', ['gris oscuro', 'charcoal', 'grafito', 'graphite', 'carbon', 'anthracite']],
  ['gray', ['gris', 'gray', 'grey']],
  ['blue', ['azul', 'blue', 'bleu', 'bleue']],
  ['red', ['rojo', 'roja', 'red', 'rouge', 'vino', 'burgundy', 'bordeaux']],
  ['green', ['verde', 'green', 'vert', 'verte']],
  ['black', ['negro', 'negra', 'black', 'noir', 'noire']],
  ['white', ['blanco', 'blanca', 'white', 'blanc', 'blanche']],
  ['beige', ['beige', 'arena', 'sand', 'sable', 'crudo']],
  ['brown', ['marron', 'cafe', 'brown', 'brun', 'brune', 'chocolate']],
  ['yellow', ['amarillo', 'amarilla', 'yellow', 'jaune', 'mostaza', 'mustard', 'moutarde']],
  ['orange', ['naranja', 'orange', 'terracota', 'terracotta']],
  ['pink', ['rosa', 'rosado', 'rosada', 'pink', 'rose']],
  ['purple', ['morado', 'morada', 'violeta', 'purple', 'violet', 'lila', 'lilac']],
  ['teal', ['turquesa', 'teal', 'turquoise', 'verde azulado']],
  ['cream', ['crema', 'cream', 'creme', 'marfil', 'ivory', 'ivoire']],
  ['oak', ['roble', 'oak', 'chene']],
  ['walnut', ['nogal', 'walnut', 'noyer']],
];
const MATERIALS: [ChatMaterial, string[]][] = [
  ['leather', ['cuero', 'piel', 'leather', 'cuir']],
  ['mesh', ['malla', 'mesh', 'resille']],
  ['fabric', ['tela', 'tapizado', 'tapiz', 'fabric', 'upholstery', 'tissu', 'textil']],
  ['wood', ['madera', 'wood', 'wooden', 'bois']],
  ['metal', ['metal', 'metalica', 'estructura', 'frame', 'structure', 'patas', 'legs', 'pieds']],
];
const SHADES: [ChatShade, string[]][] = [
  [
    'light',
    ['claro', 'clara', 'mas clara', 'mas claro', 'lighter', 'light', 'clair', 'claire', 'pastel'],
  ],
  ['dark', ['oscuro', 'oscura', 'mas oscura', 'mas oscuro', 'darker', 'dark', 'fonce', 'foncee']],
];
const COLOR_VERBS = [
  'cambia',
  'cambiale',
  'pinta',
  'pintala',
  'tapiza',
  'tapizala',
  'color',
  'colour',
  'change',
  'paint',
  'recolor',
  'couleur',
  'peins',
  'change la',
  'tono',
  'tone',
];

const LARGER = [
  'mas grande',
  'grande',
  'agranda',
  'agrandala',
  'aumenta',
  'bigger',
  'larger',
  'enlarge',
  'big',
  'plus grande',
  'plus grand',
  'agrandis',
];
const SMALLER = [
  'mas pequena',
  'mas pequeno',
  'mas chica',
  'mas chico',
  'pequena',
  'pequeno',
  'achica',
  'achicala',
  'reduce',
  'reducela',
  'smaller',
  'shrink',
  'small',
  'plus petite',
  'plus petit',
  'reduis',
  'retrecis',
];

const DIRECTIONS: [ChatDirection, string[]][] = [
  ['right', ['derecha', 'right', 'droite']],
  ['left', ['izquierda', 'left', 'gauche']],
  [
    'forward',
    [
      'adelante',
      'al frente',
      'hacia el frente',
      'mas cerca',
      'forward',
      'closer',
      'front',
      'en avant',
      'plus pres',
    ],
  ],
  [
    'back',
    [
      'atras',
      'al fondo',
      'hacia el fondo',
      'mas lejos',
      'backward',
      'backwards',
      'further',
      'farther',
      'back',
      'en arriere',
      'au fond',
      'plus loin',
    ],
  ],
];
const MOVE_VERBS = [
  'mueve',
  'muevela',
  'muevelo',
  'mover',
  'desplaza',
  'desplazala',
  'corre',
  'correla',
  'pon',
  'ponla',
  'coloca',
  'colocala',
  'move',
  'shift',
  'put',
  'place',
  'slide',
  'deplace',
  'bouge',
  'mets',
  'place-la',
  'mas a la',
  'mas hacia',
  'to the',
  'a droite',
  'a gauche',
];

const REMOVE_VERBS = [
  'quita',
  'quitala',
  'quitalo',
  'quitar',
  'elimina',
  'eliminala',
  'eliminalo',
  'eliminar',
  'borra',
  'borrala',
  'borralo',
  'saca',
  'sacala',
  'sacalo',
  'remove',
  'delete',
  'erase',
  'get rid of',
  'take out',
  'take away',
  'enleve',
  'enlever',
  'supprime',
  'retire',
  'efface',
];
const TARGETS: [ChatTargetKind, string[]][] = [
  [
    'table',
    ['mesa', 'mesita', 'escritorio', 'table', 'desk', 'bureau', 'tableau', 'mesa de centro'],
  ],
  ['chair', ['silla', 'sillas', 'chair', 'chaise', 'taburete', 'stool', 'tabouret', 'butaca']],
  ['sofa', ['sofa', 'sillon', 'couch', 'lounge', 'canape', 'fauteuil', 'armchair', 'poltrona']],
  [
    'storage',
    [
      'archivero',
      'cajonera',
      'armario',
      'estante',
      'estanteria',
      'librero',
      'mueble',
      'storage',
      'cabinet',
      'shelf',
      'shelving',
      'bookcase',
      'drawer',
      'pedestal',
      'rangement',
      'etagere',
      'armoire',
      'caisson',
    ],
  ],
  [
    'screen',
    [
      'panel',
      'biombo',
      'mampara',
      'separador',
      'divisor',
      'screen',
      'divider',
      'partition',
      'cloison',
      'paravent',
    ],
  ],
  [
    'other',
    [
      'lampara',
      'lamp',
      'lampe',
      'planta',
      'plant',
      'plante',
      'maceta',
      'pot',
      'tapete',
      'alfombra',
      'rug',
      'tapis',
      'objeto',
      'object',
      'objet',
      'cosa',
      'thing',
    ],
  ],
];
const NEARBY = [
  'de al lado',
  'al lado',
  'junto',
  'cercana',
  'cercano',
  'vecina',
  'next to',
  'beside',
  'nearby',
  'next',
  'a cote',
  'voisine',
  'proche',
];

const OTHER_OPTION = [
  'otra opcion',
  'otras opciones',
  'otro producto',
  'otro modelo',
  'otra alternativa',
  'otra silla',
  'otra mesa',
  'muestrame otra',
  'muestrame otro',
  'ensename otra',
  'otra diferente',
  'another option',
  'other option',
  'other options',
  'another one',
  'show me another',
  'something else',
  'different product',
  'autre option',
  'autres options',
  'une autre',
  'un autre produit',
  'montre-moi une autre',
];

/**
 * Pedidos fuera del set: rediseñar, estilos, ambientes completos, agregar cosas, tocar paredes,
 * piso o luz. Se rechazan aunque mencionen algo del set ("rediseña todo en azul").
 */
const OUT_OF_SCOPE = [
  'redisena',
  'redisenar',
  'rediseno',
  'redesign',
  'redecora',
  'redecorate',
  'repense',
  'reamuebla',
  'amuebla',
  'decora',
  'decorate',
  'estilo',
  'style',
  'nordico',
  'nordic',
  'escandinavo',
  'scandinavian',
  'industrial',
  'boho',
  'minimalista',
  'toda la',
  'todo el',
  'todos los',
  'todas las',
  'toute la',
  'tout le',
  'whole',
  'entire',
  'everything',
  'all the',
  'pared',
  'paredes',
  'wall',
  'walls',
  'mur',
  'murs',
  'piso',
  'suelo',
  'floor',
  'techo',
  'ceiling',
  'plafond',
  'ventana',
  'window',
  'fenetre',
  'iluminacion',
  'lighting',
  'eclairage',
  'agrega',
  'agregale',
  'anade',
  'anadele',
  'add',
  'ajoute',
  'genera',
  'generate',
  'crea',
  'create',
  'dibuja',
  'draw',
  'cambia la foto',
  'otra foto',
  'fondo de pantalla',
  'background',
  'cielo',
  'sky',
  'persona',
  'person',
  'gente',
  'people',
  'texto',
  'text',
  'logo',
];

/** Minúsculas, sin acentos ni signos; un espacio entre palabras. */
export function normalizeChatText(text: string): string {
  return ` ${text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .replace(/['’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

/** La frase aparece como palabras completas (no "rojo" dentro de "enrojecer"). */
const has = (text: string, phrase: string) => text.includes(` ${phrase} `);
const hasAny = (text: string, phrases: readonly string[]) => phrases.some((p) => has(text, p));
function firstOf<T>(text: string, table: [T, string[]][]): T | null {
  // La frase más larga gana ("azul marino" antes que "azul", "gris oscuro" antes que "gris").
  let best: { value: T; len: number } | null = null;
  for (const [value, phrases] of table) {
    for (const p of phrases) {
      if (has(text, p) && (!best || p.length > best.len)) best = { value, len: p.length };
    }
  }
  return best?.value ?? null;
}

/**
 * Interpreta la instrucción del diseñador. Determinista y sin IA: si no es una de las 5
 * intenciones (o pide algo fuera del set), se rechaza con un motivo.
 */
export function parseChatInstruction(message: string): ChatParse {
  const text = normalizeChatText(message);
  if (text.trim() === '') return { ok: false, reason: 'empty' };
  if (hasAny(text, OUT_OF_SCOPE)) return { ok: false, reason: 'out_of_scope' };
  if (hasAny(text, OTHER_OPTION)) return { ok: true, params: { intent: 'other_option' } };

  if (hasAny(text, REMOVE_VERBS)) {
    // Sin sustantivo ("quítala", "remove it", "elimina este producto"): el objeto reemplazado.
    const kind = firstOf(text, TARGETS);
    return {
      ok: true,
      params: { intent: 'remove_object', target: kind ?? 'self', nearby: hasAny(text, NEARBY) },
    };
  }

  const direction = firstOf(text, DIRECTIONS);
  const wantsMove = direction !== null && hasAny(text, MOVE_VERBS);
  const size: ChatSize | null = hasAny(text, SMALLER)
    ? 'smaller'
    : hasAny(text, LARGER)
      ? 'larger'
      : null;
  const color = firstOf(text, COLORS);
  // "estructura negra": el color va a la estructura; "tela gris": a la tela.
  const material = firstOf(text, MATERIALS);
  const shade = color === 'charcoal' || color === 'navy' ? null : firstOf(text, SHADES);
  const wantsColor =
    color !== null || shade !== null || (material !== null && hasAny(text, COLOR_VERBS));

  const found = [wantsMove, size !== null, wantsColor].filter(Boolean).length;
  if (found > 1) return { ok: false, reason: 'multiple' };
  if (direction && wantsMove) return { ok: true, params: { intent: 'move', direction } };
  if (size) return { ok: true, params: { intent: 'resize', size } };
  if (wantsColor) {
    return { ok: true, params: { intent: 'change_color', color, material, shade } };
  }
  // Verbo del set sin el dato: "cámbiale el color", "muévela".
  if (
    hasAny(text, COLOR_VERBS) ||
    hasAny(text, MOVE_VERBS) ||
    has(text, 'tamano') ||
    has(text, 'size') ||
    has(text, 'taille')
  ) {
    return { ok: false, reason: 'missing_detail' };
  }
  return { ok: false, reason: 'out_of_scope' };
}

/* ───────── Zona editable y plantilla para la IA ───────── */

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round = (v: number) => Math.round(v * 1e6) / 1e6;

export function clampBox(b: NormalizedBox): NormalizedBox {
  const x0 = clamp01(b.x);
  const y0 = clamp01(b.y);
  const x1 = clamp01(b.x + b.width);
  const y1 = clamp01(b.y + b.height);
  return {
    x: round(x0),
    y: round(y0),
    width: round(Math.max(0, x1 - x0)),
    height: round(Math.max(0, y1 - y0)),
  };
}

export function unionBox(a: NormalizedBox, b: NormalizedBox): NormalizedBox {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return clampBox({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
}

/** Escala la caja manteniendo la base (el piso) y el centro horizontal. */
function scaleFromBase(b: NormalizedBox, factor: number): NormalizedBox {
  const w = b.width * factor;
  const h = b.height * factor;
  return clampBox({ x: b.x + (b.width - w) / 2, y: b.y + b.height - h, width: w, height: h });
}

/** Cuánto cambia el tamaño por instrucción y cuánto se mueve (fracción del objeto / foto). */
export const CHAT_RESIZE_FACTOR = 1.2;
export const CHAT_MOVE_STEP = 0.6;
export const CHAT_DEPTH_STEP = 0.08;

/**
 * Zona que la IA puede editar (`area`) y dónde queda el objeto después (`nextBox`) para las
 * intenciones que tocan el objeto reemplazado. Quitar otro objeto usa la caja de ESE objeto.
 */
export function chatEditArea(
  params: Extract<ChatParams, { intent: 'change_color' | 'resize' | 'move' }>,
  box: NormalizedBox,
): { area: NormalizedBox; nextBox: NormalizedBox } {
  switch (params.intent) {
    case 'change_color':
      return { area: box, nextBox: box };
    case 'resize': {
      const next = scaleFromBase(
        box,
        params.size === 'larger' ? CHAT_RESIZE_FACTOR : 1 / CHAT_RESIZE_FACTOR,
      );
      return { area: unionBox(box, next), nextBox: next };
    }
    case 'move': {
      let next: NormalizedBox;
      if (params.direction === 'left' || params.direction === 'right') {
        const dx = box.width * CHAT_MOVE_STEP * (params.direction === 'right' ? 1 : -1);
        next = clampBox({ ...box, x: Math.min(1 - box.width, Math.max(0, box.x + dx)) });
      } else {
        // Hacia adelante: la base baja y el objeto se ve algo mayor; hacia atrás, al revés.
        const forward = params.direction === 'forward';
        const scaled = scaleFromBase(box, forward ? 1.1 : 1 / 1.1);
        next = clampBox({
          ...scaled,
          y: scaled.y + (forward ? CHAT_DEPTH_STEP : -CHAT_DEPTH_STEP),
        });
      }
      return { area: unionBox(box, next), nextBox: next };
    }
  }
}

const COLOR_WORDS: Record<ChatColor, string> = {
  gray: 'gray',
  charcoal: 'charcoal gray',
  blue: 'blue',
  navy: 'navy blue',
  red: 'red',
  green: 'green',
  black: 'black',
  white: 'white',
  beige: 'beige',
  brown: 'brown',
  yellow: 'mustard yellow',
  orange: 'orange',
  pink: 'pink',
  purple: 'purple',
  teal: 'teal',
  cream: 'cream',
  oak: 'light oak wood',
  walnut: 'walnut wood',
};
const PART_OF: Record<ChatMaterial, string> = {
  fabric: 'upholstery fabric',
  leather: 'upholstery',
  mesh: 'mesh',
  wood: 'wooden parts',
  metal: 'frame and legs',
};
const DIRECTION_WORDS: Record<ChatDirection, string> = {
  left: 'to the left',
  right: 'to the right',
  forward: 'closer to the camera',
  back: 'further from the camera',
};

const KEEP =
  'Keep the camera perspective, vanishing lines, lighting direction and contact shadows. ' +
  'Leave everything outside the mask untouched.';

/**
 * Instrucción para `ai-provider.chatEdit`: plantilla fija + parámetros reconocidos. El texto
 * del diseñador NUNCA se pasa tal cual (el chat no es libre).
 */
export function chatEditInstruction(
  params: Exclude<ChatParams, { intent: 'other_option' }>,
  ctx: { productName: string; objectLabel: string; removeLabel?: string },
): string {
  const product = `the "${ctx.productName}" (${ctx.objectLabel})`;
  switch (params.intent) {
    case 'change_color': {
      const part = params.material ? PART_OF[params.material] : 'upholstery and main surfaces';
      const shade = params.shade ? `${params.shade} ` : '';
      const color = params.color ? COLOR_WORDS[params.color] : 'tone';
      const material =
        params.material && params.material !== 'metal' && params.material !== 'wood'
          ? ` ${params.material}`
          : '';
      const target =
        params.color || params.shade ? `${shade}${color}${material}` : (params.material ?? '');
      return (
        `Change only the ${part} of ${product} to ${target}. Keep exactly the same product ` +
        `model, shape, size and position. ${KEEP}`
      );
    }
    case 'resize':
      return (
        `Make ${product} about 20% ${params.size === 'larger' ? 'larger' : 'smaller'}, keeping its ` +
        `base on the same spot of the floor and the same product design. Fill any uncovered area ` +
        `with the background that should be there. ${KEEP}`
      );
    case 'move':
      return (
        `Move ${product} ${DIRECTION_WORDS[params.direction]}, within the masked area, keeping it ` +
        `on the same floor plane and with the same design and real size. Fill the area it leaves ` +
        `with the background that should be there (floor, wall, nearby furniture). ${KEEP}`
      );
    case 'remove_object':
      return (
        `Remove the ${ctx.removeLabel ?? ctx.objectLabel} inside the mask completely and fill the ` +
        `area with what should be behind it (floor, wall, nearby furniture), matching texture, ` +
        `perspective and lighting. Do not add any new object. ${KEEP}`
      );
  }
}

/** Tipos de objeto → categorías de oficina detectadas (para "quita la mesa de al lado"). */
export const CHAT_TARGET_CATEGORIES: Record<ChatTargetKind, readonly OfficeCategoryCode[]> = {
  table: ['meeting_table', 'private_office_desk', 'workstation', 'benching'],
  chair: ['task_seating', 'executive_seating', 'guest_seating'],
  sofa: ['lounge'],
  storage: ['storage'],
  screen: ['acoustic'],
  other: ['accessory'],
};
/** Palabras en inglés de las etiquetas detectadas (objetos sin categoría de oficina). */
export const CHAT_TARGET_LABELS: Record<ChatTargetKind, readonly string[]> = {
  table: ['table', 'desk'],
  chair: ['chair', 'stool'],
  sofa: ['sofa', 'couch', 'armchair', 'lounge'],
  storage: ['cabinet', 'shelf', 'storage', 'bookcase', 'drawer', 'pedestal'],
  screen: ['screen', 'divider', 'partition', 'panel'],
  other: ['lamp', 'plant', 'rug', 'pot'],
};

const center = (b: NormalizedBox) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/**
 * Elige el objeto a quitar entre los detectados en la foto: del tipo pedido, el más cercano al
 * objeto reemplazado (sin contarlo a él). Si no hay otro de ese tipo y el reemplazado lo es,
 * se quita el reemplazado. `null` = no está en la foto.
 */
export function pickRemovalTarget<
  T extends { id: string; label: string; category: string | null; box: NormalizedBox },
>(
  target: ChatTargetKind | 'self',
  self: { objectId: string; category: string; box: NormalizedBox },
  detections: readonly T[],
): { kind: 'self' } | { kind: 'other'; object: T } | null {
  if (target === 'self') return { kind: 'self' };
  const cats = CHAT_TARGET_CATEGORIES[target] as readonly string[];
  const labels = CHAT_TARGET_LABELS[target];
  const matches = (o: T) =>
    (o.category !== null && cats.includes(o.category)) ||
    labels.some((l) => o.label.toLowerCase().includes(l));
  const me = center(self.box);
  const dist = (o: T) => Math.hypot(center(o.box).x - me.x, center(o.box).y - me.y);
  const others = detections
    .filter((o) => o.id !== self.objectId && matches(o))
    .sort((a, b) => dist(a) - dist(b));
  const nearest = others[0];
  if (nearest) return { kind: 'other', object: nearest };
  if (cats.includes(self.category)) return { kind: 'self' };
  return null;
}
