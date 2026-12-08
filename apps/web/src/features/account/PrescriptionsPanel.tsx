import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CustomerApiError, customerRequest, dateLabel, today } from './customer-api';
import type { Prescription, PrescriptionFields } from './customer-api';

interface Editor {
  key: string;
  item?: Prescription;
}

export function PrescriptionsPanel({ uid }: { uid: string }) {
  const cache = useQueryClient();
  const [page, setPage] = useState(1),
    [editor, setEditor] = useState<Editor>(),
    [deleting, setDeleting] = useState<Prescription>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const locked = useRef(false);
  const list = useQuery({
    queryKey: ['prescriptions', uid, page],
    queryFn: ({ signal }) =>
      customerRequest<{
        ownerId: string;
        items: Prescription[];
        total: number;
        page: number;
        limit: number;
      }>('/prescriptions?page=' + page, uid, 'GET', undefined, signal),
    retry: false,
    staleTime: 0,
  });

  async function refresh() {
    await cache.invalidateQueries({ queryKey: ['prescriptions', uid] });
  }

  async function remove() {
    if (!deleting || locked.current) return;

    locked.current = true;
    setBusy(true);
    setError('');
    setNotice('');

    try {
      await customerRequest<void>('/prescriptions/' + deleting.id, uid, 'DELETE', {
        revision: deleting.revision,
      });
      setDeleting(undefined);
      setNotice('Запис рецепта видалено.');

      if (page > 1 && list.data?.items.length === 1) setPage((p) => p - 1);

      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося видалити запис.');

      if (e instanceof CustomerApiError) {
        if (e.status === 401) void cache.invalidateQueries({ queryKey: ['account'] });

        if (e.status === 404 || e.status === 409) {
          setDeleting(undefined);
          await refresh();
        }
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="account-card prescriptions-panel" aria-labelledby="prescriptions-title">
      <div className="account-section-heading">
        <div>
          <h2 id="prescriptions-title">Збережені рецепти</h2>
          <p className="cart-hint">Номер, дата видачі та назва препарату — в одному місці.</p>
        </div>
        <button
          disabled={busy || !!editor}
          onClick={() => {
            setEditor({ key: crypto.randomUUID() });
            setError('');
            setNotice('');
            setDeleting(undefined);
          }}
        >
          Додати рецепт
        </button>
      </div>
      {editor && (
        <PrescriptionEditor
          key={editor.key}
          uid={uid}
          requestId={editor.key}
          initial={editor.item}
          onClose={() => setEditor(undefined)}
          onSaved={async () => {
            setEditor(undefined);
            setNotice(editor.item ? 'Зміни рецепта збережено.' : 'Рецепт збережено.');
            setPage(1);
            await refresh();
          }}
        />
      )}
      {error && (
        <p role="alert" className="cart-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="cart-success">
          {notice}
        </p>
      )}
      {list.isPending ? (
        <p role="status">Завантажуємо рецепти…</p>
      ) : list.isError ? (
        <div className="empty-state" role="alert">
          <p>Не вдалося завантажити рецепти.</p>
          <button onClick={() => void list.refetch()}>Повторити</button>
        </div>
      ) : !list.data?.items.length ? (
        <p className="account-empty">Ви ще не зберегли жодного рецепта.</p>
      ) : (
        <>
          <div className="prescription-list">
            {list.data.items.map((item) => (
              <article className="prescription-card" key={item.id}>
                <header>
                  <h3>{item.medication}</h3>
                  <span>{dateLabel(item.issuedOn)}</span>
                </header>
                <p className="prescription-number">Рецепт № {item.number}</p>
                {item.notes && <p className="prescription-notes">{item.notes}</p>}
                <div className="prescription-actions">
                  <button
                    className="secondary"
                    disabled={busy || !!editor}
                    onClick={() => {
                      setEditor({ key: crypto.randomUUID(), item });
                      setDeleting(undefined);
                      setNotice('');
                      setError('');
                    }}
                  >
                    Редагувати
                  </button>
                  <button
                    className="text-danger"
                    disabled={busy || !!editor}
                    onClick={() => {
                      setDeleting(item);
                      setError('');
                      setNotice('');
                    }}
                  >
                    Видалити запис
                  </button>
                </div>
                {deleting?.id === item.id && (
                  <div className="action-confirm">
                    <p>Видалити запис рецепта № {item.number}?</p>
                    <button disabled={busy} onClick={() => void remove()}>
                      Так, видалити
                    </button>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => setDeleting(undefined)}
                    >
                      Залишити запис
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
          {list.data.total > list.data.limit && (
            <nav className="pagination" aria-label="Сторінки рецептів">
              <button
                disabled={page <= 1 || busy || !!editor}
                onClick={() => setPage((p) => p - 1)}
              >
                Назад
              </button>
              <span>Сторінка {page}</span>
              <button
                disabled={page * list.data.limit >= list.data.total || busy || !!editor}
                onClick={() => setPage((p) => p + 1)}
              >
                Далі
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

function PrescriptionEditor({
  uid,
  requestId,
  initial,
  onClose,
  onSaved,
}: {
  uid: string;
  requestId: string;
  initial?: Prescription;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const cache = useQueryClient();
  const [form, setForm] = useState<PrescriptionFields>(
    initial
      ? {
          number: initial.number,
          issuedOn: initial.issuedOn,
          medication: initial.medication,
          notes: initial.notes,
        }
      : { number: '', issuedOn: today(), medication: '', notes: '' },
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [uncertain, setUncertain] = useState(false);
  const locked = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (locked.current) return;

    locked.current = true;
    setBusy(true);
    setError('');

    try {
      await customerRequest<Prescription>(
        '/prescriptions' + (initial ? '/' + initial.id : ''),
        uid,
        initial ? 'PATCH' : 'POST',
        { ...form, ...(initial ? { revision: initial.revision } : { requestId }) },
      );
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося зберегти рецепт.');

      if (e instanceof CustomerApiError) {
        setUncertain(false);

        if (e.status === 401) void cache.invalidateQueries({ queryKey: ['account'] });

        if (e.status === 404 || e.status === 409)
          void cache.invalidateQueries({ queryKey: ['prescriptions', uid] });
      } else if (!initial) setUncertain(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="prescription-editor" onSubmit={(e) => void submit(e)}>
      <h3>{initial ? 'Редагувати рецепт' : 'Новий рецепт'}</h3>
      <fieldset disabled={busy || uncertain}>
        <label>
          Номер рецепта
          <input
            required
            maxLength={80}
            value={form.number}
            onChange={(e) => setForm({ ...form, number: e.target.value })}
          />
        </label>
        <label>
          Дата видачі
          <input
            type="date"
            required
            min="0001-01-01"
            max={today()}
            value={form.issuedOn}
            onChange={(e) => setForm({ ...form, issuedOn: e.target.value })}
          />
        </label>
        <label>
          Назва препарату
          <input
            required
            maxLength={160}
            value={form.medication}
            onChange={(e) => setForm({ ...form, medication: e.target.value })}
          />
        </label>
        <label>
          Примітка
          <textarea
            rows={3}
            maxLength={1000}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>
      </fieldset>
      {error && (
        <p className="cart-error" role="alert">
          {error}
        </p>
      )}
      {uncertain && (
        <p className="cart-hint">
          Відповідь не отримано. Повторне збереження перевірить цей самий запис.
        </p>
      )}
      <div className="prescription-actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Зберігаємо…' : uncertain ? 'Повторити збереження' : 'Зберегти рецепт'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>
          Закрити
        </button>
      </div>
    </form>
  );
}
