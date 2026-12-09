/** Hoja leída: cada fila con su número real (1 = primera fila de la planilla). */
export interface Sheet {
  name: string;
  kind: 'sheet' | 'csv';
  rows: { row: number; cells: string[] }[];
}
