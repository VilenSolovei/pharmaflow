import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '../../..');
try {
  process.loadEnvFile(resolve(root, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (process.env.NODE_ENV === 'production')
  throw Error('Use a local development PostgreSQL for integration tests.');
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test(
  'reliability across inventory, checkout and notification delivery',
  { timeout: 60000 },
  async (t) => {
    const name = 'pharmaflow_reliability_test_' + randomBytes(6).toString('hex');
    const settings = {
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    };
    const control = new pg.Client({ ...settings, database: process.env.DB_NAME });

    await control.connect();

    const listener = createServer();

    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');

    const port = listener.address().port;

    await new Promise((r) => listener.close(r));

    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DB_NAME: name,
      API_PORT: String(port),
      NOTIFICATION_WORKER_ENABLED: 'false',
    };
    const headers = {
      Origin: process.env.APP_ORIGIN ?? 'http://127.0.0.1:5173',
      'X-PharmaFlow-Request': '1',
      'Content-Type': 'application/json',
    };
    let db,
      api,
      created = false,
      logs = '';
    const req = (path, method = 'GET', data, actor) =>
      fetch(`http://127.0.0.1:${port}/api/` + path, {
        method,
        signal: AbortSignal.timeout(10000),
        headers: {
          ...headers,
          ...(actor ? { Cookie: actor.cookie, 'X-PharmaFlow-User': actor.user.id } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });

    async function json(response, status = 200) {
      const body = await response.json();

      assert.equal(response.status, status, JSON.stringify(body));
      return body;
    }

    async function account(email) {
      const password = 'Reliability-password-test-2026';
      const user = await json(await req('auth/register', 'POST', { email, password }), 201);
      const login = await req('auth/login', 'POST', { email, password });

      assert.equal(login.status, 200);
      return { user, cookie: login.headers.get('set-cookie').split(';')[0] };
    }

    async function stop(child) {
      if (child && child.exitCode === null) {
        const exited = once(child, 'exit');

        child.kill('SIGTERM');
        await exited;
      }
    }

    try {
      await control.query(`CREATE DATABASE "${name}"`);
      created = true;

      for (const file of ['migrate', 'seed'])
        execFileSync(process.execPath, ['dist/database/' + file + '.js'], {
          cwd: resolve(root, 'apps/api'),
          env,
          stdio: 'pipe',
        });

      db = new pg.Client({ ...settings, database: name });
      await db.connect();
      api = spawn(process.execPath, ['dist/main.js'], {
        cwd: resolve(root, 'apps/api'),
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      api.stdout.on('data', (b) => (logs += b));
      api.stderr.on('data', (b) => (logs += b));

      let ready = false;

      for (let i = 0; i < 100; i++) {
        if (api.exitCode !== null) throw Error(logs);

        try {
          if ((await req('health')).ok) {
            ready = true;
            break;
          }
        } catch {}

        await new Promise((r) => setTimeout(r, 100));
      }

      assert.ok(ready, logs);

      const operator = await account('reliability-admin@example.invalid'),
        buyer = await account('reliability-buyer@example.invalid');

      await db.query("UPDATE users SET role='ADMIN' WHERE id=$1", [operator.user.id]);

      await t.test(
        'allowed per-pharmacy quantities remain readable when the network total exceeds 32 bits',
        async () => {
          const productId = id(108),
            maximum = 2147483647;
          const original = (
            await db.query(
              'SELECT id,pharmacy_id,on_hand,reserved FROM stock_items WHERE product_id=$1',
              [productId],
            )
          ).rows;

          try {
            for (const pharmacyId of [id(21), id(22)]) {
              const row = (
                await json(
                  await req(
                    `admin/catalog/stock?pharmacyId=${pharmacyId}&productId=${productId}`,
                    'GET',
                    undefined,
                    operator,
                  ),
                )
              ).items[0];

              await json(
                await req(
                  'admin/catalog/stock/adjustments',
                  'POST',
                  {
                    productId,
                    pharmacyId,
                    expectedOnHand: row.onHand,
                    expectedReserved: row.reserved,
                    onHand: maximum,
                    reason: 'Перевірка граничного залишку',
                    requestId: crypto.randomUUID(),
                  },
                  operator,
                ),
              );
            }

            const catalog = await json(
              await req('products?q=' + encodeURIComponent('Бинт стерильний')),
            );
            const product = catalog.items.find((p) => p.id === productId);

            assert.ok(product, 'The product must remain visible in the catalog.');

            const third = (await json(await req('products/' + productId))).pharmacies.find(
              (p) => p.id === id(23),
            ).available;
            const expected =
              maximum * 2 -
              original
                .filter((r) => [id(21), id(22)].includes(r.pharmacy_id))
                .reduce((sum, r) => sum + r.reserved, 0) +
              third;

            assert.equal(product.available, expected);

            const draft = await json(
              await req('cart/preview', 'POST', { items: [{ productId, quantity: 1 }] }),
            );

            assert.equal(draft.items[0].available, expected);

            const saved = await json(
              await req('cart/items', 'POST', { productId, quantity: 1 }, buyer),
            );

            assert.equal(saved.items[0].available, expected);

            const filtered = await json(
              await req(
                'products?pharmacyId=' + id(21) + '&q=' + encodeURIComponent('Бинт стерильний'),
              ),
            );

            assert.equal(
              filtered.items[0].available,
              maximum - original.find((r) => r.pharmacy_id === id(21)).reserved,
            );
            await json(await req('cart', 'PUT', { revision: saved.revision, items: [] }, buyer));
          } finally {
            for (const row of original)
              await db.query('UPDATE stock_items SET on_hand=$2,reserved=$3 WHERE id=$1', [
                row.id,
                row.on_hand,
                row.reserved,
              ]);

            await db.query(
              'DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id=$1)',
              [buyer.user.id],
            );
            await db.query('UPDATE outbox_events SET processed_at=clock_timestamp()');
          }
        },
      );

      await t.test(
        'the nearest pharmacy must have the entire cart and valid paired coordinates',
        async () => {
          let cart = await json(await req('cart', 'GET', undefined, buyer));

          cart = await json(
            await req(
              'cart',
              'PUT',
              {
                revision: cart.revision,
                items: [
                  { productId: id(102), quantity: 2 },
                  { productId: id(104), quantity: 1 },
                ],
              },
              buyer,
            ),
          );

          try {
            const south = await json(
              await req(
                'orders/options',
                'POST',
                { revision: cart.revision, latitude: 49.815, longitude: 24.024 },
                buyer,
              ),
            );

            assert.equal(south.nearestPharmacyId, id(23));
            assert.equal(south.pharmacies[0].id, id(23));
            assert.equal(south.pharmacies[0].available, true);

            const unavailable = south.pharmacies.find((p) => p.id === id(22));

            assert.equal(unavailable.distanceKm, 0);
            assert.equal(unavailable.available, false);
            assert.equal(south.pharmacies.at(-1).id, id(22));
            assert.ok(unavailable.shortages.some((i) => i.name === 'Вітамін C'));

            const west = await json(
              await req(
                'orders/options',
                'POST',
                { revision: cart.revision, latitude: 49.831, longitude: 23.995 },
                buyer,
              ),
            );

            assert.equal(west.nearestPharmacyId, id(23));
            assert.equal(west.pharmacies[0].distanceKm, 0);

            const center = await json(
              await req(
                'orders/options',
                'POST',
                { revision: cart.revision, latitude: 49.8419, longitude: 24.0315 },
                buyer,
              ),
            );

            assert.equal(center.nearestPharmacyId, id(21));
            assert.equal(center.pharmacies[0].distanceKm, 0);

            const manual = await json(
              await req('orders/options', 'POST', { revision: cart.revision }, buyer),
            );

            assert.equal(manual.nearestPharmacyId, null);
            assert.ok(manual.pharmacies.every((p) => p.distanceKm === undefined));

            for (const location of [
              { latitude: 50 },
              { longitude: 24 },
              { latitude: 91, longitude: 24 },
              { latitude: 50, longitude: 181 },
              { latitude: '50', longitude: 24 },
              { latitude: null, longitude: null },
            ]) {
              await json(
                await req(
                  'orders/options',
                  'POST',
                  { revision: cart.revision, ...location },
                  buyer,
                ),
                400,
              );
            }

            cart = await json(
              await req(
                'cart',
                'PUT',
                { revision: cart.revision, items: [{ productId: id(102), quantity: 99 }] },
                buyer,
              ),
            );

            const missing = await json(
              await req(
                'orders/options',
                'POST',
                { revision: cart.revision, latitude: 49.831, longitude: 23.995 },
                buyer,
              ),
            );

            assert.equal(missing.nearestPharmacyId, null);
            assert.ok(missing.pharmacies.every((p) => !p.available));
          } finally {
            await db.query(
              'DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id=$1)',
              [buyer.user.id],
            );
          }
        },
      );

      await t.test(
        'notification delivery proceeds while checkout waits for inventory',
        async () => {
          const productId = id(102),
            pharmacyId = id(21);

          await json(
            await req('notifications/subscriptions', 'POST', { productId, pharmacyId }, buyer),
          );

          const cart = await json(
            await req('cart/items', 'POST', { productId, quantity: 1 }, buyer),
          );
          const quote = await json(
            await req(
              'orders/quote',
              'POST',
              { revision: cart.revision, pharmacyId, mode: 'PICKUP' },
              buyer,
            ),
          );
          const eventId = crypto.randomUUID();

          await db.query(
            "INSERT INTO outbox_events(id,type,dedupe_key,payload) VALUES ($1,'STOCK_AVAILABLE',$2,$3)",
            [eventId, 'reliability:' + eventId, { productId, pharmacyId }],
          );

          const blocker = new pg.Client({ ...settings, database: name });

          await blocker.connect();

          let placing,
            worker,
            workerDone,
            workerOutput = '',
            workerErrors = '';

          try {
            await blocker.query('BEGIN');
            await blocker.query(
              'SELECT id FROM stock_items WHERE product_id=$1 AND pharmacy_id=$2 FOR UPDATE',
              [productId, pharmacyId],
            );
            placing = req(
              'orders',
              'POST',
              {
                quoteId: quote.id,
                requestId: crypto.randomUUID(),
                contact: {
                  name: 'Одержувач Тест',
                  phone: '+380671234567',
                  email: buyer.user.email,
                },
              },
              buyer,
            );

            let waiting = false;

            for (let i = 0; i < 100; i++) {
              const [{ n }] = (
                await db.query(
                  "SELECT count(*)::integer n FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE 'SELECT product_id%FROM stock_items%'",
                  [name],
                )
              ).rows;

              if (n) {
                waiting = true;
                break;
              }

              await new Promise((r) => setTimeout(r, 10));
            }

            assert.ok(waiting, 'Checkout must actually be waiting for the inventory lock.');
            worker = spawn(process.execPath, ['dist/notifications/run.js'], {
              cwd: resolve(root, 'apps/api'),
              env,
              stdio: ['ignore', 'pipe', 'pipe'],
            });
            worker.stdout.on('data', (b) => (workerOutput += b));
            worker.stderr.on('data', (b) => (workerErrors += b));
            workerDone = once(worker, 'exit');

            // Keep inventory locked until notification delivery has completed independently.
            const [code] = await workerDone;

            assert.equal(code, 0, workerErrors);
            assert.equal(
              JSON.parse(workerOutput.trim()).processed,
              1,
              'Delivery must not wait on the customer row held by checkout.',
            );

            const [{ n }] = (
              await db.query(
                'SELECT count(*)::integer n FROM notifications WHERE user_id=$1 AND event_id=$2',
                [buyer.user.id, eventId],
              )
            ).rows;

            assert.equal(n, 1);
          } finally {
            await blocker.query('ROLLBACK');
            await blocker.end();

            if (worker) {
              await stop(worker);

              if (workerDone) await workerDone;
            }

            if (placing) await placing.catch(() => {});
          }

          const order = await json(await placing, 201);

          await json(await req('orders/' + order.id + '/cancel', 'POST', {}, buyer));
        },
      );

      await t.test(
        'a prolonged stock lock returns a retryable conflict and releases the transaction',
        async () => {
          const productId = id(102),
            pharmacyId = id(21);
          const row = (
            await json(
              await req(
                `admin/catalog/stock?pharmacyId=${pharmacyId}&productId=${productId}`,
                'GET',
                undefined,
                operator,
              ),
            )
          ).items[0];
          const change = {
            productId,
            pharmacyId,
            expectedOnHand: row.onHand,
            expectedReserved: row.reserved,
            onHand: row.onHand + 1,
            reason: 'Повторення після конфлікту',
            requestId: crypto.randomUUID(),
          };
          const blocker = new pg.Client({ ...settings, database: name });

          await blocker.connect();

          try {
            await blocker.query('BEGIN');
            await blocker.query(
              'SELECT id FROM stock_items WHERE product_id=$1 AND pharmacy_id=$2 FOR UPDATE',
              [productId, pharmacyId],
            );

            const conflict = await json(
              await req('admin/catalog/stock/adjustments', 'POST', change, operator),
              409,
            );

            assert.match(conflict.message, /повторіть дію/);

            // The failed adjustment held the actor's row. A successful profile edit proves rollback released it.
            const profile = await json(await req('account', 'GET', undefined, operator));

            await json(
              await req(
                'account',
                'PATCH',
                { name: 'Адміністратор перевірки', phone: '', revision: profile.revision },
                operator,
              ),
            );
            assert.equal(
              (
                await db.query(
                  'SELECT count(*)::integer n FROM admin_operations WHERE request_id=$1',
                  [change.requestId],
                )
              ).rows[0].n,
              0,
            );
          } finally {
            await blocker.query('ROLLBACK');
            await blocker.end();
          }

          await json(await req('admin/catalog/stock/adjustments', 'POST', change, operator));
          await json(await req('admin/catalog/stock/adjustments', 'POST', change, operator));
          assert.equal(
            (
              await db.query(
                'SELECT count(*)::integer n FROM stock_adjustments WHERE request_id=$1',
                [change.requestId],
              )
            ).rows[0].n,
            1,
          );
        },
      );
    } finally {
      await stop(api);

      if (db) await db.end();

      if (created) await control.query(`DROP DATABASE "${name}"`);

      await control.end();
    }
  },
);
