import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { LocaleSwitcher, PoweredByFooter } from '../components/brand';
import { StatusBadge } from '../components/status-badge';
import { LOCALE_COOKIE } from './config';
import { I18nProvider } from './index';

function App() {
  return (
    <I18nProvider initialLocale="en">
      <LocaleSwitcher />
      <input aria-label="draft" defaultValue="" />
      <StatusBadge status="in_stock" />
      <StatusBadge status="made_to_order" />
      <StatusBadge status="quick_ship" />
      <PoweredByFooter />
    </I18nProvider>
  );
}

describe('i18n en / fr / es sin recargar', () => {
  it('cambia el idioma en vivo, conserva el estado y actualiza <html lang> y la cookie', async () => {
    const user = userEvent.setup();
    const href = window.location.href;
    render(<App />);

    // Estado local que se perdería con una recarga o un remontaje.
    const draft = screen.getByRole('textbox', { name: 'draft' });
    await user.type(draft, 'Sede 4');

    expect(screen.getByText('In Stock')).toBeInTheDocument();
    expect(screen.getByText('Made to Order')).toBeInTheDocument();
    expect(screen.getByText('Quick-ship')).toBeInTheDocument();

    const language = screen.getByRole('combobox', { name: 'Language' });
    await user.selectOptions(language, 'fr');
    expect(screen.getByText('En stock')).toBeInTheDocument();
    expect(screen.getByText('Sur commande')).toBeInTheDocument();
    expect(screen.getByText('Expédition rapide')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('fr');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Langue' }), 'es');
    expect(screen.getByText('Bajo pedido')).toBeInTheDocument();
    expect(screen.getByText('Envío rápido')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('es');
    expect(document.cookie).toContain(`${LOCALE_COOKIE}=es`);

    // Sin recarga ni navegación: misma URL y el texto escrito sigue ahí.
    expect(window.location.href).toBe(href);
    expect(screen.getByRole('textbox', { name: 'draft' })).toHaveValue('Sede 4');
    // El pie de la plataforma está en todos los idiomas.
    expect(screen.getByText('Powered by Gocattalog')).toBeInTheDocument();
  });
});
