/**
 * @gocattalog/ui — design system de Gocattalog.
 * Tokens: `@gocattalog/ui/tokens.css`. Branding por tenant en runtime: <TenantThemeProvider>.
 * i18n (en/fr/es) con next-intl: <I18nProvider>.
 */
export { cn } from './lib/cn';

export {
  TenantThemeProvider,
  useTenantTheme,
  type TenantTheme,
  type TenantThemeProviderProps,
} from './theme/tenant-theme-provider';

export { I18nProvider, useLocaleControl, type I18nProviderProps } from './i18n';
export { MESSAGES, LOCALE_COOKIE, resolveLocale, type Messages } from './i18n/config';

export { Button, buttonVariants, type ButtonProps } from './components/button';
export { Input, Label, Field, inputClassName, type FieldProps } from './components/input';
export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectItem,
} from './components/select';
export {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from './components/card';
export { Badge, badgeVariants, type BadgeProps } from './components/badge';
export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from './components/dialog';
export { ToastProvider, useToast, type ToastOptions, type ToastVariant } from './components/toast';
export {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableCaption,
} from './components/table';
export { Tabs, TabsList, TabsTrigger, TabsContent } from './components/tabs';
export { Skeleton, SkeletonGroup } from './components/skeleton';
export { EmptyState, ErrorState, type ErrorStateProps } from './components/states';
export { Chip, type ChipProps } from './components/chip';
export {
  StatusBadge,
  CertificationBadge,
  PendingBadge,
  ProductStatusBadge,
  AssetStatusBadge,
  type PendingBadgeProps,
  type StatusBadgeProps,
  type CertificationBadgeProps,
} from './components/status-badge';
export { BrandLogo, PoweredByFooter, LocaleSwitcher } from './components/brand';
export {
  DataTable,
  dataTableStorageKey,
  type DataTableColumn,
  type DataTableFilters,
  type DataTableProps,
} from './components/data-table';
export {
  ImageUpload,
  validateImageFile,
  IMAGE_UPLOAD_TYPES,
  type ImageUploadProps,
  type ImageUploadError,
} from './components/image-upload';
export { SpacePhotoUpload, type SpacePhotoUploadProps } from './components/space-photo-upload';
export {
  CATEGORY_COLORS,
  colorForObject,
  DetectionOverlay,
  type DetectionOverlayProps,
} from './components/detection-overlay';
export { canvasCodec, xhrTransport } from './components/canvas-codec';
export { BeforeAfter, type BeforeAfterProps } from './components/before-after';
