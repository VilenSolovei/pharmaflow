import { OrderApiError, orderRequest } from '../orders/orders-api';
import type { CartData } from './cart-store';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accountRequest } from '../account/account-api';
import {
  CartApiError,
  CartContext,
  cartRequest,
  readDraft,
  useGuestDraft,
  withDraftLock,
  writeDraft,
} from './cart-store';

export function CartProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient();
  const guest = useGuestDraft();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ ownerId?: string; text: string }>({ text: '' });
  const account = useQuery({
    queryKey: ['account'],
    queryFn: () => accountRequest('me'),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const uid = account.data?.id;
  const hasGuestDraft = !!uid && guest.items.length > 0;
  const merge = useQuery({
    queryKey: ['cart-merge', uid, guest.raw],
    enabled: hasGuestDraft && !account.isError,
    queryFn: () =>
      withDraftLock(async () => {
        if (!uid) throw Error('Спочатку увійдіть до облікового запису.');

        const items = readDraft(),
          signature = JSON.stringify(items);

        await cache.cancelQueries({ queryKey: ['cart', uid] });

        const result = items.length
          ? await cartRequest('/merge', 'POST', { items }, uid)
          : await cartRequest('', 'GET', undefined, uid);

        cache.setQueryData(['cart', uid], result);

        if (JSON.stringify(readDraft()) === signature) writeDraft([]);

        setError('');
        setNotice({ ownerId: uid, text: 'Товари збережено у вашому кошику.' });
        return result;
      }),
    retry: (count, e) => count < 1 && !(e instanceof CartApiError),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const server = useQuery({
    queryKey: ['cart', uid],
    enabled: !!uid && !hasGuestDraft,
    queryFn: ({ signal }) => cartRequest('', 'GET', undefined, uid, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const preview = useQuery({
    queryKey: ['guest-cart', guest.raw],
    enabled: !uid && guest.items.length > 0 && !account.isPending && !account.isError,
    queryFn: ({ signal }) =>
      cartRequest('/preview', 'POST', { items: guest.items }, undefined, signal),
    retry: 1,
  });
  const empty = { ownerId: null, id: null, revision: 0, items: [], totalMinor: 0, count: 0 };
  const data = uid ? server.data : guest.items.length ? preview.data : empty;
  const pending =
    account.isPending ||
    (uid
      ? hasGuestDraft
        ? merge.isFetching || !merge.isError
        : server.isPending
      : guest.items.length > 0 && preview.isPending);
  const failed =
    account.isError ||
    (uid
      ? hasGuestDraft
        ? merge.isError && !merge.isFetching
        : server.isError
      : guest.items.length > 0 && preview.isError);

  async function perform(action: () => Promise<void>) {
    if (locked.current) return;

    locked.current = true;
    setBusy(true);
    setError('');
    setNotice({ text: '' });

    try {
      if (account.isPending || account.isError)
        throw Error('Спочатку дочекайтеся перевірки облікового запису.');

      if (hasGuestDraft) throw Error('Спочатку дочекайтеся збереження товарів у кошику.');

      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося змінити кошик.');

      if (e instanceof CartApiError || e instanceof OrderApiError) {
        if (e.status === 401) await cache.invalidateQueries({ queryKey: ['account'] });

        if (uid) await cache.invalidateQueries({ queryKey: ['cart', uid] });
      }

      throw e;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function add(id: string) {
    return perform(async () => {
      if (uid) {
        const result = await cartRequest('/items', 'POST', { productId: id, quantity: 1 }, uid);

        cache.setQueryData(['cart', uid], result);
      } else
        await withDraftLock(async () => {
          const items = readDraft();
          const existing = items.find((i) => i.productId === id);

          if (existing && existing.quantity >= 99)
            throw Error('Не більше 99 одиниць одного товару.');

          if (!existing && items.length >= 100)
            throw Error('У кошику може бути до 100 різних товарів.');

          const next = existing
            ? items.map((i) => (i.productId === id ? { ...i, quantity: i.quantity + 1 } : i))
            : [...items, { productId: id, quantity: 1 }];
          const result = await cartRequest('/preview', 'POST', { items: next });

          if (!result.items.find((i) => i.productId === id)?.active)
            throw Error('Цей товар більше недоступний.');

          writeDraft(next);
          cache.setQueryData(['guest-cart', JSON.stringify(next)], result);
        });

      setNotice({ ownerId: uid, text: 'Товар додано до кошика.' });
    });
  }

  async function quantity(id: string, n: number) {
    return perform(async () => {
      if (!Number.isInteger(n) || n < 1 || n > 99) throw Error('Кількість має бути від 1 до 99.');

      if (uid)
        cache.setQueryData(
          ['cart', uid],
          await cartRequest('/items/' + id, 'PATCH', { quantity: n }, uid),
        );
      else
        await withDraftLock(async () => {
          writeDraft(readDraft().map((i) => (i.productId === id ? { ...i, quantity: n } : i)));
        });
    });
  }

  async function remove(id: string) {
    return perform(async () => {
      if (uid)
        cache.setQueryData(
          ['cart', uid],
          await cartRequest('/items/' + id, 'DELETE', undefined, uid),
        );
      else
        await withDraftLock(async () => {
          writeDraft(readDraft().filter((i) => i.productId !== id));
        });
    });
  }

  async function repeatOrder(orderId: string, revision: number, requestId: string) {
    return perform(async () => {
      if (!uid) throw Error('Спочатку увійдіть до облікового запису.');

      const result = await orderRequest<{ ownerId: string; cart: CartData }>(
        '/' + orderId + '/repeat',
        uid,
        'POST',
        { revision, requestId },
      );

      if (result.cart.ownerId !== uid)
        throw new CartApiError(409, 'Обліковий запис змінився. Оновіть сторінку.');

      cache.setQueryData(['cart', uid], result.cart);
      setNotice({
        ownerId: uid,
        text: 'Кошик підготовлено з попереднього замовлення. Перевірте актуальні ціни та наявність.',
      });
    });
  }

  function refresh() {
    setError('');
    void cache.invalidateQueries({ queryKey: ['account'] });

    if (hasGuestDraft) void merge.refetch();
    else if (uid) void server.refetch();
    else if (guest.items.length) void preview.refetch();
  }

  const message = hasGuestDraft && merge.isError ? merge.error.message : error;

  return (
    <CartContext.Provider
      value={{
        data,
        pending,
        failed,
        busy,
        authenticated: !!uid,
        error: message,
        notice: notice.ownerId === uid && !hasGuestDraft ? notice.text : '',
        hasGuestDraft,
        add,
        quantity,
        remove,
        repeatOrder,
        refresh,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
