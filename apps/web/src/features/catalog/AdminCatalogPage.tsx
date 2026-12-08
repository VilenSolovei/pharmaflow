import { useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountRequest } from '../account/account-api';
import { catalogAdminRequest, CatalogAdminError } from './catalog-admin-api';
import type {
  AdminList,
  AdminPharmacy,
  AdminProduct,
  AdminReferences,
  AdminStock,
  NamedRecord,
  StockHistory,
} from './catalog-admin-api';

type Tab = 'products' | 'pharmacies' | 'categories' | 'manufacturers' | 'stock';

const tabLabels: Record<Tab, string> = {
  products: 'Товари',
  pharmacies: 'Аптеки',
  categories: 'Категорії',
  manufacturers: 'Виробники',
  stock: 'Залишки',
};
const money = (minor: number) =>
  new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH' }).format(minor / 100);
const types: Record<string, string> = {
  MEDICINE: 'Лікарський засіб',
  VITAMIN: 'Вітаміни',
  MEDICAL_DEVICE: 'Медичний виріб',
};

export function AdminCatalogPage() {
  const account = useQuery({
    queryKey: ['account'],
    queryFn: () => accountRequest('me'),
    retry: false,
  });

  if (account.isPending) return <p role="status">Перевіряємо доступ…</p>;

  if (account.isError)
    return (
      <section className="orders-page">
        <h1>Каталог та залишки</h1>
        <p role="alert">Не вдалося перевірити доступ.</p>
        <button onClick={() => void account.refetch()}>Повторити</button>
      </section>
    );

  if (account.data?.role !== 'ADMIN')
    return (
      <section className="orders-page">
        <h1>Каталог та залишки</h1>
        <p role="alert">Цей розділ доступний адміністратору.</p>
      </section>
    );

  return <Administration key={account.data.id} uid={account.data.id} />;
}

function Administration({ uid }: { uid: string }) {
  const [tab, setTab] = useState<Tab>('products');
  const references = useQuery({
    queryKey: ['catalog-admin', uid, 'references'],
    queryFn: ({ signal }) =>
      catalogAdminRequest<AdminReferences>('/references', uid, 'GET', undefined, signal),
    retry: false,
  });

  return (
    <section className="orders-page catalog-admin">
      <span className="eyebrow">Керування аптечною мережею</span>
      <h1>Каталог та залишки</h1>
      <nav className="loyalty-tabs" aria-label="Керування каталогом">
        {Object.entries(tabLabels).map(([key, label]) => (
          <button
            key={key}
            className={tab === key ? 'active' : ''}
            aria-current={tab === key ? 'page' : undefined}
            onClick={() => setTab(key as Tab)}
          >
            {label}
          </button>
        ))}
      </nav>
      {references.isPending ? (
        <p role="status">Завантажуємо довідники…</p>
      ) : references.isError ? (
        <div role="alert">
          <p>Не вдалося завантажити довідники.</p>
          <button onClick={() => void references.refetch()}>Повторити</button>
        </div>
      ) : (
        references.data &&
        (tab === 'stock' ? (
          <StockManager key={tab} uid={uid} references={references.data} />
        ) : tab === 'categories' || tab === 'manufacturers' ? (
          <DictionaryManager key={tab} uid={uid} kind={tab} />
        ) : (
          <RecordsManager key={tab} uid={uid} kind={tab} references={references.data} />
        ))
      )}
    </section>
  );
}

function Pager({
  page,
  total,
  limit,
  onPage,
}: {
  page: number;
  total: number;
  limit: number;
  onPage: (page: number) => void;
}) {
  return total > limit ? (
    <nav className="pagination" aria-label="Сторінки керування каталогом">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Назад
      </button>
      <span>
        {page} / {Math.ceil(total / limit)}
      </span>
      <button disabled={page * limit >= total} onClick={() => onPage(page + 1)}>
        Далі
      </button>
    </nav>
  ) : null;
}

