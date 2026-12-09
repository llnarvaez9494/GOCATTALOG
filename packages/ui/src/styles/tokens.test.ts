// @vitest-environment node
import { readFileSync } from 'node:fs';

import { contrastRatio, parseCssColor, THEME_NEUTRALS } from '@gocattalog/domain';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

/** Tokens de color con valor literal (oklch) en tokens.css. */
const tokens = Object.fromEntries(
  [...css.matchAll(/--color-([a-z-]+):\s*(oklch\([^)]*\))\s*;/g)].map((m) => [m[1], m[2]]),
) as Record<string, string>;

const color = (name: string) => {
  const value = tokens[name];
  const rgb = value ? parseCssColor(value) : null;
  if (!rgb) throw new Error(`token --color-${name} ausente o inválido`);
  return rgb;
};

/** Pares texto/fondo que usan los componentes: deben cumplir WCAG AA (4.5:1). */
const TEXT_PAIRS: [fg: string, bg: string][] = [
  ['foreground', 'background'],
  ['foreground', 'surface'],
  ['foreground', 'muted'],
  ['muted-foreground', 'background'],
  ['muted-foreground', 'surface'],
  ['muted-foreground', 'muted'],
  ['primary-foreground', 'primary'],
  ['primary-text', 'background'],
  ['secondary-foreground', 'secondary'],
  ['secondary-text', 'background'],
  ['accent-foreground', 'accent'],
  ['accent-text', 'background'],
  ['success-foreground', 'success'],
  ['warning-foreground', 'warning'],
  ['info-foreground', 'info'],
  ['danger-foreground', 'danger'],
  ['danger-foreground', 'background'],
];

describe('tokens.css', () => {
  it.each(TEXT_PAIRS)('contraste AA: %s sobre %s', (fg, bg) => {
    expect(contrastRatio(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it('el borde de los inputs cumple 3:1 (WCAG 1.4.11, componentes de interfaz)', () => {
    expect(contrastRatio(color('input'), color('background'))).toBeGreaterThanOrEqual(3);
  });

  it('los neutros coinciden con THEME_NEUTRALS del dominio', () => {
    expect(tokens.background).toBe(THEME_NEUTRALS.background);
    expect(tokens['on-dark']).toBe(THEME_NEUTRALS.onDark);
    expect(tokens['on-light']).toBe(THEME_NEUTRALS.onLight);
  });

  it('exactamente tres breakpoints, mobile-first (de menor a mayor)', () => {
    expect(css).toContain('--breakpoint-*: initial;');
    const breakpoints = [...css.matchAll(/--breakpoint-(sm|md|lg):\s*([\d.]+)rem/g)].map((m) =>
      Number(m[2]),
    );
    expect(breakpoints).toHaveLength(3);
    expect([...breakpoints].sort((a, b) => a - b)).toEqual(breakpoints);
  });

  it('define todos los tokens de branding pedidos', () => {
    for (const name of ['primary', 'secondary', 'accent']) expect(tokens[name]).toBeTruthy();
    expect(css).toMatch(/--font-family:/);
    expect(css).toMatch(/--logo-url:/);
  });
});
