import { DETECTION_LABEL_CATEGORY, type OfficeCategoryCode } from '@gocattalog/domain';

/**
 * Etiqueta detectada → categoría de oficina. Primero el mapeo explícito del vocabulario del
 * Finder (`DETECTION_LABEL_CATEGORY`, @gocattalog/domain); para etiquetas libres, reglas por
 * palabra (el orden importa: "table lamp" es accesorio antes que mesa).
 */
const LABEL_CATEGORY: [RegExp, OfficeCategoryCode][] = [
  [/\b(lamp|monitor arm|whiteboard|coat rack|planter)\b/, 'accessory'],
  [/\b(office|task|desk|swivel|ergonomic|mesh) chair\b/, 'task_seating'],
  [/\bexecutive (chair|seat)\b/, 'executive_seating'],
  [/\b(guest|side|visitor|stacking) chair\b/, 'guest_seating'],
  [/\bstool\b/, 'guest_seating'],
  [/\b(sofa|couch|lounge chair|armchair|ottoman|pouf|side table|coffee table)\b/, 'lounge'],
  [/\bchair\b/, 'task_seating'],
  [/\b(conference|meeting|boardroom) table\b/, 'meeting_table'],
  [/\bbench(ing)?\b/, 'benching'],
  [/\b(workstation|cubicle|height-adjustable desk|sit-stand desk|standing desk)\b/, 'workstation'],
  [/\bdesk\b/, 'private_office_desk'],
  [/\btable\b/, 'meeting_table'],
  [/\b(cabinet|pedestal|locker|bookcase|shelf|shelving|credenza|storage)\b/, 'storage'],
  [/\b(phone booth|booth|pod|acoustic panel|screen|partition)\b/, 'acoustic'],
];

export function categoryForLabel(label: string): OfficeCategoryCode | null {
  const normalized = label.trim().toLowerCase();
  if (Object.hasOwn(DETECTION_LABEL_CATEGORY, normalized)) {
    return DETECTION_LABEL_CATEGORY[normalized] ?? null;
  }
  for (const [pattern, category] of LABEL_CATEGORY) {
    if (pattern.test(normalized)) return category;
  }
  return null;
}
