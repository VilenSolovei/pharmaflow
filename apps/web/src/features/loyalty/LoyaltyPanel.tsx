import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { bonus, loyaltyRequest, tierLabel } from './loyalty-api';
import type { LoyaltyCard } from './loyalty-api';

export function LoyaltyPanel({ uid }: { uid: string }) {
  const [page, setPage] = useState(1);
  const card = useQuery({
    queryKey: ['loyalty', uid, page],
    queryFn: ({ signal }) =>
      loyaltyRequest<LoyaltyCard>('?page=' + page, uid, 'GET', undefined, signal),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  return (
    <section className="account-card loyalty-panel" aria-labelledby="loyalty-title">
      <h2 id="loyalty-title">Бонусна картка</h2>
      {card.isPending ? (
        <p role="status">Завантажуємо бонуси…</p>
      ) : card.isError ? (
        <div role="alert">
          <p>Не вдалося завантажити картку.</p>
          <button onClick={() => void card.refetch()}>Повторити</button>
        </div>
      ) : (
        card.data && (
          <>
            <div className="loyalty-card">
              <div>
                <span className="loyalty-number">{card.data.number}</span>
                <span className="loyalty-tier">{tierLabel[card.data.tier]} категорія</span>
              </div>
              <div className="bonus-balance">
                <strong>{bonus(card.data.balanceMinor)}</strong>
                <span>бонусів</span>
              </div>
            </div>
            <p className="cart-hint">
              {card.data.tier === 'PREMIUM'
                ? 'Знижка 5% на товари та 3% бонусами.'
                : card.data.tier === 'SOCIAL'
                  ? 'Знижка 10% на соціальні товари та 2% бонусами.'
                  : 'Після покупки повертається 2% бонусами.'}{' '}
              Знижки не підсумовуються — застосовується найбільша.
            </p>
            <p className="cart-hint">
              Бонуси нараховуються після завершення замовлення, без урахування доставки. Наразі їх
              можна накопичувати.
            </p>
            <h3>Історія нарахувань</h3>
            {card.data.items.length ? (
              <ul className="bonus-history">
                {card.data.items.map((item) => (
                  <li key={item.id}>
                    <span>
                      Замовлення № {item.orderId.slice(0, 8)}
                      <small>{new Date(item.createdAt).toLocaleString('uk-UA')}</small>
                    </span>
                    <strong>+{bonus(item.amountMinor)}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cart-hint">
                Після першого виконаного замовлення тут з’явиться нарахування.
              </p>
            )}
            {card.data.total > card.data.limit && (
              <nav className="pagination" aria-label="Сторінки бонусів">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Назад
                </button>
                <span>{page}</span>
                <button
                  disabled={page * card.data.limit >= card.data.total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Далі
                </button>
              </nav>
            )}
          </>
        )
      )}
    </section>
  );
}
