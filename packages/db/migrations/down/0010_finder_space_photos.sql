-- DOWN de 0010_finder_space_photos. Pérdida de datos documentada: se pierden los proyectos
-- del Finder y las filas de sus fotos (los archivos quedan en el bucket space-photos).
DROP TABLE "space_photos";--> statement-breakpoint
DROP TABLE "finder_projects";
