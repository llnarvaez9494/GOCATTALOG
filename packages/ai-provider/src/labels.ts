import type { OfficeCategoryCode } from '@gocattalog/domain';

/**
 * Etiqueta detectada → categoría de oficina. Las etiquetas son las que pide el Finder (texto
 * libre en inglés, como las entienden los modelos de detección).
 */
const LABEL_CATEGORY: [RegExp, OfficeCategoryCode][] = [
  [/\b(office|task|desk|swivel|ergonomic|mesh) chair\b/, 'task_seating'],
  [/\bexecutive (chair|seat)\b/, 'executive_seating'],
  [/\b(guest|side|visitor|stacking) chair\b/, 'guest_seating'],
  [/\b(sofa|couch|lounge chair|armchair|ottoman|pouf)\b/, 'lounge'],
  [/\bchair\b/, 'task_seating'],
  [/\b(conference|meeting|boardroom) table\b/, 'meeting_table'],
  [/\bbench(ing)?\b/, 'benching'],
  [/\b(workstation|cubicle)\b/, 'workstation'],
  [/\b(desk|standing desk|sit-stand desk)\b/, 'private_office_desk'],
  [/\btable\b/, 'meeting_table'],
  [/\b(cabinet|pedestal|locker|bookcase|shelf|shelving|credenza|storage)\b/, 'storage'],
  [/\b(phone booth|pod|acoustic panel|screen|partition)\b/, 'acoustic'],
  [/\b(lamp|monitor arm|whiteboard|coat rack|planter)\b/, 'accessory'],
];

export function categoryForLabel(label: string): OfficeCategoryCode | null {
  const normalized = label.trim().toLowerCase();
  for (const [pattern, category] of LABEL_CATEGORY) {
    if (pattern.test(normalized)) return category;
  }
  return null;
}
