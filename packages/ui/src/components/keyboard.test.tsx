import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderUi } from '../test/render';
import { Button } from './button';
import { Chip } from './chip';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './dialog';
import { Field, Input } from './input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { EmptyState, ErrorState } from './states';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';
import { useToast } from './toast';

describe('navegación por teclado y etiquetas', () => {
  it('Button: Tab lo enfoca; Enter y Espacio lo activan', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderUi(<Button onClick={onClick}>Go</Button>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Go' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('Field + Input: el input tiene label y la ayuda está enlazada', async () => {
    const user = userEvent.setup();
    renderUi(
      <Field label="Project name" hint="Visible to your team" error="Required">
        {(ids) => <Input {...ids} />}
      </Field>,
    );
    const input = screen.getByLabelText('Project name');
    expect(input).toHaveAccessibleDescription('Visible to your team Required');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    await user.tab();
    expect(input).toHaveFocus();
  });

  it('Select: se abre y elige con el teclado', async () => {
    const user = userEvent.setup();
    function Demo() {
      const [value, setValue] = useState('');
      return (
        <Field label="Category">
          {({ id }) => (
            <Select value={value} onValueChange={setValue}>
              <SelectTrigger id={id}>
                <SelectValue placeholder="Pick one" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="storage">Storage</SelectItem>
                <SelectItem value="lounge">Lounge</SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>
      );
    }
    renderUi(<Demo />);
    const trigger = screen.getByRole('combobox', { name: 'Category' });
    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');
    const listbox = await screen.findByRole('listbox');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox')).toBeNull();
    });
    expect(listbox).not.toBeInTheDocument();
    expect(trigger).toHaveTextContent(/Lounge|Storage/);
  });

  it('Dialog: Enter lo abre, el foco entra, Escape lo cierra y el foco vuelve', async () => {
    const user = userEvent.setup();
    renderUi(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Open</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Add to spec</DialogTitle>
          <DialogDescription>Details</DialogDescription>
          <Button>Inside</Button>
        </DialogContent>
      </Dialog>,
    );
    await user.tab();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Add to spec' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    // El botón de cerrar está traducido y es alcanzable.
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('Tabs: las flechas mueven entre pestañas', async () => {
    const user = userEvent.setup();
    renderUi(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Overview</TabsTrigger>
          <TabsTrigger value="b">Specs</TabsTrigger>
        </TabsList>
        <TabsContent value="a">A body</TabsContent>
        <TabsContent value="b">B body</TabsContent>
      </Tabs>,
    );
    await user.tab();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    const specs = screen.getByRole('tab', { name: 'Specs' });
    expect(specs).toHaveFocus();
    expect(specs).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('B body');
  });

  it('Chip: Espacio conmuta (aria-pressed) y el botón de quitar tiene nombre', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    function Demo() {
      const [selected, setSelected] = useState(false);
      return (
        <Chip
          label="Mesh back"
          detected
          selected={selected}
          onSelectedChange={setSelected}
          onRemove={onRemove}
        />
      );
    }
    renderUi(<Demo />);
    await user.tab();
    // El nombre accesible anuncia que es un atributo detectado.
    const chip = screen.getByRole('button', { name: 'Mesh back, Detected attribute' });
    expect(chip).toHaveFocus();
    await user.keyboard(' ');
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Remove Mesh back' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('Toast: se anuncia y se cierra con su botón', async () => {
    const user = userEvent.setup();
    function Demo() {
      const { toast } = useToast();
      return <Button onClick={() => toast({ title: 'Added', variant: 'success' })}>Notify</Button>;
    }
    renderUi(<Demo />);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Added')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByText('Added')).toBeNull();
    });
  });

  it('EmptyState / ErrorState: textos por defecto traducidos y reintento por teclado', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderUi(
      <>
        <EmptyState />
        <ErrorState onRetry={onRetry} />
      </>,
      { locale: 'es' },
    );
    expect(screen.getByText('Todavía no hay nada aquí')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Algo salió mal');
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
