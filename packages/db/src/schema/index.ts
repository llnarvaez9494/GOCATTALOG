export * from './enums';
export * from './reference';
export * from './pending';
export * from './tenancy';
export * from './links';
export * from './catalog';
export * from './quotes';
export * from './logistics';
export * from './ai';
export * from './billing';
export * from './audit';
export * from './finder';
export * from './boards';
export * from './security';

/**
 * Clasificación explícita de tablas (la verifican los tests contra la base real).
 *
 * TENANT: datos de un tenant → tenant_id + índice compuesto que empieza por tenant_id.
 * users y audit_log tienen tenant_id NULLABLE (diseñadores/admins de plataforma y
 * acciones de plataforma); el resto, NOT NULL.
 */
export const TENANT_TABLES = [
  'users',
  'designer_links',
  'designer_link_requests',
  'designer_link_events',
  'designer_invitations',
  'products',
  'product_variants',
  'product_specs',
  'product_certifications',
  'product_assets',
  'product_com',
  'product_embeddings',
  'catalog_versions',
  'catalog_changes',
  'catalog_import_items',
  'quotes',
  'quote_items',
  'image_generations',
  'addon_requests',
  'audit_log',
  'tenant_categories',
  'tenant_service_pricing',
  'specialist_inquiries',
] as const;

export const NULLABLE_TENANT_TABLES = ['users', 'audit_log', 'image_generations'] as const;

/**
 * GLOBAL: sin tenant_id, con el motivo de cada una.
 */
export const GLOBAL_TABLES = {
  tenants: 'es la propia tabla de tenants',
  designers: 'identidad del diseñador, se vincula a varios tenants vía designer_links',
  sessions_usage: 'cupo del diseñador con la plataforma, no con un tenant',
  finder_projects: 'proyecto del Finder: es del diseñador (global), no de un tenant',
  space_photos: 'fotos del espacio del diseñador (global), no de un tenant',
  finder_match_queries: 'vector temporal de búsqueda del diseñador (global), no de un tenant',
  finder_replace_sessions:
    'sesión de reemplazo del diseñador (global): el tenant se deduce del producto',
  finder_renders: 'imágenes generadas del diseñador (global), no de un tenant',
  finder_chat_messages: 'instrucciones del Chat IA del diseñador (global), no de un tenant',
  boards: 'tablero (mood board) del diseñador (global), no de un tenant',
  board_sections: 'secciones del tablero del diseñador (global), no de un tenant',
  board_images: 'imágenes de inspiración del diseñador (global), no de un tenant',
  board_pins: 'pines del tablero del diseñador (global): el tenant se deduce del producto',
  board_pin_likes: '"me gusta" anónimos del enlace público de un tablero (global)',
  session_purchases: 'pagos del diseñador a la plataforma, no a un tenant',
  stripe_events: 'bandeja de webhooks: el tenant se conoce al procesar el evento',
  office_categories: 'vocabulario compartido (extensible por INSERT)',
  certification_standards: 'vocabulario compartido (extensible por INSERT)',
  asset_types: 'vocabulario compartido (extensible por INSERT)',
  auth_rate_limits: 'contadores de rate limiting de auth (clave hasheada de IP/email)',
  designer_evidence_files:
    'documentos del diseñador (global); un tenant los ve vía sus solicitudes',
  notifications: 'bandeja por usuario: los diseñadores no pertenecen a un tenant',
  email_outbox: 'cola de correo de la plataforma (destinatarios de cualquier tenant)',
} as const;
