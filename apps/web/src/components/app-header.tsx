'use client';

import { BrandLogo, Button, LocaleSwitcher } from '@gocattalog/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { CART_CHANGED_EVENT } from '@/lib/cart';
import { useSession } from '@/lib/session';
import { api } from '@/lib/trpc';

const navLink = 'text-sm font-medium text-muted-foreground hover:text-foreground';

/** Cabecera de las pantallas con sesión: logo del tenant (su marca), idioma y salir. */
export function AppHeader() {
  const t = useTranslations('auth');
  const router = useRouter();
  const links = useTranslations('links');
  const finder = useTranslations('finder');
  const boards = useTranslations('boards');
  const cart = useTranslations('cart');
  const specialist = useTranslations('specialist.inbox');
  const logistics = useTranslations('logistics');
  const { signOut, me } = useSession();
  const role = me?.user.role;
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!role) return;
    api.notifications.list
      .query({ limit: 1 })
      .then((r) => {
        setUnread(r.unread);
      })
      .catch(() => undefined);
  }, [role]);
  // Unidades en el carrito (diseñadores); se refresca cuando el carrito cambia.
  const [cartUnits, setCartUnits] = useState(0);
  useEffect(() => {
    if (role !== 'designer') return;
    const refresh = () => {
      api.cart.count
        .query()
        .then((r) => {
          setCartUnits(r.units);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener(CART_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener(CART_CHANGED_EVENT, refresh);
    };
  }, [role]);
  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <BrandLogo />
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {role === 'designer' ? (
            <>
              <Link href="/finder" className={navLink}>
                {finder('nav')}
              </Link>
              <Link href="/boards" className={navLink}>
                {boards('nav')}
              </Link>
              <Link href="/links" className={navLink}>
                {links('nav.myLinks')}
              </Link>
              <Link href="/cart" className={navLink} data-testid="cart-link">
                {cart('nav', { count: cartUnits })}
              </Link>
            </>
          ) : null}
          {role === 'manufacturer' || role === 'dealer' ? (
            <>
              <Link href="/designers" className={navLink}>
                {links('nav.designers')}
              </Link>
              <Link
                href="/specialist-inquiries"
                className={navLink}
                data-testid="specialist-inbox-link"
              >
                {specialist('nav')}
              </Link>
            </>
          ) : null}
          {role === 'manufacturer' ? (
            <Link href="/logistics" className={navLink} data-testid="logistics-link">
              {logistics('nav')}
            </Link>
          ) : null}
          {role ? (
            <Link href="/notifications" className={navLink} data-testid="notifications-link">
              {links('nav.notifications', { count: unread })}
            </Link>
          ) : null}
          <LocaleSwitcher />
          {me ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void signOut().then(() => {
                  router.push('/login');
                });
              }}
            >
              {t('signOut')}
            </Button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
