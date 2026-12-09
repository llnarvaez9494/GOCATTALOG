'use client';

import {
  ADDON_TYPE_CODES,
  OFFICE_CATEGORY_CODES,
  STOCK_STATUS_CODES,
  toHex,
  type Branding,
  type CertificationCode,
  type OfficeCategoryCode,
  type StockStatusCode,
} from '@gocattalog/domain';
import {
  Badge,
  BrandLogo,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  CertificationBadge,
  Chip,
  DataTable,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  EmptyState,
  ErrorState,
  Field,
  ImageUpload,
  Input,
  LocaleSwitcher,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  SkeletonGroup,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TenantThemeProvider,
  useToast,
  type DataTableColumn,
} from '@gocattalog/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

const COLOR_FIELDS = ['primaryColor', 'secondaryColor', 'accentColor'] as const;
const COLOR_TOKENS = {
  primaryColor: '--color-primary',
  secondaryColor: '--color-secondary',
  accentColor: '--color-accent',
} as const;
const COLOR_LABELS = {
  primaryColor: 'primary',
  secondaryColor: 'secondary',
  accentColor: 'accent',
} as const;
const CERTS: readonly CertificationCode[] = [
  'ANSI_BIFMA_X5_1',
  'LEVEL_2',
  'GREENGUARD_GOLD',
  'TAA',
];
const CHIPS = ['mesh_back', 'adjustable_arms', 'lumbar_support', 'casters'] as const;
const ROW_COUNT = 100;

interface ProductRow {
  id: string;
  n: number;
  category: OfficeCategoryCode;
  status: StockStatusCode;
  weeks: number;
}

/** Datos de muestra deterministas (sin red): 100 filas para la tabla virtualizada. */
const ROWS: ProductRow[] = Array.from({ length: ROW_COUNT }, (_, i) => ({
  id: `row-${String(i)}`,
  n: i + 1,
  category: OFFICE_CATEGORY_CODES[i % OFFICE_CATEGORY_CODES.length] ?? 'storage',
  status: STOCK_STATUS_CODES[(i * 7) % STOCK_STATUS_CODES.length] ?? 'in_stock',
  weeks: (i % 10) + 1,
}));

/**
 * Valor actual (por defecto) de un token, en hex para <input type="color">. El navegador
 * convierte cualquier sintaxis (el CSS compilado expresa oklch como lab()) a sRGB al pintar
 * un píxel en un canvas: así no hay que parsear cada espacio de color.
 */
function currentTokenHex(token: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!value || !ctx) return '';
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
  return toHex({ r: r / 255, g: g / 255, b: b / 255 });
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function DesignSystemShowcase() {
  const [branding, setBranding] = useState<Branding>({});
  const [tenantName, setTenantName] = useState('');
  const [defaults, setDefaults] = useState<Record<string, string>>({});

  // Los selectores de color arrancan con los tokens por defecto leídos del CSS (no hay hex en el código).
  useEffect(() => {
    setDefaults(
      Object.fromEntries(
        COLOR_FIELDS.map((field) => [field, currentTokenHex(COLOR_TOKENS[field])]),
      ),
    );
  }, []);

  return (
    <TenantThemeProvider branding={branding} tenantName={tenantName || null}>
      <ShowcaseBody
        branding={branding}
        defaults={defaults}
        tenantName={tenantName}
        onBranding={setBranding}
        onTenantName={setTenantName}
      />
    </TenantThemeProvider>
  );
}

interface BodyProps {
  branding: Branding;
  defaults: Record<string, string>;
  tenantName: string;
  onBranding: (branding: Branding) => void;
  onTenantName: (name: string) => void;
}

