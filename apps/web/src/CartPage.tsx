import { useCart } from './cart-store';

const money = (value: number) =>
  new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH' }).format(value / 100);

export function CartPage({
  onCatalog,
  onAccount,
  onCheckout,
}: {
  onCatalog: () => void;
  onAccount: () => void;
  onCheckout: () => void;
}) {
  const cart = useCart();

  return (
    <section className="cart-page" aria-labelledby="cart-title">
      <span className="eyebrow">Ваш вибір</span>
      <h1 id="cart-title">Кошик</h1>
      {!cart.authenticated && (
        <p className="cart-hint">
          Кошик зберігається в цьому браузері.{' '}
          <button className="link-button" onClick={onAccount}>
            Увійдіть
          </button>
          , щоб зберігати товари в обліковому записі.
        </p>
      )}
      {cart.error && (
        <p role="alert" className="cart-error">
          {cart.error}
        </p>
      )}
      {cart.notice && (
        <p role="status" className="cart-success">
          {cart.notice}
        </p>
      )}
      {cart.pending ? (
        <p role="status">Завантажуємо кошик…</p>
      ) : cart.failed ? (
        <div className="empty-state" role="alert">
          <p>Не вдалося завантажити кошик. Збережені товари залишаються на місці.</p>
          <button onClick={cart.refresh}>Повторити</button>
        </div>
      ) : cart.data?.items.length ? (
        <div className="cart-layout">
          <div className="cart-items">
            {cart.data.items.map((i) => (
              <article className="cart-item" key={i.productId}>
                <div className="cart-item-info">
                  <h2>{i.name}</h2>
                  <p>{money(i.priceMinor)} за одиницю</p>
                  <p className="stock" data-available={i.active && i.available >= i.quantity}>
                    {!i.active
                      ? 'Товар більше недоступний'
                      : i.available === 0
                        ? 'Немає в наявності'
                        : i.available < i.quantity
                          ? `Зараз доступно лише ${i.available} шт.`
                          : `Доступно в мережі: ${i.available} шт.`}
                  </p>
                </div>
                <div className="quantity-control" role="group" aria-label={'Кількість: ' + i.name}>
                  <button
                    aria-label={'Зменшити кількість: ' + i.name}
                    disabled={cart.busy || i.quantity <= 1}
                    onClick={() => void cart.quantity(i.productId, i.quantity - 1).catch(() => {})}
                  >
                    −
                  </button>
                  <span aria-label={'Обрана кількість: ' + i.name}>{i.quantity}</span>
                  <button
                    aria-label={'Збільшити кількість: ' + i.name}
                    disabled={cart.busy || i.quantity >= 99 || !i.active}
                    onClick={() => void cart.quantity(i.productId, i.quantity + 1).catch(() => {})}
                  >
                    +
                  </button>
                </div>
                <strong>{money(i.lineTotalMinor)}</strong>
                <button
                  className="remove-item"
                  aria-label={'Видалити: ' + i.name}
                  disabled={cart.busy}
                  onClick={() => void cart.remove(i.productId).catch(() => {})}
                >
                  Видалити
                </button>
              </article>
            ))}
          </div>
          <aside className="cart-summary">
            <h2>Ваш кошик</h2>
            <p>
              Кількість товарів <strong>{cart.data.count}</strong>
            </p>
            <p>
              Сума товарів <strong>{money(cart.data.totalMinor)}</strong>
            </p>
            <p className="cart-hint">
              Товари ще не зарезервовані. Наявність і підсумкова сума уточнюються при оформленні.
            </p>
            <button
              disabled={
                cart.busy ||
                cart.pending ||
                cart.failed ||
                cart.data.items.some((i) => !i.active || i.available < i.quantity)
              }
              onClick={cart.authenticated ? onCheckout : onAccount}
            >
              {cart.authenticated ? 'Оформити замовлення' : 'Увійти для оформлення'}
            </button>
            <button className="secondary" onClick={onCatalog}>
              Продовжити покупки
            </button>
          </aside>
        </div>
      ) : (
        <div className="empty-state">
          <h2>Ваш кошик порожній</h2>
          <p>Виберіть потрібні товари в каталозі.</p>
          <button onClick={onCatalog}>До каталогу</button>
        </div>
      )}
    </section>
  );
}
