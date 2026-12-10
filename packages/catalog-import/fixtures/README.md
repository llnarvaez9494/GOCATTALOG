# Archivos de prueba — importación de catálogo (Prompt 08)

Generados por `pnpm --filter @gocattalog/catalog-import fixtures` a partir de
`src/testing/fixtures.ts` (los mismos datos que usan los tests). Datos ficticios del tenant de
demostración Northbeam.

| Archivo                     | Qué prueba                                                                                                    | Resultado esperado                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `northbeam-price-list.xlsx` | Lista de precios: 10 productos, encabezados ES/EN, filas de sección, precios con `$`, número y fórmula        | `ready`, **10 productos encontrados**, origen "Price List 2026, fila N"       |
| `northbeam-lista-es.csv`    | CSV en español: `;`, coma decimal, € y medidas en cm                                                          | `ready`, 3 productos (precio en EUR, aviso de otra moneda y conversión de cm) |
| `northbeam-spec-sheet.pdf`  | Ficha técnica de 2 páginas: ANSI/BIFMA X5.1, LEVEL® 2, GREENGUARD Gold, CAL 117, "Meets ANSI/BIFMA standards" | `ready`, 3 productos con página 1/1/2 y certificaciones mapeadas              |
| `corrupt.pdf`               | PDF dañado                                                                                                    | `failed` · `corrupt_file`                                                     |
| `scanned-no-text.pdf`       | PDF sin texto (escaneo)                                                                                       | `failed` · `no_text`                                                          |
| `unrecognized-columns.csv`  | Columnas sin SKU ni nombre                                                                                    | `failed` · `unrecognized_columns`                                             |

## Actualización de catálogo (Prompt 09)

Subir con "Es mi catálogo completo" (alcance `full`) sobre la base de demostración.

| Archivo                            | Qué prueba                                                         | Resultado esperado                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `northbeam-catalog-2026.xlsx`      | El catálogo vigente (los 8 productos del seed), sin cambios        | **0 cambios** (8 sin cambios), también la segunda vez                                                                                      |
| `northbeam-catalog-2026-v2.xlsx`   | Nueva versión: 1 SKU nuevo, precio ×10, BIFMA que desaparece, etc. | **1 nuevo, 3 modificados, 1 descontinuado** (4 sin cambios); NB-GS-300 "Revisar con cuidado", NB-TS-100 "Crítico", NB-ST-700 descontinuado |
| `northbeam-catalog-2026-bulk.xlsx` | Lote de 20 cambios: 8 precios +5% y 12 SKU nuevos (ningún crítico) | 12 nuevos + 8 modificados; "Aprobar todo el lote (20)" → 12 creados · 8 actualizados                                                       |
