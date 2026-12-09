'use client';

import * as ToastPrimitive from '@radix-ui/react-toast';
import { cva } from 'class-variance-authority';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

import { cn } from '../lib/cn';

export type ToastVariant = 'default' | 'success' | 'warning' | 'error';

export interface ToastOptions {
  title: ReactNode;
  description?: ReactNode;
  variant?: ToastVariant;
  /** ms; por defecto 5000. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
  open: boolean;
}

interface ToastApi {
  toast: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const toastVariants = cva(
  'grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 rounded-md border p-4 text-sm shadow-md',
  {
    variants: {
      variant: {
        default: 'bg-background text-foreground',
        success: 'bg-success text-success-foreground',
        warning: 'bg-warning text-warning-foreground',
        error: 'bg-danger text-danger-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

/**
 * Notificaciones (Radix Toast): se anuncian a lectores de pantalla, F8 lleva el foco a la región,
 * Escape cierra la enfocada. `useToast().toast({ title })` desde cualquier componente.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, open: false } : item)),
    );
  }, []);

  const toast = useCallback((options: ToastOptions) => {
    const id = Date.now() + Math.random();
    setItems((current) => [...current.slice(-4), { ...options, id, open: true }]);
    return id;
  }, []);

  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      <ToastPrimitive.Provider label={t('toast.region')}>
        {children}
        {items.map((item) => (
          <ToastPrimitive.Root
            key={item.id}
            open={item.open}
            duration={item.duration ?? 5000}
            onOpenChange={(open) => {
              if (!open) dismiss(item.id);
            }}
            className={toastVariants({ variant: item.variant })}
          >
            <ToastPrimitive.Title className="font-semibold">{item.title}</ToastPrimitive.Title>
            <ToastPrimitive.Close
              aria-label={t('common.close')}
              className="row-span-2 rounded-sm p-1 opacity-70 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X aria-hidden="true" className="size-4" />
            </ToastPrimitive.Close>
            {item.description ? (
              <ToastPrimitive.Description className="opacity-90">
                {item.description}
              </ToastPrimitive.Description>
            ) : null}
          </ToastPrimitive.Root>
        ))}
        <ToastPrimitive.Viewport
          className={cn(
            'fixed inset-x-0 bottom-0 z-[100] flex flex-col gap-2 p-4 outline-none',
            'sm:inset-x-auto sm:right-0 sm:w-96',
          )}
        />
      </ToastPrimitive.Provider>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast debe usarse dentro de <ToastProvider>');
  return api;
}
