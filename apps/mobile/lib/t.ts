import { MESSAGES, resolveLocale } from '@gocattalog/ui/i18n-config';

/**
 * Textos de la app móvil: los mismos catálogos que la web (packages/ui/src/i18n/messages).
 * Solo se interpolan {variables}; el namespace `finder` no usa plurales ICU.
 */
const deviceLocale = resolveLocale(
  Intl.DateTimeFormat().resolvedOptions().locale.slice(0, 2).toLowerCase(),
);

type Tree = { [key: string]: string | Tree };

export function translator(namespace: 'finder' | 'auth') {
  const tree = MESSAGES[deviceLocale][namespace] as unknown as Tree;
  return (key: string, vars: Record<string, string | number> = {}) => {
    let node: string | Tree | undefined = tree;
    for (const part of key.split('.')) {
      node = typeof node === 'object' ? node[part] : undefined;
    }
    const text = typeof node === 'string' ? node : key;
    return text.replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? `{${name}}`));
  };
}
