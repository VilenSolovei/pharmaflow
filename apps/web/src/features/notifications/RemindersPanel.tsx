import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationProductPicker } from './NotificationProductPicker';
import { NotificationApiError, notificationRequest } from './notifications-api';
import type { MedicationReminder, NotificationProduct } from './notifications-api';

const localDate = (value: string | number) => {
  const d = new Date(value);

  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export function RemindersPanel({ uid }: { uid: string }) {
  const cache = useQueryClient(),
    [editor, setEditor] = useState<{ key: string; item?: MedicationReminder }>(),
    [removing, setRemoving] = useState<MedicationReminder>();
  const list = useQuery({
    queryKey: ['medication-reminders', uid],
    queryFn: ({ signal }) =>
      notificationRequest<{ ownerId: string; items: MedicationReminder[] }>(
        '/reminders',
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
    staleTime: 0,
  });
  const remove = useMutation({
    mutationFn: (item: MedicationReminder) =>
      notificationRequest('/reminders/' + item.id, uid, 'DELETE', { revision: item.revision }),
    onSuccess: () => {
      setRemoving(undefined);
      void cache.invalidateQueries({ queryKey: ['medication-reminders', uid] });
    },
    onError: () => {
      void list.refetch();
    },
  });

  return (
    <section className="account-card">
      <div className="account-section-heading">
        <div>
          <h2>Регулярні замовлення</h2>
          <p className="cart-hint">
            Налаштуйте час, коли варто перевірити потребу в повторному замовленні товару.
          </p>
        </div>
        <button
          disabled={!!editor}
          onClick={() => {
            setEditor({ key: crypto.randomUUID() });
            setRemoving(undefined);
          }}
        >
          Додати нагадування
        </button>
      </div>
      {editor && (
        <ReminderEditor
          key={editor.key}
          uid={uid}
          requestId={editor.key}
          initial={editor.item}
          onClose={() => setEditor(undefined)}
          onSaved={() => {
            setEditor(undefined);
            void cache.invalidateQueries({ queryKey: ['medication-reminders', uid] });
          }}
        />
      )}
      {remove.isError && (
        <p className="cart-error" role="alert">
          {remove.error.message}
        </p>
      )}
      {list.isPending ? (
        <p role="status">Завантажуємо нагадування…</p>
      ) : list.isError ? (
        <div role="alert">
          <p>Не вдалося завантажити нагадування.</p>
          <button onClick={() => void list.refetch()}>Повторити</button>
        </div>
      ) : list.data?.items.length ? (
        <div className="reminder-list">
          {list.data.items.map((r) => (
            <article key={r.id}>
              <header>
                <h3>{r.productName}</h3>
                <span>{r.active && r.productActive ? 'Увімкнено' : 'Призупинено'}</span>
              </header>
              <p>Наступне: {new Date(r.nextAt).toLocaleString('uk-UA')}</p>
              <p className="cart-hint">
                Повторювати кожні {r.intervalDays} дн.
                {!r.productActive ? ' Товар більше недоступний.' : ''}
              </p>
              <div className="prescription-actions">
                <button
                  className="secondary"
                  disabled={!!editor || remove.isPending}
                  onClick={() => {
                    setEditor({ key: crypto.randomUUID(), item: r });
                    setRemoving(undefined);
                  }}
                >
                  Редагувати нагадування
                </button>
                <button
                  className="text-danger"
                  disabled={!!editor || remove.isPending}
                  onClick={() => setRemoving(r)}
                >
                  Видалити нагадування
                </button>
              </div>
              {removing?.id === r.id && (
                <div className="action-confirm">
                  <p>Видалити це нагадування?</p>
                  <button disabled={remove.isPending} onClick={() => remove.mutate(r)}>
                    Так, видалити
                  </button>
                  <button
                    className="secondary"
                    disabled={remove.isPending}
                    onClick={() => setRemoving(undefined)}
                  >
                    Залишити нагадування
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="account-empty">Нагадувань поки немає.</p>
      )}
    </section>
  );
}

function ReminderEditor({
  uid,
  requestId,
  initial,
  onClose,
  onSaved,
}: {
  uid: string;
  requestId: string;
  initial?: MedicationReminder;
  onClose: () => void;
  onSaved: () => void;
}) {
  const cache = useQueryClient(),
    [product, setProduct] = useState<NotificationProduct | undefined>(
      initial ? { id: initial.productId, name: initial.productName } : undefined,
    ),
    [nextAt, setNextAt] = useState(() => localDate(initial?.nextAt ?? Date.now() + 86400000)),
    [interval, setInterval] = useState(String(initial?.intervalDays ?? 30)),
    [active, setActive] = useState(initial?.active ?? true);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [uncertain, setUncertain] = useState(false);
  const locked = useRef(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (locked.current) return;

    setError('');

    if (!product) {
      setError('Оберіть товар.');
      return;
    }

    locked.current = true;
    setBusy(true);

    try {
      await notificationRequest(
        '/reminders' + (initial ? '/' + initial.id : ''),
        uid,
        initial ? 'PATCH' : 'POST',
        {
          productId: product.id,
          nextAt: new Date(nextAt).toISOString(),
          intervalDays: Number(interval),
          active,
          ...(initial ? { revision: initial.revision } : { requestId }),
        },
      );
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося зберегти нагадування.');

      if (e instanceof NotificationApiError) {
        setUncertain(false);

        if (e.status === 401) void cache.invalidateQueries({ queryKey: ['account'] });

        if (e.status === 409)
          void cache.invalidateQueries({ queryKey: ['medication-reminders', uid] });
      } else if (!initial) setUncertain(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="notification-form" onSubmit={(e) => void submit(e)}>
      <h3>{initial ? 'Редагувати нагадування' : 'Нове нагадування'}</h3>
      <fieldset disabled={busy || uncertain}>
        <NotificationProductPicker
          value={product}
          onChange={setProduct}
          disabled={busy || uncertain}
        />
        <div className="reminder-fields">
          <label>
            Перший або наступний час нагадування
            <input
              type="datetime-local"
              required
              value={nextAt}
              onChange={(e) => setNextAt(e.target.value)}
            />
          </label>
          <label>
            Інтервал повторення, днів
            <input
              type="number"
              required
              min="1"
              max="365"
              step="1"
              value={interval}
              onChange={(e) => setInterval(e.target.value)}
            />
          </label>
        </div>
        <label className="inline-check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Нагадування увімкнене
        </label>
      </fieldset>
      {error && (
        <p className="cart-error" role="alert">
          {error}
        </p>
      )}
      {uncertain && (
        <p className="cart-hint">
          Відповідь не отримано. Повторне збереження перевірить те саме нагадування.
        </p>
      )}
      <div className="prescription-actions">
        <button disabled={busy} type="submit">
          {busy ? 'Зберігаємо…' : uncertain ? 'Повторити збереження' : 'Зберегти нагадування'}
        </button>
        <button disabled={busy} className="secondary" type="button" onClick={onClose}>
          Закрити форму
        </button>
      </div>
    </form>
  );
}
