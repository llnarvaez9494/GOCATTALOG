import { contrastRatio, parseCssColor, THEME_NEUTRALS } from '@gocattalog/domain';
import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { BrandLogo } from '../components/brand';
import { Button } from '../components/button';
import { I18nProvider } from '../i18n';
import { TenantThemeProvider, useTenantTheme } from './tenant-theme-provider';

const ACME = {
  primaryColor: 'rgb(200 30 40)',
  secondaryColor: 'oklch(0.93 0.02 30)',
  accentColor: 'rgb(20 120 90)',
  fontFamily: 'Inter, Helvetica',
  logoUrl: 'https://cdn.example.com/acme/logo.svg',
};
const NORTHBEAM = {
  primaryColor: 'oklch(0.45 0.12 160)',
  logoUrl: 'https://cdn.example.com/northbeam/logo.png',
};

function Screen({ branding, tenantName }: { branding: unknown; tenantName: string }) {
  return (
    <I18nProvider initialLocale="en">
      <TenantThemeProvider branding={branding} tenantName={tenantName}>
        <BrandLogo />
        <Button>go</Button>
      </TenantThemeProvider>
    </I18nProvider>
  );
}

const themeRoot = () => {
  const el = document.querySelector<HTMLElement>('[data-gc-theme]');
  if (!el) throw new Error('sin contenedor de tema');
  return el;
};
const cssVar = (el: HTMLElement, name: string) => el.style.getPropertyValue(name);

describe('TenantThemeProvider', () => {
  it('inyecta el branding como variables CSS en el contenedor y en <html> (portales)', () => {
    render(<Screen branding={ACME} tenantName="Acme Office" />);
    for (const el of [themeRoot(), document.documentElement]) {
      expect(cssVar(el, '--color-primary')).toBe('rgb(200 30 40)');
      expect(cssVar(el, '--color-secondary')).toBe('oklch(0.93 0.02 30)');
      expect(cssVar(el, '--color-accent')).toBe('rgb(20 120 90)');
      expect(cssVar(el, '--font-family')).toBe('Inter, Helvetica');
      expect(cssVar(el, '--logo-url')).toBe('url("https://cdn.example.com/acme/logo.svg")');
    }
    const logo = screen.getByRole('img', { name: 'Acme Office logo' });
    expect(logo).toHaveAttribute('src', ACME.logoUrl);
  });

  it('cambiar el branding_json cambia colores y logo en runtime, sin tocar código', () => {
    const { rerender } = render(<Screen branding={ACME} tenantName="Acme Office" />);
    expect(cssVar(themeRoot(), '--color-primary')).toBe('rgb(200 30 40)');

    rerender(<Screen branding={NORTHBEAM} tenantName="Northbeam" />);
    expect(cssVar(themeRoot(), '--color-primary')).toBe('oklch(0.45 0.12 160)');
    expect(cssVar(document.documentElement, '--color-primary')).toBe('oklch(0.45 0.12 160)');
    // Lo que el nuevo branding no define vuelve al token por defecto.
    expect(cssVar(themeRoot(), '--color-accent')).toBe('');
    expect(cssVar(document.documentElement, '--color-accent')).toBe('');
    expect(screen.getByRole('img', { name: 'Northbeam logo' })).toHaveAttribute(
      'src',
      NORTHBEAM.logoUrl,
    );
  });

  it('sin logo muestra el nombre del tenant; sin branding no fija ninguna variable', () => {
    render(<Screen branding={{}} tenantName="Studio Lumen" />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Studio Lumen')).toBeInTheDocument();
    expect(themeRoot().getAttribute('style') ?? '').not.toContain('--color');
  });

  it('descarta valores inválidos o peligrosos (inyección CSS, javascript:)', () => {
    render(
      <Screen
        branding={{
          primaryColor: 'red; background: url(https://evil.example)',
          accentColor: 'expression(alert(1))',
          fontFamily: 'x; } body { display:none',
          logoUrl: 'javascript:alert(1)',
        }}
        tenantName="Evil"
      />,
    );
    const style = themeRoot().getAttribute('style') ?? '';
    expect(style).not.toMatch(/evil|expression|javascript|display/i);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('elige texto legible (AA) sobre cualquier color primario', () => {
    render(<Screen branding={{ primaryColor: 'rgb(250 235 120)' }} tenantName="Sunny" />);
    expect(cssVar(themeRoot(), '--color-primary-foreground')).toBe(THEME_NEUTRALS.onLight);
    // Como texto sobre el fondo, el amarillo claro se oscurece hasta cumplir AA.
    const text = parseCssColor(cssVar(themeRoot(), '--color-primary-text'));
    const background = parseCssColor(THEME_NEUTRALS.background);
    if (!text || !background) throw new Error('color inválido');
    expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
  });

  it('al desmontar limpia las variables de <html>', () => {
    const { unmount } = render(<Screen branding={ACME} tenantName="Acme Office" />);
    unmount();
    expect(cssVar(document.documentElement, '--color-primary')).toBe('');
  });

  it('también puede traer el branding por fetch', async () => {
    const fetchBranding = () => Promise.resolve(NORTHBEAM);
    render(
      <I18nProvider initialLocale="en">
        <TenantThemeProvider fetchBranding={fetchBranding} tenantName="Northbeam">
          <BrandLogo />
        </TenantThemeProvider>
      </I18nProvider>,
    );
    await waitFor(() => {
      expect(cssVar(themeRoot(), '--color-primary')).toBe('oklch(0.45 0.12 160)');
    });
  });

  it('setBranding del contexto actualiza el tema en vivo (mock del provider)', () => {
    let api: ReturnType<typeof useTenantTheme> | undefined;
    function Probe() {
      api = useTenantTheme();
      return null;
    }
    render(
      <I18nProvider initialLocale="en">
        <TenantThemeProvider branding={{}} tenantName="Mock">
          <Probe />
        </TenantThemeProvider>
      </I18nProvider>,
    );
    act(() => {
      api?.setBranding({ primaryColor: 'rgb(10 20 30)' });
    });
    expect(cssVar(themeRoot(), '--color-primary')).toBe('rgb(10 20 30)');
  });
});
