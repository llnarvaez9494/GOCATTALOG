-- DOWN de 0017_project_boards. Pérdida de datos: tableros, secciones, pines, imágenes de
-- inspiración (solo las filas: los archivos del bucket privado quedan huérfanos) y los
-- "me gusta" del enlace público.
DROP TABLE IF EXISTS "board_pin_likes", "board_pins", "board_images", "board_sections", "boards" CASCADE;
