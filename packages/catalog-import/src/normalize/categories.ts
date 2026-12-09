import { OFFICE_CATEGORY_CODES } from '@gocattalog/domain';

import { normalizeLabel } from '../text';

/**
 * Texto de categoría (inglés, español o francés) → código de `office_categories`. El orden
 * importa: lo más específico primero ("executive desk" es escritorio, no asiento ejecutivo;
 * "workstation desk" es estación de trabajo).
 */
const RULES: readonly (readonly [RegExp, string])[] = [
  [
    /\b(executive|ejecutiv\w*|direccion|direction|director)\b.*\b(chair|chairs|seating|seat|silla|sillas|sillon|fauteuil)\b/,
    'executive_seating',
  ],
  [
    /\b(chair|chairs|seating|silla|sillas|sillon|fauteuil)\b.*\b(executive|ejecutiv\w*|direccion|de direction)\b/,
    'executive_seating',
  ],
  [/\b(acoustic\w*|acustic\w*|acoustique|phone booth|booth|cabina|pod|pods)\b/, 'acoustic'],
  [
    /\b(guest|visitor|visitors|side chair|stacking|stack chair|visitante\w*|visita|visiteur\w*|confidente|reception seating)\b/,
    'guest_seating',
  ],
  [
    /\b(lounge|sofa|sofas|settee|loveseat|ottoman|armchair|soft seating|canape|canapes|butaca)\b/,
    'lounge',
  ],
  [
    /\b(task|operativ\w*|ergonomic\w*|travail|stool|stools|taburete\w*|tabouret\w*)\b/,
    'task_seating',
  ],
  [/\b(bench|benching|benches)\b/, 'benching'],
  [
    /\b(workstation\w*|cubicle\w*|estacion\w* de trabajo|poste\w* de travail|panel system|open plan)\b/,
    'workstation',
  ],
  [
    /\b(desk|desks|escritorio\w*|bureau\w*|sit stand|standing desk|height adjustable desk|private office)\b/,
    'private_office_desk',
  ],
  [
    /\b(storage|cabinet\w*|pedestal\w*|locker\w*|bookcase\w*|shelving|shelf|shelves|credenza\w*|almacenamiento|archivador\w*|armario\w*|rangement|caisson\w*|archivo\w*)\b/,
    'storage',
  ],
  [
    /\b(conference|meeting|boardroom|training table|tables?|mesa|mesas|reunion|juntas)\b/,
    'meeting_table',
  ],
  [
    /\b(accessor\w*|accesorio\w*|monitor arm\w*|lamp\w*|lighting|lampara\w*|organizer\w*)\b/,
    'accessory',
  ],
  // Asiento sin más detalle → silla operativa (el usuario lo puede cambiar en la bandeja).
  [/\b(chair|chairs|seating|silla|sillas|chaise\w*|seat)\b/, 'task_seating'],
];

const CODES = new Set<string>(OFFICE_CATEGORY_CODES);

/** Código de categoría o null si el texto no alcanza para decidir. */
export function mapCategory(text: string | null | undefined): string | null {
  if (!text) return null;
  const n = normalizeLabel(text);
  if (!n) return null;
  const asCode = n.replace(/ /g, '_');
  if (CODES.has(asCode)) return asCode;
  for (const [re, code] of RULES) if (re.test(n)) return code;
  return null;
}
