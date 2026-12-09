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
