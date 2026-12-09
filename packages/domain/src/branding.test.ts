import { describe, expect, it } from 'vitest';

import { brandingToCssVars, parseBranding, THEME_NEUTRALS } from './branding';
import { contrastRatio, parseCssColor, toHex, WCAG_AA_NORMAL } from './color';

const rgb = (value: string) => {
  const parsed = parseCssColor(value);
  if (!parsed) throw new Error(`color inválido: ${value}`);
  return parsed;
};

describe('color', () => {
  it('lee hex, rgb() y oklch()', () => {
    expect(toHex(rgb('#1f3a5f'))).toBe('#1f3a5f');
    expect(toHex(rgb('#fff'))).toBe('#ffffff');
    expect(toHex(rgb('rgb(31 58 95)'))).toBe('#1f3a5f');
    expect(toHex(rgb('rgba(31, 58, 95, 0.5)'))).toBe('#1f3a5f');
    expect(toHex(rgb('oklch(1 0 0)'))).toBe('#ffffff');
    expect(toHex(rgb('oklch(0 0 0)'))).toBe('#000000');
  });

  it('rechaza lo que no es un color', () => {
    for (const value of ['red', 'url(x)', '#12', 'rgb(1 2)', 'oklch(a b c)', 'expression(1)']) {
      expect(parseCssColor(value), value).toBeNull();
    }
  });

  it('contraste WCAG: negro sobre blanco = 21', () => {
    expect(contrastRatio(rgb('#000'), rgb('#fff'))).toBeCloseTo(21, 5);
  });
});

describe('branding', () => {
  it('valida campo por campo: conserva lo válido y descarta lo inválido', () => {
    expect(
      parseBranding({
        primaryColor: '#1F3A5F',
        accentColor: 'red; background: url(x)',
        fontFamily: 'Inter, "Helvetica Neue", sans-serif',
        logoUrl: 'javascript:alert(1)',
        extra: 'ignored',
      }),
    ).toEqual({ primaryColor: '#1F3A5F', fontFamily: 'Inter, "Helvetica Neue", sans-serif' });
    expect(parseBranding(null)).toEqual({});
    expect(parseBranding('nope')).toEqual({});
    expect(parseBranding({ logoUrl: null })).toEqual({});
  });

  it('acepta logos https o rutas propias, nunca http ni rutas con comillas o paréntesis', () => {
    expect(parseBranding({ logoUrl: 'https://cdn.example.com/a.svg' }).logoUrl).toBeDefined();
    expect(parseBranding({ logoUrl: '/brand/logo.png' }).logoUrl).toBeDefined();
    for (const bad of ['http://x.com/a.png', '/a.png")', "/a'.png", '//evil.com/a.png']) {
      expect(parseBranding({ logoUrl: bad }).logoUrl, bad).toBeUndefined();
    }
  });

  it('genera las variables CSS de marca (sin branding, ninguna)', () => {
    expect(brandingToCssVars({})).toEqual({});
    const vars = brandingToCssVars({
      primaryColor: 'rgb(31 58 95)',
      fontFamily: 'Inter',
      logoUrl: 'https://cdn.example.com/a.svg',
    });
    expect(vars['--color-primary']).toBe('rgb(31 58 95)');
    expect(vars['--color-primary-foreground']).toBe(THEME_NEUTRALS.onDark);
    expect(vars['--font-family']).toBe('Inter');
    expect(vars['--logo-url']).toBe('url("https://cdn.example.com/a.svg")');
  });

  it.each([
    'rgb(255 255 0)',
    'rgb(0 0 0)',
    'rgb(250 200 210)',
    'oklch(0.9 0.2 130)',
    '#777777',
    '#767676',
    'rgb(0 128 128)',
    'rgb(230 0 0)',
  ])('AA garantizado con cualquier color de marca: %s', (color) => {
    const vars = brandingToCssVars({ primaryColor: color });
    const background = rgb(THEME_NEUTRALS.background);
    const fg = rgb(vars['--color-primary-foreground'] ?? '');
    const text = rgb(vars['--color-primary-text'] ?? '');
    expect(contrastRatio(fg, rgb(color))).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
    expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
  });
});

describe('AA en toda la gama', () => {
  it('216 colores (cubo RGB 6×6×6): texto sobre la marca y marca como texto cumplen 4.5:1', () => {
    const steps = [0, 51, 102, 153, 204, 255];
    const background = rgb(THEME_NEUTRALS.background);
    const failures: string[] = [];
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) {
          const color = `rgb(${String(r)} ${String(g)} ${String(b)})`;
          const vars = brandingToCssVars({ accentColor: color });
          const fg = rgb(vars['--color-accent-foreground'] ?? '');
          const text = rgb(vars['--color-accent-text'] ?? '');
          if (contrastRatio(fg, rgb(color)) < WCAG_AA_NORMAL) failures.push(`fg ${color}`);
          if (contrastRatio(text, background) < WCAG_AA_NORMAL) failures.push(`text ${color}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