function ShowcaseBody({ branding, defaults, tenantName, onBranding, onTenantName }: BodyProps) {
  const t = useTranslations();
  const ds = useTranslations('designSystem');
  const { toast } = useToast();
  const [category, setCategory] = useState<string>('');
  const [chips, setChips] = useState<Record<string, boolean>>({ mesh_back: true });
  const [opened, setOpened] = useState<string | null>(null);

  const update = (patch: Branding) => {
    onBranding({ ...branding, ...patch });
  };

  const productName = (row: ProductRow) =>
    ds('productName', { category: t(`officeCategory.${row.category}`), n: row.n });

  const columns = useMemo<DataTableColumn<ProductRow>[]>(
    () => [
      {
        id: 'name',
        header: ds('colName'),
        value: productName,
        width: 'minmax(14rem, 2fr)',
      },
      {
        id: 'category',
        header: ds('colCategory'),
        value: (row) => row.category,
        cell: (row) => t(`officeCategory.${row.category}`),
        filterOptions: OFFICE_CATEGORY_CODES.map((code) => ({
          value: code,
          label: t(`officeCategory.${code}`),
        })),
      },
      {
        id: 'status',
        header: ds('colStatus'),
        value: (row) => row.status,
        cell: (row) => <StatusBadge status={row.status} />,
        filterOptions: STOCK_STATUS_CODES.map((code) => ({
          value: code,
          label: t(`stockStatus.${code}`),
        })),
      },
      {
        id: 'weeks',
        header: ds('colLeadTime'),
        value: (row) => row.weeks,
        cell: (row) => ds('weeks', { weeks: row.weeks }),
        align: 'end',
        width: 'minmax(7rem, 0.6fr)',
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se recalcula al cambiar de idioma (t)
    [t, ds],
  );

  return (
    <>
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <BrandLogo />
          <LocaleSwitcher />
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-10 px-4 py-8 sm:px-6 lg:py-12">
        <div className="grid gap-2">
          <h1 className="text-2xl font-semibold sm:text-3xl">{ds('title')}</h1>
          <p className="max-w-2xl text-muted-foreground">{ds('description')}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{ds('brandingTitle')}</CardTitle>
            <CardDescription>{ds('brandingDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            {COLOR_FIELDS.map((field) => (
              <Field key={field} label={ds(COLOR_LABELS[field])}>
                {(ids) => (
                  <Input
                    {...ids}
                    type="color"
                    className="h-10 cursor-pointer p-1"
                    value={branding[field] ?? defaults[field] ?? ''}
                    onChange={(e) => {
                      update({ [field]: e.target.value });
                    }}
                  />
                )}
              </Field>
            ))}
            <Field label={ds('font')}>
              {(ids) => (
                <Input
                  {...ids}
                  value={branding.fontFamily ?? ''}
                  onChange={(e) => {
                    update({ fontFamily: e.target.value });
                  }}
                />
              )}
            </Field>
            <Field label={ds('logoUrl')}>
              {(ids) => (
                <Input
                  {...ids}
                  type="url"
                  value={branding.logoUrl ?? ''}
                  onChange={(e) => {
                    update({ logoUrl: e.target.value });
                  }}
                />
              )}
            </Field>
            <Field label={ds('tenantName')}>
              {(ids) => (
                <Input
                  {...ids}
                  value={tenantName}
                  onChange={(e) => {
                    onTenantName(e.target.value);
                  }}
                />
              )}
            </Field>
          </CardContent>
          <CardFooter>
            <Button
              variant="outline"
              onClick={() => {
                onBranding({});
                onTenantName('');
              }}
            >
              {ds('reset')}
            </Button>
          </CardFooter>
        </Card>

        <Section title={ds('buttons')}>
          <div className="flex flex-wrap gap-2">
            <Button>{ds('primaryAction')}</Button>
            <Button variant="secondary">{ds('secondaryAction')}</Button>
            <Button variant="accent">{ds('accentAction')}</Button>
            <Button variant="outline">{ds('outlineAction')}</Button>
            <Button variant="ghost">{ds('ghostAction')}</Button>
            <Button variant="destructive">{ds('destructiveAction')}</Button>
            <Button disabled>{ds('disabledAction')}</Button>
          </div>
        </Section>

        <Section title={ds('form')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ds('projectName')} hint={ds('projectNameHint')}>
              {(ids) => <Input {...ids} placeholder={ds('projectNamePlaceholder')} />}
            </Field>
            <Field label={ds('category')}>
              {({ id }) => (
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger id={id}>
                    <SelectValue placeholder={t('common.selectPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {OFFICE_CATEGORY_CODES.map((code) => (
                      <SelectItem key={code} value={code}>
                        {t(`officeCategory.${code}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          </div>
        </Section>

        <Section title={ds('badges')}>
          <div className="flex flex-wrap gap-2">
            {STOCK_STATUS_CODES.map((status) => (
              <StatusBadge key={status} status={status} />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {CERTS.map((code, i) => (
              <CertificationBadge
                key={code}
                code={code}
                status={i === 3 ? 'pending' : 'certified'}
              />
            ))}
          </div>
          <div className="grid gap-2">
            <p className="text-sm font-medium">{ds('addons')}</p>
            <div className="flex flex-wrap gap-2">
              {ADDON_TYPE_CODES.map((code) => (
                <Badge key={code} variant="outline">
                  {t(`addon.${code}`)}
                </Badge>
              ))}
            </div>
          </div>
        </Section>

        <Section title={ds('chips')}>
          <div className="flex flex-wrap gap-2">
            {CHIPS.map((key) => (
              <Chip
                key={key}
                detected
                label={ds(`chipLabels.${key}`)}
                selected={chips[key] ?? false}
                onSelectedChange={(selected) => {
                  setChips((c) => ({ ...c, [key]: selected }));
                }}
              />
            ))}
          </div>
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{ds('cardTitle')}</CardTitle>
              <CardDescription>{ds('cardDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2">
              <div className="flex flex-wrap gap-2">
                <StatusBadge status="quick_ship" />
                <CertificationBadge code="ANSI_BIFMA_X5_1" />
              </div>
              <p>{ds('cardBody', { weeks: 3 })}</p>
            </CardContent>
            <CardFooter>
              <Dialog>
                <DialogTrigger asChild>
                  <Button>{ds('dialogTrigger')}</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{ds('dialogTitle')}</DialogTitle>
                    <DialogDescription>{ds('dialogDescription')}</DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">{t('common.cancel')}</Button>
                    </DialogClose>
                    <DialogClose asChild>
                      <Button>{t('common.confirm')}</Button>
                    </DialogClose>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
              <Button
                variant="outline"
                onClick={() =>
                  toast({
                    title: ds('toastTitle'),
                    description: ds('toastDescription'),
                    variant: 'success',
                  })
                }
              >
                {ds('toastTrigger')}
              </Button>
            </CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{ds('tabs')}</CardTitle>
            </CardHeader>
            <Tabs defaultValue="overview">
              <TabsList>
                <TabsTrigger value="overview">{ds('tabOverview')}</TabsTrigger>
                <TabsTrigger value="specs">{ds('tabSpecs')}</TabsTrigger>
                <TabsTrigger value="finishes">{ds('tabFinishes')}</TabsTrigger>
              </TabsList>
              <TabsContent value="overview">{ds('tabOverviewBody')}</TabsContent>
              <TabsContent value="specs">{ds('tabSpecsBody')}</TabsContent>
              <TabsContent value="finishes">{ds('tabFinishesBody')}</TabsContent>
            </Tabs>
          </Card>
        </div>

        <Section title={ds('states')}>
          <div className="grid gap-4 md:grid-cols-3">
            <SkeletonGroup className="rounded-lg border p-4">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </SkeletonGroup>
            <EmptyState />
            <ErrorState onRetry={() => undefined} />
          </div>
        </Section>

        <Section title={ds('staticTable')}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{ds('colName')}</TableHead>
                <TableHead>{ds('colStatus')}</TableHead>
                <TableHead className="text-right">{ds('colLeadTime')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ROWS.slice(0, 4).map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{productName(row)}</TableCell>
                  <TableCell>
                    <StatusBadge status={row.status} />
                  </TableCell>
                  <TableCell className="text-right">{ds('weeks', { weeks: row.weeks })}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>

        <Section title={ds('virtualTable', { count: ROW_COUNT })}>
          <DataTable
            id="design-system-products"
            caption={ds('virtualTable', { count: ROW_COUNT })}
            columns={columns}
            rows={ROWS}
            getRowId={(row) => row.id}
            onRowActivate={(row) => {
              setOpened(productName(row));
            }}
          />
          {opened ? (
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {ds('rowActivated', { name: opened })}
            </p>
          ) : null}
        </Section>

        <Section title={ds('upload')}>
          <ImageUpload onChange={() => undefined} className="max-w-xl" />
        </Section>
      </main>
    </>
  );
}
