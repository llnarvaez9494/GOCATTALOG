# Gocattalog

SaaS B2B multi-tenant para la industria del mobiliario de oficina (contract furniture). App web + app iOS.

## Stack

| Pieza             | Tecnología                                                            |
| ----------------- | --------------------------------------------------------------------- |
| Monorepo          | pnpm workspaces + Turborepo                                           |
| `apps/web`        | Next.js (App Router) + TypeScript + Tailwind v4, listo para shadcn/ui |
| API               | tRPC v11 dentro de Next.js (`/api/trpc`)                              |
| `apps/mobile`     | Expo (SDK 58) + Expo Router                                           |
| `packages/domain` | Tipos y validaciones Zod compartidas                                  |
| `packages/db`     | Drizzle ORM (sin base de datos configurada todavía)                   |
| `packages/ui`     | Componentes compartidos (vacío por ahora)                             |
| `packages/config` | ESLint (flat), Prettier, tsconfig y tokens de Tailwind compartidos    |
| Tests             | Vitest (`domain`, `db`)                                               |

```
gocattalog/
├─ apps/
│  ├─ web/        Next.js + tRPC (src/app/api/trpc/[trpc]/route.ts)
│  └─ mobile/     Expo + Expo Router (app/)
├─ packages/
│  ├─ config/     eslint/, tsconfig/, prettier.config.js
│  ├─ domain/     src/*.ts + *.test.ts
│  ├─ db/         src/*.ts + *.test.ts
│  └─ ui/         src/index.ts
├─ .github/workflows/ci.yml
├─ turbo.json
└─ pnpm-workspace.yaml
```

Los paquetes se consumen como **fuente TypeScript** (sin paso de build propio): Next los compila con
`transpilePackages` y Metro (Expo) los resuelve de forma nativa.

## Requisitos

- Node.js **22.12+** (ver `.nvmrc`; Node 24 también funciona)
- pnpm **10.34.9** (fijado en `packageManager`). Con corepack:

```bash
corepack enable          # en Windows puede requerir una terminal como administrador
# o, sin habilitarlo globalmente:
corepack pnpm@10.34.9 --version
```

## Instalación

```bash
git clone <repo> gocattalog && cd gocattalog
pnpm install
cp .env.example .env     # completa los valores locales; nunca commitees .env
```

## Comandos (desde la raíz)

