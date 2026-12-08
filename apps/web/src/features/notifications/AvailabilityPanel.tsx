import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationProductPicker } from './NotificationProductPicker';
import { notificationPublic, notificationRequest } from './notifications-api';
import type { AvailabilitySubscription, NotificationProduct } from './notifications-api';

interface Pharmacy {
  id: string;
  name: string;
  address: string;
  distanceKm?: number;
}

export function AvailabilityPanel({
  uid,
  initialProduct,
}: {
  uid: string;
  initialProduct?: NotificationProduct;
}) {
  const cache = useQueryClient();
  const list = useQuery({
    queryKey: ['availability-subscriptions', uid],
    queryFn: ({ signal }) =>
      notificationRequest<{ ownerId: string; items: AvailabilitySubscription[] }>(
        '/subscriptions',
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
    staleTime: 0,
  });
  const remove = useMutation({
    mutationFn: (id: string) => notificationRequest('/subscriptions/' + id, uid, 'DELETE'),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['availability-subscriptions', uid] }),
    onError: () => {
      void list.refetch();
    },
  });

  return (
    <section className="account-card">
      <h2>Наявність товарів</h2>
      <p className="cart-hint">
        Оберіть товар та аптеку. Повідомимо, коли товар знову з’явиться в наявності.
      </p>
      <SubscriptionForm
        uid={uid}
        initialProduct={initialProduct}
        onSaved={() =>
          void cache.invalidateQueries({ queryKey: ['availability-subscriptions', uid] })
        }
      />
      {remove.isError && (
        <p role="alert" className="cart-error">
          {remove.error.message}
        </p>
      )}
      {list.isPending ? (
        <p role="status">Завантажуємо підписки…</p>
      ) : list.isError ? (
        <div role="alert">
          <p>Не вдалося завантажити підписки.</p>
          <button onClick={() => void list.refetch()}>Повторити</button>
        </div>
      ) : list.data?.items.length ? (
        <ul className="subscription-list">
          {list.data.items.map((s) => (
            <li key={s.id}>
              <div>
                <strong>{s.productName}</strong>
                <span>
                  {s.pharmacyName} · {s.address}
                </span>
                {!s.enabled && <small>Товар або аптека зараз недоступні.</small>}
              </div>
              <button
                className="secondary"
                disabled={remove.isPending}
                onClick={() => remove.mutate(s.id)}
              >
                Відписатися
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="account-empty">Підписок на наявність поки немає.</p>
      )}
    </section>
  );
}

function SubscriptionForm({
  uid,
  initialProduct,
  onSaved,
}: {
  uid: string;
  initialProduct?: NotificationProduct;
  onSaved: () => void;
}) {
  const [product, setProduct] = useState(initialProduct),
    [pharmacyId, setPharmacy] = useState(''),
    [coords, setCoords] = useState<{ latitude: number; longitude: number }>(),
    [locating, setLocating] = useState(false),
    [locationError, setLocationError] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const locked = useRef(false);
  const pharmacies = useQuery({
    queryKey: ['notification-pharmacies', coords],
    queryFn: ({ signal }) =>
      notificationPublic<Pharmacy[]>(
        'pharmacies' +
          (coords ? '?latitude=' + coords.latitude + '&longitude=' + coords.longitude : ''),
        signal,
      ),
    retry: false,
  });
  const detail = useQuery({
    queryKey: ['notification-product-stock', product?.id],
    enabled: !!product,
    queryFn: ({ signal }) =>
      notificationPublic<{ pharmacies: { id: string; available: number }[] }>(
        'products/' + product!.id,
        signal,
      ),
    retry: false,
  });
  const selectedPharmacy = pharmacyId || (coords ? (pharmacies.data?.[0]?.id ?? '') : '');
  const available = detail.data?.pharmacies.find((p) => p.id === selectedPharmacy)?.available;

  function locate() {
    if (!navigator.geolocation) {
      setLocationError('Оберіть аптеку зі списку — геолокація недоступна.');
      return;
    }

    setLocating(true);
    setLocationError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setPharmacy('');
        setLocating(false);
      },
      () => {
        setLocationError('Не вдалося визначити місце. Оберіть аптеку зі списку.');
        setLocating(false);
      },
      { timeout: 8000 },
    );
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!product) {
      setError('Оберіть товар.');
      return;
    }

    if (locked.current) return;

    locked.current = true;
    setBusy(true);

    try {
      await notificationRequest('/subscriptions', uid, 'POST', {
        productId: product.id,
        pharmacyId: selectedPharmacy,
      });
      setNotice('Підписку на наявність збережено.');
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося зберегти підписку.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="notification-form" onSubmit={(e) => void submit(e)}>
      <NotificationProductPicker value={product} onChange={setProduct} disabled={busy} />
      <div className="subscription-pharmacy">
        <label>
          Аптека для сповіщення
          <select
            required
            aria-label="Аптека для сповіщення"
            value={selectedPharmacy}
            disabled={busy || pharmacies.isPending || pharmacies.isError}
            onChange={(e) => setPharmacy(e.target.value)}
          >
            <option value="">Оберіть аптеку</option>
            {pharmacies.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.address}
                {p.distanceKm !== undefined ? ' · ' + p.distanceKm + ' км' : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="secondary" disabled={busy || locating} onClick={locate}>
          {locating ? 'Шукаємо…' : 'Знайти найближчу аптеку'}
        </button>
      </div>
      {coords && (
        <p className="cart-hint">Аптеки впорядковано за прямою відстанню від вашого місця.</p>
      )}
      {locationError && (
        <p role="status" className="cart-hint">
          {locationError}
        </p>
      )}
      {pharmacies.isError && (
        <p role="alert">
          Не вдалося завантажити аптеки.{' '}
          <button type="button" onClick={() => void pharmacies.refetch()}>
            Повторити
          </button>
        </p>
      )}
      {available !== undefined && (
        <p className="cart-hint">
          {available > 0
            ? `Зараз доступно ${available} шт. Підписка повідомить про наступну появу після відсутності.`
            : 'Зараз товару в обраній аптеці немає.'}
        </p>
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
      <button
        type="submit"
        disabled={
          busy || pharmacies.isFetching || pharmacies.isError || !product || !selectedPharmacy
        }
      >
        {busy ? 'Зберігаємо…' : 'Повідомити про наявність'}
      </button>
    </form>
  );
}
