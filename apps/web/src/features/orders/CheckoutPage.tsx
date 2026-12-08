import { bonus, percent } from '../loyalty/loyalty-api';
import { customerRequest } from '../account/customer-api';
import type { Profile } from '../account/customer-api';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCart } from '../cart/cart-store';
import { accountRequest } from '../account/account-api';
import { money, orderRequest, OrderApiError } from './orders-api';
import type { CheckoutPayload, OrderData, PharmacyOption, QuoteData } from './orders-api';

const landmarks = [
  { id: 'center', label: 'Площа Ринок, Львів', latitude: 49.8419, longitude: 24.0315 },
  { id: 'south', label: 'Вулиця Стрийська, Львів', latitude: 49.815, longitude: 24.024 },
  { id: 'west', label: 'Вулиця Городоцька, Львів', latitude: 49.831, longitude: 23.995 },
];

export function CheckoutPage({
  onCart,
  onAccount,
  onOrders,
}: {
  onCart: () => void;
  onAccount: () => void;
  onOrders: () => void;
}) {
  const cart = useCart(),
    cache = useQueryClient();
  const uid = cart.data?.ownerId ?? '';
  const account = useQuery({
    queryKey: ['account'],
    queryFn: () => accountRequest('me'),
    retry: false,
  });
  const profile = useQuery({
    queryKey: ['profile', uid],
    enabled: !!uid,
    queryFn: ({ signal }) => customerRequest<Profile>('', uid, 'GET', undefined, signal),
    retry: false,
  });
  const revision = cart.data?.revision ?? 0;
  const [mode, setMode] = useState<'PICKUP' | 'COURIER'>('PICKUP');
  const [pharmacyId, setPharmacy] = useState('');
  const [coords, setCoords] = useState<{ latitude: number; longitude: number }>(),
    [landmark, setLandmark] = useState(''),
    [locating, setLocating] = useState(false),
    [locationError, setLocationError] = useState('');
  const [name, setName] = useState<string>(),
    [phone, setPhone] = useState<string>(),
    [email, setEmail] = useState(account.data?.email ?? '');
  const [city, setCity] = useState(''),
    [street, setStreet] = useState(''),
    [building, setBuilding] = useState(''),
    [apartment, setApartment] = useState('');
  const [quote, setQuote] = useState<QuoteData>();
  const [created, setCreated] = useState<OrderData>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const locked = useRef(false);
  const intent = useRef<CheckoutPayload | undefined>(undefined);
  const [uncertain, setUncertain] = useState(false);
  const options = useQuery({
    queryKey: ['checkout-options', uid, revision, coords],
    enabled: !!uid && !!cart.data?.count && !created,
    queryFn: ({ signal }) =>
      orderRequest<{
        ownerId: string;
        nearestPharmacyId: string | null;
        pharmacies: PharmacyOption[];
      }>('/options', uid, 'POST', { revision, ...coords }, signal),
    retry: false,
    staleTime: 0,
  });
  const selectedPharmacy = pharmacyId || (coords ? (options.data?.nearestPharmacyId ?? '') : '');
  const currentQuote =
    quote?.revision === revision && quote?.mode === mode && quote?.pharmacy.id === selectedPharmacy
      ? quote
      : undefined;

  function chooseLandmark(id: string) {
    const point = landmarks.find((p) => p.id === id);

    setLandmark(id);
    setCoords(point ? { latitude: point.latitude, longitude: point.longitude } : undefined);
    setPharmacy('');
    setQuote(undefined);
    setLocationError('');
  }

  function locate() {
    if (!navigator.geolocation) {
      setLocationError('Геолокація недоступна. Оберіть орієнтир або аптеку зі списку.');
      return;
    }

    setLocating(true);
    setLocationError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLandmark('');
        setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setPharmacy('');
        setQuote(undefined);
        setLocating(false);
      },
      () => {
        setLocationError('Не вдалося визначити місце. Оберіть орієнтир або аптеку зі списку.');
        setLocating(false);
      },
      { timeout: 8000 },
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (locked.current || !uid) return;

    locked.current = true;
    setBusy(true);
    setError('');

    try {
      if (!currentQuote && !intent.current) {
        const result = await orderRequest<QuoteData>('/quote', uid, 'POST', {
          revision,
          pharmacyId: selectedPharmacy,
          mode,
        });

        setPharmacy(result.pharmacy.id);
        setQuote(result);
        return;
      }

      if (!intent.current) {
        if (!currentQuote) throw Error('Оновіть підсумок замовлення.');

        intent.current = {
          quoteId: currentQuote.id,
          requestId: crypto.randomUUID(),
          contact: {
            name: (name ?? profile.data?.name ?? '').trim(),
            phone: (phone ?? profile.data?.phone ?? '').trim(),
            email: (email || account.data?.email || '').trim(),
          },
          ...(mode === 'COURIER'
            ? {
                address: {
                  city: city.trim(),
                  street: street.trim(),
                  building: building.trim(),
                  ...(apartment.trim() ? { apartment: apartment.trim() } : {}),
                },
              }
            : {}),
        };
      }

      const result = await orderRequest<OrderData>('', uid, 'POST', intent.current);

      setCreated(result);
      setUncertain(false);
      intent.current = undefined;
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['cart', uid] }),
        cache.invalidateQueries({ queryKey: ['orders', uid] }),
        cache.invalidateQueries({ queryKey: ['products'] }),
        cache.invalidateQueries({ queryKey: ['checkout-options', uid] }),
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося оформити замовлення.');

      if (e instanceof OrderApiError) {
        intent.current = undefined;
        setUncertain(false);
        setQuote(undefined);

        if (e.status === 401 || e.status === 409) cart.refresh();

        void cache.invalidateQueries({ queryKey: ['checkout-options', uid] });
      } else if (intent.current) setUncertain(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  if (created)
    return (
      <section className="checkout-page order-confirmation">
        <span className="eyebrow">Замовлення прийнято</span>
        <h1>Товари зарезервовано</h1>
        <p role="status">
          Замовлення № {created.id.slice(0, 8)} створено. Його можна переглянути у ваших
          замовленнях.
        </p>
        <div className="checkout-card">
          <h2>{created.mode === 'PICKUP' ? 'Самовивіз' : 'Кур’єрська доставка'}</h2>
          <p>
            {created.pharmacyName} · {created.pharmacyAddress}
          </p>
          <p>
            До сплати при отриманні: <strong>{money(created.totalMinor)}</strong>
          </p>
        </div>
        <button onClick={onOrders}>Мої замовлення</button>
      </section>
    );

  if (cart.pending) return <p role="status">Завантажуємо кошик…</p>;

  if (cart.failed)
    return (
      <section className="checkout-page">
        <h1>Оформлення замовлення</h1>
        <p role="alert">Не вдалося завантажити кошик.</p>
        <button onClick={cart.refresh}>Повторити</button>
      </section>
    );

  if (!uid)
    return (
      <section className="checkout-page">
        <h1>Оформлення замовлення</h1>
        <p>Увійдіть і перенесіть товари до кошика облікового запису, щоб оформити замовлення.</p>
        <button onClick={onAccount}>Увійти до кабінету</button>
      </section>
    );

  if (!cart.data?.count)
    return (
      <section className="checkout-page">
        <h1>Кошик порожній</h1>
        <button onClick={onCart}>До кошика</button>
        <button className="secondary" onClick={onOrders}>
          Перевірити мої замовлення
        </button>
      </section>
    );

  const frozen = busy || uncertain || locating;

  return (
    <section className="checkout-page" aria-labelledby="checkout-title">
      <button className="link-button" disabled={frozen} onClick={onCart}>
        ← До кошика
      </button>
      <span className="eyebrow">Наступний крок</span>
      <h1 id="checkout-title">Оформлення замовлення</h1>
      <p className="cart-hint">
        Усі товари комплектуються з однієї аптеки. Резерв створиться після вашого підтвердження.
      </p>
      <form onSubmit={(e) => void submit(e)} className="checkout-layout">
        <div className="checkout-fields">
          <fieldset className="checkout-card" disabled={frozen}>
            <legend>1. Спосіб отримання</legend>
            <div className="fulfillment-options">
              <label>
                <input
                  type="radio"
                  name="fulfillment"
                  checked={mode === 'PICKUP'}
                  onChange={() => {
                    setMode('PICKUP');
                    setQuote(undefined);
                  }}
                />
                Самовивіз <small>Безкоштовно</small>
              </label>
              <label>
                <input
                  type="radio"
                  name="fulfillment"
                  checked={mode === 'COURIER'}
                  onChange={() => {
                    setMode('COURIER');
                    setQuote(undefined);
                  }}
                />
                Кур’єр <small>60 грн</small>
              </label>
            </div>
          </fieldset>
          <fieldset className="checkout-card" disabled={frozen}>
            <legend>2. Аптека</legend>
            <div className="checkout-location">
              <p className="cart-hint">
                Оберіть аптеку вручну або знайдіть найближчу, що має весь кошик.
              </p>
              <div className="checkout-location-controls">
                <label>
                  Орієнтир
                  <select
                    aria-label="Орієнтир для пошуку аптеки"
                    value={landmark}
                    onChange={(e) => chooseLandmark(e.target.value)}
                  >
                    <option value="">Оберіть орієнтир</option>
                    {landmarks.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="secondary" disabled={frozen} onClick={locate}>
                  {locating ? 'Визначаємо місце…' : 'Використати моє розташування'}
                </button>
              </div>
              {coords && (
                <p className="cart-hint">
                  Аптеки з усім кошиком упорядковано за прямою відстанню від{' '}
                  {landmark ? 'обраного орієнтира' : 'вашого місця'}.
                </p>
              )}
              {locationError && (
                <p className="cart-hint" role="status">
                  {locationError}
                </p>
              )}
            </div>
            {options.isPending ? (
              <p role="status">Перевіряємо наявність…</p>
            ) : options.isError ? (
              <div role="alert">
                <p>Не вдалося завантажити аптеки. Кошик збережено.</p>
                <button
                  type="button"
                  onClick={() => {
                    cart.refresh();
                    void options.refetch();
                  }}
                >
                  Повторити
                </button>
              </div>
            ) : (
              <div className="checkout-pharmacies">
                {options.data?.pharmacies.map((ph) => (
                  <label key={ph.id} data-available={ph.available}>
                    <input
                      type="radio"
                      name="pharmacy"
                      value={ph.id}
                      required
                      disabled={!ph.available}
                      checked={selectedPharmacy === ph.id}
                      onChange={() => {
                        setPharmacy(ph.id);
                        setQuote(undefined);
                      }}
                    />
                    <span>
                      <strong>{ph.name}</strong>
                      <span>{ph.address}</span>
                      {ph.distanceKm !== undefined && (
                        <small>
                          {ph.distanceKm.toLocaleString('uk-UA')} км за прямою
                          {options.data?.nearestPharmacyId === ph.id
                            ? ' · Найближча з усім кошиком'
                            : ''}
                        </small>
                      )}
                      <small>
                        {ph.available
                          ? 'Усі товари є в наявності'
                          : ph.shortages
                              .map(
                                (i) => `${i.name}: доступно ${i.available} із ${i.requested} шт.`,
                              )
                              .join('; ')}
                      </small>
                    </span>
                  </label>
                ))}
                {options.data && !options.data.pharmacies.some((ph) => ph.available) && (
                  <p role="alert">
                    Жодна аптека не має всього кошика. Змініть кількість або склад товарів у кошику.
                  </p>
                )}
              </div>
            )}
          </fieldset>
          <fieldset className="checkout-card contact-fields" disabled={frozen}>
            <legend>3. Контактні дані</legend>
            <label>
              Ім’я одержувача
              <input
                autoComplete="name"
                required
                minLength={2}
                maxLength={100}
                value={name ?? profile.data?.name ?? ''}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Телефон
              <input
                type="tel"
                autoComplete="tel"
                required
                minLength={7}
                maxLength={30}
                value={phone ?? profile.data?.phone ?? ''}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            <label>
              Email
              <input
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          </fieldset>
          {mode === 'COURIER' && (
            <fieldset className="checkout-card contact-fields" disabled={frozen}>
              <legend>4. Адреса доставки</legend>
              <label>
                Місто
                <input
                  autoComplete="address-level2"
                  required
                  minLength={2}
                  maxLength={100}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </label>
              <label>
                Вулиця
                <input
                  autoComplete="address-line1"
                  required
                  minLength={2}
                  maxLength={200}
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                />
              </label>
              <div className="address-row">
                <label>
                  Будинок
                  <input
                    required
                    maxLength={30}
                    value={building}
                    onChange={(e) => setBuilding(e.target.value)}
                  />
                </label>
                <label>
                  Квартира
                  <input
                    maxLength={30}
                    value={apartment}
                    onChange={(e) => setApartment(e.target.value)}
                  />
                </label>
              </div>
            </fieldset>
          )}
        </div>
        <aside className="cart-summary checkout-summary">
          <h2>{currentQuote ? 'Перевірте замовлення' : 'Ваше замовлення'}</h2>
          <ul>
            {(currentQuote?.items ?? cart.data.items).map((i) => (
              <li key={i.productId}>
                <span>
                  {i.name} × {i.quantity}
                  {'discountMinor' in i && Number(i.discountMinor) > 0 && (
                    <small className="price-discount">
                      {'discountSource' in i ? String(i.discountSource) : 'Знижка'} −
                      {'discountBps' in i ? percent(Number(i.discountBps)) : ''}
                    </small>
                  )}
                </span>
                <strong>{money(i.lineTotalMinor)}</strong>
              </li>
            ))}
          </ul>
          <p>
            Товари <strong>{money(currentQuote?.subtotalMinor ?? cart.data.totalMinor)}</strong>
          </p>
          {currentQuote && currentQuote.discountMinor > 0 && (
            <p className="price-saving">
              Знижка <strong>−{money(currentQuote.discountMinor)}</strong>
            </p>
          )}
          <p>
            Доставка{' '}
            <strong>{money(currentQuote?.deliveryMinor ?? (mode === 'COURIER' ? 6000 : 0))}</strong>
          </p>
          <p className="order-total">
            До сплати{' '}
            <strong>
              {money(
                currentQuote?.totalMinor ?? cart.data.totalMinor + (mode === 'COURIER' ? 6000 : 0),
              )}
            </strong>
          </p>
          <p className="cart-hint">Оплата при отриманні.</p>
          {currentQuote && (
            <p className="bonus-estimate">
              Після завершення: +{bonus(currentQuote.expectedBonusMinor)} бонусів (
              {percent(currentQuote.bonusRateBps)})
            </p>
          )}
          {currentQuote && (
            <div className="quote-note">
              <p>
                {currentQuote.pharmacy.name}
                <br />
                {currentQuote.pharmacy.address}
              </p>
              <p>
                Підсумок дійсний до{' '}
                {new Date(currentQuote.expiresAt).toLocaleTimeString('uk-UA', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                . Після зміни ціни знадобиться повторне підтвердження.
              </p>
              {currentQuote.items.some((i) => i.requiresPrescription) && (
                <p>Для рецептурних товарів підготуйте рецепт для перевірки фармацевтом.</p>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="cart-error">
              {error}
            </p>
          )}
          {uncertain && (
            <p className="cart-hint">
              Відповідь не отримано. Повторний запит перевірить це саме замовлення. Ви також можете
              переглянути історію.
            </p>
          )}
          <button
            type="submit"
            disabled={
              busy ||
              locating ||
              cart.busy ||
              cart.pending ||
              cart.failed ||
              options.isError ||
              options.isPending ||
              !options.data?.pharmacies.some((ph) => ph.id === selectedPharmacy && ph.available)
            }
          >
            {busy
              ? 'Зачекайте…'
              : uncertain
                ? 'Повторити підтвердження'
                : currentQuote
                  ? 'Підтвердити замовлення'
                  : 'Перевірити підсумок'}
          </button>
          {currentQuote && !frozen && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setQuote(undefined);
              }}
            >
              Оновити підсумок
            </button>
          )}
          {uncertain && (
            <button type="button" className="secondary" onClick={onOrders}>
              Перевірити історію
            </button>
          )}
        </aside>
      </form>
    </section>
  );
}