| Comando             | Qué hace                                                           |
| ------------------- | ------------------------------------------------------------------ |
| `pnpm dev`          | Levanta web (http://localhost:3000) y Expo dev server              |
| `pnpm lint`         | ESLint en todos los paquetes (TypeScript con información de tipos) |
| `pnpm typecheck`    | `tsc --noEmit` en todos los paquetes                               |
| `pnpm test`         | Vitest en `domain`, `db` y `web` (auth, guards, tenancy)           |
| `pnpm build`        | `next build` (web) + `expo export --platform ios` (mobile)         |
| `pnpm format`       | Prettier sobre todo el repo                                        |
| `pnpm format:check` | Verifica formato (lo corre el CI)                                  |

Un solo paquete: `pnpm --filter @gocattalog/web dev`, `pnpm --filter @gocattalog/domain test`, etc.

App iOS en desarrollo: `pnpm --filter @gocattalog/mobile dev` y abre con Expo Go o el simulador
(`i` en la terminal, requiere macOS para el simulador).

Verificar la API: con `pnpm --filter @gocattalog/web dev` corriendo, abre
`http://localhost:3000/api/trpc/health`.

## Base de datos (`packages/db`)

PostgreSQL en Supabase + Drizzle ORM + pgvector. Esquema en `packages/db/src/schema/*`,
migraciones versionadas en `packages/db/migrations/` (UP) y `packages/db/migrations/down/` (DOWN).

| Comando (`pnpm --filter @gocattalog/db …`) | Qué hace                                                          |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `db:generate`                              | Genera el SQL UP a partir del esquema Drizzle (drizzle-kit)       |
| `db:check`                                 | Verifica la consistencia de las migraciones generadas             |
| `db:migrate` (`-- --to N`)                 | Aplica las migraciones pendientes (o hasta la versión N)          |
| `db:rollback` (`-- --steps N` / `--all`)   | Revierte la última migración (o N, o todas). Bloqueado en prod    |
| `db:status`                                | Lista las migraciones y si están aplicadas                        |
| `db:seed`                                  | Seed de demostración idempotente (8 productos). Bloqueado en prod |

Reglas:

- **Toda tabla de tenant lleva `tenant_id`** con un índice compuesto que empieza por `tenant_id`.
  La clasificación tenant/global vive en `src/schema/index.ts` y un test la compara con la base real.
- Cambiar el esquema = editar `src/schema/*` → `db:generate` → escribir a mano el DOWN en
  `migrations/down/<tag>.sql`. El runner no arranca si falta un DOWN, y falla si un archivo
  ya aplicado cambió (checksum). El CI falla si esquema y migraciones divergen.
- Nunca `drizzle-kit push` ni `drizzle-kit migrate` contra Supabase: solo `db:migrate`.
- Nunca `db:rollback --all` contra producción.
- Tests: PGlite en memoria por defecto (sin Docker). Con `TEST_DATABASE_URL` corren contra
  Postgres real (en CI, el servicio `pgvector/pgvector:pg17`).

## Autenticación y autorización (`apps/web/src/server`)

Supabase Auth (email + contraseña, verificación de correo obligatoria) detrás de tRPC.

- **Identidad vs. permisos:** Supabase solo dice quién es y si verificó el correo. El rol y el
  `tenant_id` salen siempre de la tabla `users`, nunca del token ni del input.
- **Guards** (`trpc.ts`): `sessionProcedure` (sesión válida) → `protectedProcedure` (+ correo
  verificado) → `adminProcedure`, `manufacturerProcedure`, `dealerProcedure`,
  `tenantMemberProcedure`, `designerProcedure`. Los procedimientos de tenant filtran por
  `ctx.tenantId`; un recurso de otro tenant responde `NOT_FOUND`.
- **Matriz de permisos:** `policy.ts` (`PERMISSIONS`), única fuente de verdad.
- **Endpoints:** `auth.signUp`, `auth.signIn`, `auth.me`, `auth.logout`,
  `auth.requestEmailVerification`, `designerLinks.approve`, `admin.setUserRole`,
  `catalog.productPrice`. El cliente envía `Authorization: Bearer <access_token>`.
- **Catálogo:** `catalog.productPrice` solo expone productos publicados (`status = 'active'`);
  sin acceso al tenant dueño (o con borrador/descontinuado) responde `NOT_FOUND`, sin datos.
- **audit_log:** login exitoso, logout, aprobación de vínculo, cambio de rol e impersonación
  (helper listo para el Prompt 25). La IP se guarda como HMAC con `AUTH_HASH_SECRET`.
- **Rate limiting** en Postgres (`auth_rate_limits`, claves HMAC, compartido entre instancias).
  Login: 20/15 min por IP; 5 fallos/15 min por correo+IP (el atacante se bloquea a sí mismo,
  no a la víctima); 50 fallos/15 min por correo desde cualquier IP (temporal). Un login exitoso
  reinicia los contadores de fallos. Registro 5/h por IP; reenvío de verificación 3/h por
  correo y 10/h por IP.
- **IP del cliente** (`client-ip.ts`): solo de headers de un proxy de confianza. En Vercel,
  `x-vercel-forwarded-for`; en otro hosting, la entrada N-ésima desde la derecha de
  `x-forwarded-for` (`TRUSTED_PROXY_HOPS`). La app debe ir detrás de ese proxy.
- **Supabase (configuración única):** activar "Confirm email"; mantener también sus límites de
  auth (la anon key es pública y alguien podría llamar a Supabase directamente).
- Tests: `pnpm --filter @gocattalog/web test` (PGlite + seed + proveedor de identidad falso).

## Onboarding del fabricante (`apps/web`)

Wizard auto-servicio en `/onboarding` (fabricante con email verificado). Cada paso se valida con
el **mismo esquema Zod** en cliente y servidor (`packages/domain/src/onboarding.ts`) y se guarda
al pulsar _Siguiente_ o _Guardar y salir_ (`onboarding.saveStep`): el paso alcanzado queda en
`tenants.onboarding_step`, así que al volver a iniciar sesión se retoma donde se quedó.

| Paso              | Captura                                                                                  | Dónde se guarda                                                       |
| ----------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1 Identidad       | logo (URL o archivo PNG/JPEG/WEBP ≤2 MB), colores primario/secundario/acento, tipografía | `tenants.branding_json` (se aplica en vivo con `TenantThemeProvider`) |
| 2 Contacto        | nombre comercial, nombre legal, email de cotizaciones, teléfono, sitio web               | `tenants.name`, `legal_name`, `quote_email`, `phone`, `website`       |
| 3 Idioma          | en / fr / es                                                                             | `tenants.locale_default`                                              |
| 4 Categorías      | checkboxes de `office_categories`                                                        | `tenant_categories` → filtros del Finder (`tenant.categories`)        |
| 5 Precios         | umbral enterprise (default 10), moneda                                                   | `tenants.enterprise_threshold`, `currency`                            |
| 6 Primer producto | SKU, nombre, categoría, precio base — opcional                                           | `products` (`status = draft`)                                         |

Al terminar (`onboarding.complete`) se marca `onboarding_completed_at`; `subscription_status`
sigue en `none`. "Necesito ayuda" (`onboarding.requestHelp`, 5/h por usuario) registra
`onboarding.help_requested` en `audit_log` con el paso. Logos: `POST /api/uploads/logo`
(Supabase Storage, bucket público `tenant-assets`; en modo demo, memoria + `/api/assets/…`).

### Modo demo local (sin Supabase ni Postgres)

`GOCATTALOG_DEMO=1` usa una base PGlite **en memoria** (migrada + seed) y un proveedor de identidad
falso; se pierde al reiniciar y se niega a arrancar en Vercel. Cuentas con contraseña
`demo-gocattalog-2026`: `new-maker@demo.gocattalog.test` (fabricante sin onboarding) y las del seed.

```bash
pnpm --filter @gocattalog/web build
GOCATTALOG_DEMO=1 pnpm --filter @gocattalog/web start
```

## Design system (`packages/ui`)

Regla: **el branding es configuración, no código.** Ningún componente conoce colores, logos ni
nombres de cliente: solo leen tokens CSS.

- **Tokens** (`@gocattalog/ui/tokens.css`, Tailwind v4 `@theme`): `--color-primary`,
  `--color-secondary`, `--color-accent`, `--font-family`, `--logo-url`, más neutros, estados
  (success/warning/info/danger) y 3 breakpoints mobile-first (`sm` 40rem, `md` 64rem, `lg` 90rem).
- **`<TenantThemeProvider branding={tenant.branding_json}>`** (o `fetchBranding`) valida el JSON
  campo por campo (colores hex/rgb/oklch, fuente, logo https; lo inválido se descarta) y lo
  inyecta como variables CSS en runtime, en su contenedor y en `<html>` (para los portales).
  Calcula además `-foreground` (texto legible sobre el color) y `-text` (el color oscurecido
  hasta 4.5:1 sobre el fondo), así cualquier marca cumple contraste AA.
- **API:** `tenant.branding({ tenantId })` (tRPC, pública) devuelve nombre + branding validado.
- **i18n:** next-intl, `en`/`fr`/`es` en `packages/ui/src/i18n/messages`. `<I18nProvider>` cambia
  de idioma sin recargar (estado de React + cookie `gc_locale` para el primer render).
- **Componentes:** Button, Input/Label/Field, Select, Card, Badge, Dialog, Toast, Table, Tabs,
  Skeleton, EmptyState, ErrorState, Chip, StatusBadge, CertificationBadge, DataTable
  (virtualizada, filtros persistentes), ImageUpload (archivo o cámara), BrandLogo,
  LocaleSwitcher, PoweredByFooter.
- **Vitrina:** `pnpm dev` → http://localhost:3000/design-system (editor de branding en vivo).
- **Guardas en tests:** `source-hygiene.test.ts` falla si aparece un hex o un texto visible
  escrito a mano en `packages/ui/src`; `tokens.test.ts` verifica contraste AA de los tokens.

## IA (`packages/ai-provider`)

Regla no negociable: **ninguna llamada a IA ocurre fuera de esta capa.** La UI y los routers
usan `createAI({ db }).forScope({ tenantId, designerId })`, que expone la interfaz única
`AIProvider`: `detectObjects`, `segmentObject`, `replaceObject`, `chatEdit`.

- **Sin configurar nada funciona:** `AI_DETECT_PROVIDER` / `AI_EDIT_PROVIDER` valen `stub` por
  defecto (mocks deterministas, PNG reales, 2 s de latencia simulada y costo simulado).
- **Proveedores reales = solo variables de entorno:** detección `ultralytics` (VLM zero-shot,
  `ULTRALYTICS_API_KEY`) o `grounding-dino` (Roboflow Inference, `GROUNDING_DINO_URL` + key);
  edición `flux` (FLUX 3.1 de BFL con máscara: solo cambian los píxeles blancos, `BFL_API_KEY`).
- **Finder Match (embeddings):** `AI_EMBED_PROVIDER` = `stub` (por defecto, sin significado
  visual) o `jina` (Jina CLIP v2, 1024 dims, `JINA_API_KEY`). Los vectores del catálogo viven en
  `product_embeddings` (`indexCatalogEmbeddings`); al cambiar de modelo hay que re-indexar.
  Si falta la key, cae al stub con un aviso `ai.provider.fallback_to_stub` en el log.
- **Cola:** BullMQ + Redis (`REDIS_URL`), reintentos con backoff exponencial y dead-letter queue
  `ai-operations-dlq` (job original + motivo). Worker: `pnpm --filter @gocattalog/ai-provider
worker` (necesita `REDIS_URL` y `DATABASE_URL`). Sin `REDIS_URL` las operaciones corren en el
  proceso (dev); con `AI_REQUIRE_QUEUE=true` fallan con `AI_QUEUE_UNAVAILABLE`, sin crash.
- **Cache por variante:** `variant:{productId}:{variantHash}` en Redis → URL del render en el
  storage. Se consulta antes de llamar a la IA; un acierto cuesta 0 y queda `cached = true`.
- **Costos:** cada llamada (stub o real, cacheada o fallida) es una fila de `image_generations`
  con operación, proveedor, `cost_usd`, `cached` y `status`.
- **Guarda en CI:** el paso _AI layer boundary_ falla si aparece un host, key o cliente de cola
  de IA fuera de `packages/ai-provider`.

## Production TODOs

Pendientes para el **despliegue en producción**. Ninguno bloquea el desarrollo local: el modo
demo (`GOCATTALOG_DEMO=1`) y los tests usan almacenamiento y correo en memoria.

- [ ] **Bucket `designer-evidence` (Supabase Storage, privado).** Guarda licencias, certificados
      de reventa y membresías que suben los diseñadores (Prompt 09.5). Debe ser **privado**: se
      sirve solo por `/api/designer-evidence/[fileId]`, que comprueba quién lo pide. Sin el bucket,
      la subida de evidencia falla en producción; la solicitud sin documentos sigue funcionando.
- [ ] **`RESEND_API_KEY` y `EMAIL_FROM`.** Credenciales del correo saliente (Resend). Sin ellas
      los correos se encolan en `email_outbox` con estado `pending` y no se envían.
- [ ] **Worker de correo.** Programar un proceso (cron o worker) que llame a
      `deliverPendingEmails` (`apps/web/src/server/notify.ts`) para enviar la bandeja de salida;
      reintenta hasta 5 veces y marca `failed` después. Hoy no hay nada programado.
- [ ] **Bucket `catalog-imports` (privado) y `CATALOG_IMPORT_REQUIRE_QUEUE`** para la importación
      de catálogos (Prompt 08).
- [ ] **Bucket `space-photos` (Supabase Storage, privado)** para las fotos del Finder (Prompt 11),
      con `file_size_limit` = 10 MB y `allowed_mime_types` = `image/jpeg, image/png, image/webp`.
      Las fotos se suben directo con URL firmada y se ven con URL firmada de 10 min.
- [ ] **Limpieza de subidas abandonadas:** cron que borre las filas `space_photos` en `pending`
      de más de 24 h y sus objetos del bucket.
- [ ] **Sesión persistente en la app móvil** (`expo-secure-store`): hoy el token vive en memoria y
      se pierde al cerrar la app.

## Future Features

Fuera del alcance del Prompt 22 (correo de cotización y logística), planificadas aparte:

- [ ] **PDF de la cotización** (Prompt 22.5): hoy el correo lleva la tabla HTML inline y el resumen se descarga como texto.
- [ ] **SIF de la cotización** (Prompt 22.6): exportar los ítems en formato SIF para el dealer.
- [ ] **3D desde la configuración**: generar el modelo 3D de la variante configurada (hoy se enlaza el 3D del fabricante, si existe).
- [ ] **Conversión de CAD**: convertir entre formatos (DWG/RFA/SKP/IFC); hoy se enlazan los archivos tal como los sube el fabricante.

## Variables de entorno

Todas están documentadas en [`.env.example`](./.env.example). Reglas:

- `.env` y `.env.*` están en `.gitignore` (excepto `.env.example`).
- `NEXT_PUBLIC_*` y `EXPO_PUBLIC_*` se exponen al cliente: nunca pongas secretos en ellas.
- Turborepo corre en modo estricto de entorno: una variable nueva que afecte el build debe
  declararse en `turbo.json` (`env` / `globalPassThroughEnv`).

## CI

`.github/workflows/ci.yml` corre en cada pull request y en push a `main`:
install (`--frozen-lockfile`) → format:check → lint → typecheck → test → build.

### Bloquear el merge si falla (configuración única en GitHub)

El workflow solo reporta el estado; el bloqueo lo hace la protección de rama:

1. GitHub → **Settings → Branches → Add branch ruleset** (o _Branch protection rule_) para `main`.
2. Activa **Require a pull request before merging**.
3. Activa **Require status checks to pass** y agrega el check **`ci`**.
4. (Recomendado) **Require branches to be up to date before merging**.

Con `gh` (requiere permisos de admin):

```bash
gh api -X PUT repos/<owner>/<repo>/branches/main/protection \
  -F required_status_checks[strict]=true \
  -F required_status_checks[contexts][]=ci \
  -F enforce_admins=true \
  -F required_pull_request_reviews=null \
  -F restrictions=null
```

En repos privados la protección de ramas requiere un plan de pago de GitHub.

## Notas

- **OneDrive:** si el repo vive dentro de una carpeta sincronizada (OneDrive/Dropbox), `node_modules`
  y `.next` generan bloqueos de archivos y sincronización masiva. Recomendado: clonar en una carpeta
  local, p. ej. `C:\dev\gocattalog`.
- **`expo export` falla con `Unable to resolve module ../core/index.js` (Windows):** pasa cuando el
  store de pnpm vive en una carpeta virtualizada (p. ej. al correr desde una app empaquetada MSIX) y los
  hard links quedan como reparse points que Metro ignora. Solución: reinstalar copiando archivos:
  `pnpm install --config.package-import-method=copy`.
- Expo fija la versión de React: al actualizar el SDK de Expo, alinea `react`/`react-dom` en `apps/web`
  y `packages/ui` a la misma versión exacta (una sola copia de React en el monorepo).
- Instala dependencias nativas de la app móvil con `pnpm --filter @gocattalog/mobile exec expo install <pkg>`
  para obtener versiones compatibles con el SDK.
