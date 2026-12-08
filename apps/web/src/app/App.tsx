import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AccountPage } from '../features/account/AccountPage';
import { accountRequest } from '../features/account/account-api';
import { CartPage } from '../features/cart/CartPage';
import { CartProvider } from '../features/cart/CartProvider';
import { useCart } from '../features/cart/cart-store';
import { AdminCatalogPage } from '../features/catalog/AdminCatalogPage';
import { Catalog } from '../features/catalog/Catalog';
import { AdminLoyaltyPage } from '../features/loyalty/AdminLoyaltyPage';
import { NotificationsPage } from '../features/notifications/NotificationsPage';
import { notificationRequest } from '../features/notifications/notifications-api';
import type { NotificationProduct } from '../features/notifications/notifications-api';
import { AdminOrdersPage } from '../features/orders/AdminOrdersPage';
import { CheckoutPage } from '../features/orders/CheckoutPage';
import { OrdersPage } from '../features/orders/OrdersPage';
import { AppHeader } from './AppHeader';
import type { View } from './AppHeader';

function Application() {
  const cart = useCart();
  const account = useQuery({
    queryKey: ['account'],
    queryFn: () => accountRequest('me'),
    retry: false,
  });
  const uid = account.data?.id ?? '';
  const notificationCount = useQuery({
    queryKey: ['notification-count', uid],
    enabled: !!uid,
    queryFn: ({ signal }) =>
      notificationRequest<{ ownerId: string; unreadCount: number }>(
        '/summary',
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
    refetchInterval: 10000,
  });
  const [notificationProduct, setNotificationProduct] = useState<NotificationProduct>();
  const [view, setView] = useState<View>('catalog');

  function openNotifications(product?: NotificationProduct) {
    setNotificationProduct(product);
    setView('notifications');
  }

  function navigate(nextView: View) {
    if (nextView === 'notifications') {
      openNotifications();
    } else {
      setView(nextView);
    }
  }

  function renderPage() {
    const ownerKey = account.data?.id ?? 'guest';

    switch (view) {
      case 'catalog':
        return <Catalog onNotify={openNotifications} />;
      case 'cart':
        return (
          <CartPage
            onCatalog={() => setView('catalog')}
            onAccount={() => setView('account')}
            onCheckout={() => setView('checkout')}
          />
        );
      case 'checkout':
        return (
          <CheckoutPage
            key={cart.data?.ownerId ?? 'guest'}
            onCart={() => setView('cart')}
            onAccount={() => setView('account')}
            onOrders={() => setView('orders')}
          />
        );
      case 'orders':
        return (
          <OrdersPage
            key={ownerKey}
            onAccount={() => setView('account')}
            onCatalog={() => setView('catalog')}
            onCart={() => setView('cart')}
          />
        );
      case 'admin':
        return <AdminOrdersPage key={ownerKey} />;
      case 'loyalty-admin':
        return <AdminLoyaltyPage key={ownerKey} />;
      case 'catalog-admin':
        return <AdminCatalogPage key={ownerKey} />;
      case 'notifications':
        return (
          <NotificationsPage
            initialProduct={notificationProduct}
            onAccount={() => setView('account')}
          />
        );
      case 'account':
        return (
          <section className="account-page">
            <span className="eyebrow">Ваш PharmaFlow</span>
            <h1>Особистий кабінет</h1>
            <AccountPage onNotifications={() => openNotifications()} />
          </section>
        );
    }
  }

  return (
    <div className="page">
      <AppHeader
        view={view}
        isAdmin={account.data?.role === 'ADMIN'}
        cartCount={cart.data?.count ?? 0}
        unreadCount={notificationCount.data?.unreadCount ?? 0}
        onNavigate={navigate}
      />
      <main className="application-main">
        {cart.hasGuestDraft && view !== 'cart' && (
          <div className="guest-notice" role="status">
            {cart.pending ? (
              'Зберігаємо товари у вашому кошику…'
            ) : (
              <>
                Не вдалося зберегти товари. Вони залишилися в браузері.{' '}
                <button className="link-button" onClick={cart.refresh}>
                  Повторити
                </button>{' '}
                <button className="link-button" onClick={() => setView('cart')}>
                  Переглянути кошик
                </button>
              </>
            )}
          </div>
        )}
        {renderPage()}
      </main>
      <footer>
        PharmaFlow <span aria-hidden="true">/</span>Платформа аптечної мережі
      </footer>
    </div>
  );
}

export function App() {
  return (
    <CartProvider>
      <Application />
    </CartProvider>
  );
}