function Search({
  onSearch,
  status = false,
}: {
  onSearch: (q: string, status: string) => void;
  status?: boolean;
}) {
  return (
    <form
      className="admin-search"
      onSubmit={(e) => {
        e.preventDefault();

        const d = new FormData(e.currentTarget);

        onSearch(String(d.get('q')).trim(), String(d.get('status') ?? 'all'));
      }}
    >
      <label>
        Пошук за назвою
        <input name="q" maxLength={160} type="search" />
      </label>
      {status && (
        <label>
          Стан
          <select aria-label="Стан" name="status">
            <option value="all">Усі записи</option>
            <option value="active">Активні</option>
            <option value="inactive">Неактивні</option>
          </select>
        </label>
      )}
      <button>Знайти</button>
    </form>
  );
}

function useRefresh(uid: string) {
  const cache = useQueryClient();

  return () => {
    void cache.invalidateQueries({ queryKey: ['catalog-admin', uid] });

    for (const key of [
      'products',
      'product',
      'catalog-filters',
      'pharmacies',
      'cart',
      'loyalty-products',
      'notification-product-picker',
      'notification-product-stock',
      'notification-pharmacies',
    ])
      void cache.invalidateQueries({ queryKey: [key] });
  };
}

function Editor({
  uid,
  path,
  method,
  title,
  initial,
  fields,
  submitLabel = 'Зберегти',
  onClose,
  onSaved,
  children,
}: {
  uid: string;
  path: string;
  method: string;
  title: string;
  initial?: { revision: number };
  fields: (data: FormData) => object;
  submitLabel?: string;
  onClose: () => void;
  onSaved: () => void;
  children: ReactNode;
}) {
  const cache = useQueryClient(),
    payload = useRef<object | undefined>(undefined),
    [uncertain, setUncertain] = useState(false);
  const save = useMutation({
    mutationFn: (body: object) => catalogAdminRequest(path, uid, method, body),
    onSuccess: onSaved,
    onError: (error) => {
      const unknown = !(error instanceof CatalogAdminError) || error.status >= 500;

      setUncertain(unknown);

      if (!unknown) payload.current = undefined;

      if (error instanceof CatalogAdminError && (error.status === 401 || error.status === 403))
        void cache.invalidateQueries({ queryKey: ['account'] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (save.isPending) return;

    if (!payload.current)
      payload.current = {
        ...fields(new FormData(event.currentTarget)),
        ...(initial ? { revision: initial.revision } : {}),
        requestId: crypto.randomUUID(),
      };

    save.mutate(payload.current);
  }

  return (
    <form className="admin-editor" onSubmit={submit}>
      <h3>{title}</h3>
      <fieldset disabled={save.isPending || uncertain}>{children}</fieldset>
      {save.isError && (
        <p className="cart-error" role="alert">
          {save.error.message}
        </p>
      )}
      {uncertain && (
        <p className="cart-hint">
          Підтвердження ще не отримано. Повторення перевірить результат цього самого запиту.
        </p>
      )}
      <div className="account-form-actions">
        <button disabled={save.isPending}>
          {save.isPending ? 'Зберігаємо…' : uncertain ? 'Повторити запит' : submitLabel}
        </button>
        <button type="button" className="secondary" disabled={save.isPending} onClick={onClose}>
          {uncertain ? 'Перевірити список' : 'Скасувати'}
        </button>
        {save.error instanceof CatalogAdminError && save.error.status === 409 && (
          <button type="button" className="secondary" onClick={onClose}>
            Оновити список
          </button>
        )}
      </div>
    </form>
  );
}

function DictionaryManager({ uid, kind }: { uid: string; kind: 'categories' | 'manufacturers' }) {
  const refresh = useRefresh(uid),
    [query, setQuery] = useState(''),
    [page, setPage] = useState(1),
    [editor, setEditor] = useState<{ item?: NamedRecord; remove?: boolean; key: string }>();
  const list = useQuery({
    queryKey: ['catalog-admin', uid, kind, query, page],
    queryFn: ({ signal }) =>
      catalogAdminRequest<AdminList<NamedRecord>>(
        '/' + kind + '?q=' + encodeURIComponent(query) + '&page=' + page,
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
  });
  const close = () => {
    setEditor(undefined);
    refresh();
  };
  const noun = kind === 'categories' ? 'категорію' : 'виробника';

  return (
    <section className="account-card">
      <div className="account-section-heading">
        <h2>{tabLabels[kind]}</h2>
        <button disabled={!!editor} onClick={() => setEditor({ key: crypto.randomUUID() })}>
          Додати {noun}
        </button>
      </div>
      <p className="cart-hint">Видалити можна лише записи, які не використовуються товарами.</p>
      <Search
        onSearch={(q) => {
          setQuery(q);
          setPage(1);
        }}
      />
      {editor && (
        <Editor
          key={editor.key}
          uid={uid}
          path={'/' + kind + (editor.item ? '/' + editor.item.id : '')}
          method={editor.remove ? 'DELETE' : editor.item ? 'PATCH' : 'POST'}
          title={
            editor.remove
              ? 'Видалити «' + editor.item!.name + '»?'
              : editor.item
                ? 'Редагування: ' + editor.item.name
                : 'Новий запис'
          }
          initial={editor.item}
          fields={(d) => (editor.remove ? {} : { name: String(d.get('name')).trim() })}
          submitLabel={editor.remove ? 'Підтвердити видалення' : 'Зберегти'}
          onClose={close}
          onSaved={close}
        >
          {editor.remove ? (
            <p>Дію буде виконано, якщо запис не має пов’язаних товарів.</p>
          ) : (
            <label>
              Назва
              <input name="name" required maxLength={100} defaultValue={editor.item?.name ?? ''} />
            </label>
          )}
        </Editor>
      )}
      {list.isPending ? (
        <p role="status">Завантажуємо записи…</p>
      ) : list.isError ? (
        <LoadError retry={() => void list.refetch()} />
      ) : (
        list.data && (
          <>
            <div className="admin-records">
              {list.data.items.map((item) => (
                <article key={item.id}>
                  <strong>{item.name}</strong>
                  <div className="admin-actions">
                    <button
                      className="secondary"
                      disabled={!!editor}
                      onClick={() => setEditor({ item, key: crypto.randomUUID() })}
                    >
                      Редагувати {noun}: {item.name}
                    </button>
                    <button
                      className="text-danger"
                      disabled={!!editor}
                      onClick={() => setEditor({ item, remove: true, key: crypto.randomUUID() })}
                    >
                      Видалити {noun}: {item.name}
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {!list.data.total && <p>Записів не знайдено.</p>}
            <Pager {...list.data} onPage={setPage} />
          </>
        )
      )}
    </section>
  );
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <div role="alert">
      <p>Не вдалося завантажити записи.</p>
      <button onClick={retry}>Повторити</button>
    </div>
  );
}

function RecordsManager({
  uid,
  kind,
  references,
}: {
  uid: string;
  kind: 'products' | 'pharmacies';
  references: AdminReferences;
}) {
  const refresh = useRefresh(uid),
    [q, setQ] = useState(''),
    [status, setStatus] = useState('all'),
    [page, setPage] = useState(1),
    [editor, setEditor] = useState<{ item?: AdminProduct | AdminPharmacy; key: string }>();
  const list = useQuery({
    queryKey: ['catalog-admin', uid, kind, q, status, page],
    queryFn: ({ signal }) =>
      catalogAdminRequest<AdminList<AdminProduct | AdminPharmacy>>(
        '/' + kind + '?q=' + encodeURIComponent(q) + '&status=' + status + '&page=' + page,
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
  });
  const close = () => {
    setEditor(undefined);
    refresh();
  };
  const isProduct = kind === 'products';

  return (
    <section className="account-card">
      <div className="account-section-heading">
        <h2>{tabLabels[kind]}</h2>
        <button
          disabled={
            !!editor ||
            (isProduct && (!references.categories.length || !references.manufacturers.length))
          }
          onClick={() => setEditor({ key: crypto.randomUUID() })}
        >
          {isProduct ? 'Додати товар' : 'Додати аптеку'}
        </button>
      </div>
      <p className="cart-hint">
        Неактивні записи приховані від нових замовлень. Історія та активні резерви зберігаються.
      </p>
      {isProduct && (!references.categories.length || !references.manufacturers.length) && (
        <p>Спочатку додайте категорію та виробника.</p>
      )}
      <Search
        status
        onSearch={(term, state) => {
          setQ(term);
          setStatus(state);
          setPage(1);
        }}
      />
      {editor &&
        (isProduct ? (
          <ProductEditor
            key={editor.key}
            uid={uid}
            item={editor.item as AdminProduct | undefined}
            references={references}
            onClose={close}
          />
        ) : (
          <PharmacyEditor
            key={editor.key}
            uid={uid}
            item={editor.item as AdminPharmacy | undefined}
            onClose={close}
          />
        ))}
      {list.isPending ? (
        <p role="status">Завантажуємо записи…</p>
      ) : list.isError ? (
        <LoadError retry={() => void list.refetch()} />
      ) : (
        list.data && (
          <>
            <div className="admin-records">
              {list.data.items.map((item) => (
                <article key={item.id}>
                  <div>
                    <h3>{item.name}</h3>
                    <span className={'admin-state ' + (item.active ? '' : 'inactive')}>
                      {item.active ? 'Активний запис' : 'Неактивний запис'}
                    </span>
                    <p>
                      {'priceMinor' in item
                        ? money(item.priceMinor) + ' · ' + types[item.type]
                        : item.address}
                    </p>
                    {'requiresPrescription' in item && item.requiresPrescription && (
                      <small>За рецептом</small>
                    )}
                  </div>
                  <button
                    className="secondary"
                    disabled={!!editor}
                    onClick={() => setEditor({ item, key: crypto.randomUUID() })}
                  >
                    {isProduct ? 'Редагувати товар: ' : 'Редагувати аптеку: '}
                    {item.name}
                  </button>
                </article>
              ))}
            </div>
            {!list.data.total && <p>Записів не знайдено.</p>}
            <Pager {...list.data} onPage={setPage} />
          </>
        )
      )}
    </section>
  );
}

function ProductEditor({
  uid,
  item,
  references,
  onClose,
}: {
  uid: string;
  item?: AdminProduct;
  references: AdminReferences;
  onClose: () => void;
}) {
  return (
    <Editor
      uid={uid}
      path={'/products' + (item ? '/' + item.id : '')}
      method={item ? 'PATCH' : 'POST'}
      title={item ? 'Редагування товару' : 'Новий товар'}
      initial={item}
      fields={(d) => ({
        name: String(d.get('name')).trim(),
        description: String(d.get('description')).trim(),
        type: d.get('type'),
        priceMinor: Math.round(Number(d.get('price')) * 100),
        requiresPrescription: d.get('requiresPrescription') === 'on',
        active: d.get('active') === 'on',
        categoryId: d.get('categoryId'),
        manufacturerId: d.get('manufacturerId'),
      })}
      onClose={onClose}
      onSaved={onClose}
    >
      <div className="admin-fields">
        <label>
          Назва товару
          <input name="name" required maxLength={160} defaultValue={item?.name ?? ''} />
        </label>
        <label>
          Тип товару
          <select aria-label="Тип товару" name="type" defaultValue={item?.type ?? 'MEDICINE'}>
            {Object.entries(types).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ціна, грн
          <input
            name="price"
            type="number"
            min="0"
            max="1000000"
            step="0.01"
            required
            defaultValue={item ? (item.priceMinor / 100).toFixed(2) : ''}
          />
        </label>
        <label>
          Категорія
          <select
            aria-label="Категорія"
            name="categoryId"
            required
            defaultValue={item?.categoryId ?? references.categories[0]?.id}
          >
            {references.categories.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Виробник
          <select
            aria-label="Виробник"
            name="manufacturerId"
            required
            defaultValue={item?.manufacturerId ?? references.manufacturers[0]?.id}
          >
            {references.manufacturers.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Опис товару
        <textarea
          name="description"
          rows={4}
          maxLength={10000}
          defaultValue={item?.description ?? ''}
        />
      </label>
      <div className="admin-checks">
        <label>
          <input
            name="requiresPrescription"
            type="checkbox"
            defaultChecked={item?.requiresPrescription ?? false}
          />
          Потрібен рецепт
        </label>
        <label>
          <input name="active" type="checkbox" defaultChecked={item?.active ?? true} />
          Товар активний
        </label>
      </div>
    </Editor>
  );
}

function PharmacyEditor({
  uid,
  item,
  onClose,
}: {
  uid: string;
  item?: AdminPharmacy;
  onClose: () => void;
}) {
  return (
    <Editor
      uid={uid}
      path={'/pharmacies' + (item ? '/' + item.id : '')}
      method={item ? 'PATCH' : 'POST'}
      title={item ? 'Редагування аптеки' : 'Нова аптека'}
      initial={item}
      fields={(d) => ({
        name: String(d.get('name')).trim(),
        address: String(d.get('address')).trim(),
        latitude: Number(d.get('latitude')),
        longitude: Number(d.get('longitude')),
        active: d.get('active') === 'on',
      })}
      onClose={onClose}
      onSaved={onClose}
    >
      <div className="admin-fields">
        <label>
          Назва аптеки
          <input name="name" required maxLength={100} defaultValue={item?.name ?? ''} />
        </label>
        <label>
          Адреса аптеки
          <input name="address" required maxLength={200} defaultValue={item?.address ?? ''} />
        </label>
        <label>
          Широта
          <input
            name="latitude"
            type="number"
            min="-90"
            max="90"
            step="any"
            required
            defaultValue={item?.latitude ?? ''}
          />
        </label>
        <label>
          Довгота
          <input
            name="longitude"
            type="number"
            min="-180"
            max="180"
            step="any"
            required
            defaultValue={item?.longitude ?? ''}
          />
        </label>
      </div>
      <div className="admin-checks">
        <label>
          <input name="active" type="checkbox" defaultChecked={item?.active ?? true} />
          Аптека активна
        </label>
      </div>
    </Editor>
  );
}

function StockManager({ uid, references }: { uid: string; references: AdminReferences }) {
  const refresh = useRefresh(uid),
    [pharmacyId, setPharmacyId] = useState(
      references.pharmacies.find((p) => p.active)?.id ?? references.pharmacies[0]?.id ?? '',
    ),
    [q, setQ] = useState(''),
    [page, setPage] = useState(1),
    [historyPage, setHistoryPage] = useState(1),
    [history, setHistory] = useState(false),
    [editor, setEditor] = useState<{ item: AdminStock; key: string }>();
  const pharmacy = references.pharmacies.find((p) => p.id === pharmacyId);
  const list = useQuery({
    queryKey: ['catalog-admin', uid, 'stock', pharmacyId, q, page],
    enabled: !!pharmacyId,
    queryFn: ({ signal }) =>
      catalogAdminRequest<AdminList<AdminStock>>(
        '/stock?pharmacyId=' + pharmacyId + '&q=' + encodeURIComponent(q) + '&page=' + page,
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
  });
  const journal = useQuery({
    queryKey: ['catalog-admin', uid, 'stock-history', pharmacyId, historyPage],
    enabled: !!pharmacyId && history,
    queryFn: ({ signal }) =>
      catalogAdminRequest<AdminList<StockHistory>>(
        '/stock/history?pharmacyId=' + pharmacyId + '&page=' + historyPage,
        uid,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
  });
  const close = () => {
    setEditor(undefined);
    refresh();
  };

  return (
    <section className="account-card">
      <div className="account-section-heading">
        <h2>Залишки аптек</h2>
        <button className="secondary" onClick={() => setHistory(!history)}>
          {history ? 'Приховати журнал' : 'Журнал коригувань'}
        </button>
      </div>
      <label className="admin-pharmacy-select">
        Аптека для керування залишками
        <select
          aria-label="Аптека для керування залишками"
          value={pharmacyId}
          disabled={!!editor}
          onChange={(e) => {
            setPharmacyId(e.target.value);
            setPage(1);
            setHistoryPage(1);
          }}
        >
          {references.pharmacies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.active ? '' : ' · неактивна'}
            </option>
          ))}
        </select>
      </label>
      <p className="cart-hint">
        Фактичний залишок включає резерв. Резерв змінюється під час обробки замовлень і не
        редагується вручну.
      </p>
      {!pharmacyId ? (
        <p>Спочатку додайте аптеку.</p>
      ) : (
        <>
          <Search
            onSearch={(term) => {
              setQ(term);
              setPage(1);
            }}
          />
          {editor && (
            <Editor
              key={editor.key}
              uid={uid}
              path="/stock/adjustments"
              method="POST"
              title={'Коригування: ' + editor.item.name}
              fields={(d) => ({
                productId: editor.item.productId,
                pharmacyId,
                expectedOnHand: editor.item.onHand,
                expectedReserved: editor.item.reserved,
                onHand: Number(d.get('onHand')),
                reason: String(d.get('reason')).trim(),
              })}
              onClose={close}
              onSaved={close}
            >
              <p>
                Поточний залишок: {editor.item.onHand}. У резерві: {editor.item.reserved}.
              </p>
              <div className="admin-fields">
                <label>
                  Новий фактичний залишок
                  <input
                    name="onHand"
                    type="number"
                    required
                    min={editor.item.reserved}
                    max="2147483647"
                    step="1"
                    defaultValue={editor.item.onHand}
                  />
                </label>
                <label>
                  Причина коригування
                  <input name="reason" required minLength={3} maxLength={300} />
                </label>
              </div>
            </Editor>
          )}
          {list.isPending ? (
            <p role="status">Завантажуємо залишки…</p>
          ) : list.isError ? (
            <LoadError retry={() => void list.refetch()} />
          ) : (
            list.data && (
              <>
                <div className="admin-records admin-stock-list">
                  {list.data.items.map((item) => (
                    <article key={item.productId}>
                      <div>
                        <h3>{item.name}</h3>
                        <dl className="admin-stock-counts">
                          <div>
                            <dt>Фактично</dt>
                            <dd>{item.onHand}</dd>
                          </div>
                          <div>
                            <dt>Резерв</dt>
                            <dd>{item.reserved}</dd>
                          </div>
                          <div>
                            <dt>Доступно</dt>
                            <dd>{item.available}</dd>
                          </div>
                        </dl>
                        {(!item.active || !pharmacy?.active) && (
                          <small>Коригування доступне для активного товару й аптеки.</small>
                        )}
                      </div>
                      <button
                        className="secondary"
                        disabled={!!editor || !item.active || !pharmacy?.active}
                        onClick={() => setEditor({ item, key: crypto.randomUUID() })}
                      >
                        Змінити залишок: {item.name}
                      </button>
                    </article>
                  ))}
                </div>
                {!list.data.total && <p>Товарів не знайдено.</p>}
                <Pager {...list.data} onPage={setPage} />
              </>
            )
          )}
          {history && (
            <section className="admin-journal">
              <h3>Журнал коригувань</h3>
              {journal.isPending ? (
                <p role="status">Завантажуємо журнал…</p>
              ) : journal.isError ? (
                <LoadError retry={() => void journal.refetch()} />
              ) : (
                journal.data && (
                  <>
                    <div className="admin-records">
                      {journal.data.items.map((item) => (
                        <article key={item.id}>
                          <div>
                            <h4>{item.productName}</h4>
                            <p>
                              {item.beforeOnHand} → {item.afterOnHand} · резерв {item.reserved}
                            </p>
                            <p>{item.reason}</p>
                            <small>
                              {new Date(item.createdAt).toLocaleString('uk-UA')} · {item.actorEmail}
                            </small>
                          </div>
                        </article>
                      ))}
                    </div>
                    {!journal.data.total && <p>Коригувань поки немає.</p>}
                    <Pager {...journal.data} onPage={setHistoryPage} />
                  </>
                )
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
