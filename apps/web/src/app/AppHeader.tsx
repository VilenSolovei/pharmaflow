export type View =
  | 'catalog'
  | 'account'
  | 'cart'
  | 'checkout'
  | 'orders'
  | 'admin'
  | 'loyalty-admin'
  | 'notifications'
  | 'catalog-admin';

interface NavigationItem {
  view: Exclude<View, 'checkout'>;
  label: string;
  adminOnly?: boolean;
}

interface AppHeaderProps {
  view: View;
  isAdmin: boolean;
  cartCount: number;
  unreadCount: number;
  onNavigate: (view: View) => void;
}

export function AppHeader({ view, isAdmin, cartCount, unreadCount, onNavigate }: AppHeaderProps) {
  const items: NavigationItem[] = [
    { view: 'catalog', label: 'Каталог' },
    { view: 'account', label: 'Особистий кабінет' },
    { view: 'cart', label: `Кошик (${cartCount})` },
    { view: 'orders', label: 'Мої замовлення' },
    { view: 'admin', label: 'Обробка замовлень', adminOnly: true },
    { view: 'loyalty-admin', label: 'Лояльність та акції', adminOnly: true },
    { view: 'catalog-admin', label: 'Каталог та залишки', adminOnly: true },
    { view: 'notifications', label: `Сповіщення (${unreadCount})` },
  ];

  return (
    <header className="header">
      <a
        className="brand"
        href="#catalog"
        onClick={() => onNavigate('catalog')}
        aria-label="PharmaFlow — головна"
      >
        <span className="brand-mark" aria-hidden="true">
          +
        </span>
        PharmaFlow
      </a>
      <nav aria-label="Основна навігація">
        {items
          .filter((item) => !item.adminOnly || isAdmin)
          .map((item) => (
            <button
              key={item.view}
              className={view === item.view ? 'active' : ''}
              aria-current={view === item.view ? 'page' : undefined}
              onClick={() => onNavigate(item.view)}
            >
              {item.label}
            </button>
          ))}
      </nav>
    </header>
  );
}
