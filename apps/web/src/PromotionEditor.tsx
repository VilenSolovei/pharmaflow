import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminLoyaltyRequest, LoyaltyApiError } from './loyalty-api';
import type { LoyaltyList, LoyaltyProduct, Promotion } from './loyalty-api';

const localDate = (value: string | number) => {
  const date = new Date(value);

  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export function PromotionEditor({
  uid,
  requestId,
  initial,
  onClose,
  onSaved,
}: {
  uid: string;
  requestId: string;
  initial?: Promotion;
  onClose: () => void;
  onSaved: () => void;
}) {
  const cache = useQueryClient(),
    [name, setName] = useState(initial?.name ?? ''),
    [discount, setDiscount] = useState(String((initial?.discountBps ?? 1000) / 100));
  const [startsAt, setStartsAt] = useState(() => localDate(initial?.startsAt ?? Date.now())),
    [endsAt, setEndsAt] = useState(() => localDate(initial?.endsAt ?? Date.now() + 7 * 86400000)),
    [active, setActive] = useState(initial?.active ?? true);
  const [selected, setSelected] = useState<{ id: string; name: string }[]>(initial?.products ?? []),
    [q, setQ] = useState(''),
    [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState('');
  const locked = useRef(false);
  const products = useQuery({
    queryKey: ['promotion-picker', uid, q, page],
    queryFn: ({ signal }) =>
      adminLoyaltyRequest<LoyaltyList<LoyaltyProduct>>(
        '/products?q=' + encodeURIComponent(q) + '&page=' + page,
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
  });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (locked.current) return;

    setError('');

    if (!selected.length) {
      setError('Оберіть хоча б один товар.');
      return;
    }

    locked.current = true;
    setBusy(true);

    try {
      await adminLoyaltyRequest(
        '/promotions' + (initial ? '/' + initial.id : ''),
        uid,
        initial ? 'PATCH' : 'POST',
        {
          name,
          discountBps: Math.round(Number(discount) * 100),
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          active,
          productIds: selected.map((p) => p.id),
          ...(initial ? { revision: initial.revision } : { requestId }),
        },
      );
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не вдалося зберегти акцію.');

      if (error instanceof LoyaltyApiError) {
        setUncertain(false);

        if (error.status === 401 || error.status === 403)
          void cache.invalidateQueries({ queryKey: ['account'] });

        if (error.status === 409) void cache.invalidateQueries({ queryKey: ['promotions', uid] });
      } else if (!initial) setUncertain(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function toggle(item: { id: string; name: string }) {
    if (selected.some((p) => p.id === item.id))
      setSelected(selected.filter((p) => p.id !== item.id));
    else if (selected.length >= 100) setError('В акції може бути до 100 товарів.');
    else setSelected([...selected, { id: item.id, name: item.name }]);
  }

  const frozen = busy || uncertain;

  return (
    <form className="promotion-editor" onSubmit={(e) => void submit(e)}>
      <h3>{initial ? 'Редагувати акцію' : 'Нова акція'}</h3>
      <fieldset disabled={frozen}>
        <div className="promotion-fields">
          <label>
            Назва акції
            <input
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Знижка, %
            <input
              required
              type="number"
              min="0.01"
              max="100"
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </label>
          <label>
            Початок акції
            <input
              required
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </label>
          <label>
            Завершення акції
            <input
              required
              type="datetime-local"
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </label>
        </div>
        <label className="inline-check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Акція увімкнена
        </label>
        <h4>Товари акції ({selected.length})</h4>
        {selected.length > 0 && (
          <ul className="selected-products">
            {selected.map((p) => (
              <li key={p.id}>
                {p.name}
                <button
                  type="button"
                  className="secondary"
                  aria-label={'Прибрати з акції: ' + p.name}
                  onClick={() => toggle(p)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="loyalty-search">
          <label>
            Пошук товару для акції
            <input maxLength={160} value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <button
            type="button"
            onClick={() => {
              setQ(search.trim());
              setPage(1);
            }}
          >
            Знайти товар
          </button>
        </div>
        {products.isPending ? (
          <p role="status">Завантажуємо товари…</p>
        ) : products.isError ? (
          <div role="alert">
            <p>Не вдалося завантажити товари.</p>
            <button type="button" onClick={() => void products.refetch()}>
              Повторити
            </button>
          </div>
        ) : (
          products.data && (
            <>
              <div className="promotion-picker">
                {products.data.items.map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={selected.some((s) => s.id === p.id)}
                      onChange={() => toggle(p)}
                    />
                    {p.name}
                  </label>
                ))}
              </div>
              {products.data.total > products.data.limit && (
                <div className="pagination">
                  <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Попередні товари
                  </button>
                  <span>{page}</span>
                  <button
                    type="button"
                    disabled={page * products.data.limit >= products.data.total}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Наступні товари
                  </button>
                </div>
              )}
            </>
          )
        )}
      </fieldset>
      {error && (
        <p role="alert" className="cart-error">
          {error}
        </p>
      )}
      {uncertain && (
        <p className="cart-hint">
          Відповідь не отримано. Повторне збереження перевірить цю саму акцію.
        </p>
      )}
      <div className="prescription-actions">
        <button disabled={busy} type="submit">
          {busy ? 'Зберігаємо…' : uncertain ? 'Повторити збереження' : 'Зберегти акцію'}
        </button>
        <button disabled={busy} type="button" className="secondary" onClick={onClose}>
          Закрити форму акції
        </button>
      </div>
    </form>
  );
}
