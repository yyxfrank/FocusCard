import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const { chromium } = createRequire(import.meta.url)('playwright');
const web = new URL('../../focuscards-web/', import.meta.url);
const { createServer } = createRequire(web)('vite');
const project = 'https://fixture.supabase.invalid';
const migrations = new URL('../../supabase/migrations/', import.meta.url);

async function temporaryScreenshots(t) {
  if (process.env.FOCUSCARDS_TEST_SCREENSHOTS !== '1') return async () => {};
  const root = fileURLToPath(new URL('../../screenshots/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, 'playwright-'));
  const files = new Set();
  t.after(async () => {
    await Promise.all([...files].map(path => rm(path, { force: true })));
    await rmdir(dir);
    t.diagnostic(`Cleaned up ${files.size} temporary screenshots`);
  });
  return async (page, name) => {
    assert.match(name, /^[a-z0-9-]+$/i);
    const path = join(dir, name + '.png');
    files.add(path);
    await page.screenshot({ path, animations: 'disabled' });
  };
}

export async function startApp(t, { enabled = true } = {}) {
  const shot = await temporaryScreenshots(t);
  const db = new PGlite();
  let browser, server;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    await db.close();
  });
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as
      'select current_setting(''request.jwt.claim.sub'', true)::uuid';
    grant usage on schema auth to authenticated;
  `);
  await db.exec(await readFile(new URL('../storage-fixture.sql', import.meta.url), 'utf8'));
  for (const name of (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(name, migrations), 'utf8'));
  }

  server = await createServer({
    root: fileURLToPath(web), envDir: false, server: { host: '127.0.0.1', port: 0 },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(project),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': '"fixture"',
      'import.meta.env.VITE_MISTAKE_BOOK_ENABLED': JSON.stringify(String(enabled)),
    },
  });
  await server.listen();
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL });
  const origin = new URL(server.resolvedUrls.local[0]).origin;

  const accounts = new Map();
  async function addAccount(name) {
    const id = crypto.randomUUID();
    await db.query('insert into auth.users values ($1, $2)', [id, { username: name }]);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const payload = Buffer.from(JSON.stringify({ sub: id, exp })).toString('base64url');
    const session = {
      user: { id, created_at: new Date().toISOString(), email: name + '@example.com', user_metadata: { username: name } }, expires_at: exp,
      access_token: `e30.${payload}.e30`, refresh_token: 'fixture',
    };
    accounts.set(name, session);
    return session;
  }

  async function openPage(path = '/', session = null, options = {}) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US',
      ...options,
      storageState: session && { cookies: [], origins: [{ origin, localStorage: [
        { name: 'sb-fixture-auth-token', value: JSON.stringify(session) },
      ] }] } });
    page.setDefaultTimeout(10000);
    const errors = [];
    const expectedConflicts = new Set();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.text().includes('status of 400') && expectedConflicts.delete(message.location().url)) return;
      if (message.type() === 'error') errors.push(message.text() + ' ' + message.location().url);
    });
    t.after(() => assert.deepEqual(errors, []));
    await page.route('https://cdn.jsdelivr.net/**/katex.min.css', route =>
      route.fulfill({ path: fileURLToPath(new URL('node_modules/katex/dist/katex.min.css', web)) }));
    await page.routeWebSocket('wss://fixture.supabase.invalid/**', () => {});
    await page.route(project + '/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204 });
      if (url.pathname === '/functions/v1/username-login') {
        const login = accounts.get(request.postDataJSON().username);
        assert.ok(login);
        return route.fulfill({ json: { access_token: login.access_token, refresh_token: login.refresh_token } });
      }
      const token = request.headers().authorization?.replace('Bearer ', '');
      const current = [...accounts.values()].find(account => account.access_token === token);
      assert.ok(current, 'Expected an authenticated fixture session');
      if (url.pathname === '/auth/v1/user') return route.fulfill({ json: current.user });
      const result = await db.transaction(async tx => {
        await tx.exec('set local role authenticated');
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [current.user.id]);
        return execute(tx, url, request.postDataJSON());
      }).catch(error => {
        if (!error.code) throw error;
        return { error };
      });
      if (result.error) {
        const { code, message } = result.error;
        if (code === 'P0001' && message === 'Record revision conflict') expectedConflicts.add(request.url());
        return route.fulfill({ status: 400, json: { code, message } });
      }
      const { rows } = result;
      if (rows[0] && Object.hasOwn(rows[0], 'scalar_result')) return route.fulfill({ json: rows[0].scalar_result });
      const single = request.headers().accept?.includes('object+json');
      const fields = url.searchParams.get('select')?.split(',');
      const data = fields && !fields.includes('*')
        ? rows.map(row => Object.fromEntries(fields.map(key => [key, row[key]])))
        : rows;
      await route.fulfill({ json: single ? data[0] : data, headers: {
        'access-control-expose-headers': 'content-range',
        'content-range': `*/${rows[0]?.total ?? rows.length}`,
      } });
    });
    await page.goto(new URL(path, origin).href, { timeout: 30000 });
    return page;
  }
  const signIn = async name => openPage('/', await addAccount(name));
  return { db, signIn, addAccount, openPage, shot };
}

// Only translate the HTTP calls used by this flow. The migrations handle all
// persistence, workflow, idempotency and ownership checks under authenticated.
function execute(tx, { pathname, searchParams: params }, body) {
  switch (pathname) {
    case '/rest/v1/decks':
      if (!params.has('id')) return tx.query('select * from decks');
      return body
        ? tx.query('update decks set daily_review_limit = $1 where id = $2 returning id',
          [body.daily_review_limit, params.get('id').slice(3)])
        : tx.query('select * from decks where id = $1', [params.get('id').slice(3)]);
    case '/rest/v1/check_ins': return body
      ? tx.query('insert into check_ins(check_in_date) values ($1) on conflict (user_id, check_in_date) do nothing',
        [body.check_in_date])
      : tx.query('select check_in_date from check_ins');
    case '/rest/v1/cards':
      if (body) return tx.query('insert into cards(deck_id, front, back) values ($1, $2, $3) returning *',
        [body.deck_id, body.front, body.back]);
      return tx.query(`select * from cards where deck_id = $1
        and ($2::timestamptz is null or next_review <= $2) order by next_review limit $3`,
      [params.get('deck_id').slice(3), params.get('next_review')?.slice(4) ?? null, params.get('limit')]);
    case '/rest/v1/rpc/record_review':
      return tx.query('select * from record_review($1, $2, $3, $4)',
        [body.p_card_id, body.p_interval_days, body.p_ease_factor, body.p_next_review]);
    case '/rest/v1/rpc/get_account_overview':
      return tx.query('select get_account_overview($1) as scalar_result', [body.p_tomorrow_end]);
    case '/rest/v1/rpc/get_daily_review_count':
      return tx.query('select get_daily_review_count($1) as scalar_result', [body.p_deck_id]);
    case '/rest/v1/rpc/get_due_counts':
      return tx.query('select * from get_due_counts()');
    case '/rest/v1/rpc/mb_dashboard_counts':
      return tx.query('select mb_dashboard_counts() as scalar_result');
    case '/rest/v1/rpc/mb_create_record':
      return tx.query('select * from mb_create_record($1, $2)', [body.p_id, body.p_captured_text]);
    case '/rest/v1/rpc/mb_save_record_draft':
      return tx.query('select * from mb_save_record_draft($1, $2, $3, $4, $5, $6)', [
        body.p_id, body.p_expected_revision, body.p_question_source,
        body.p_question_md, body.p_original_reasoning_md, body.p_corrected_solution_md,
      ]);
    case '/rest/v1/rpc/mb_save_record_classification':
      return tx.query('select * from mb_save_record_classification($1, $2, $3, $4, $5, $6, $7)', [
        body.p_id, body.p_expected_revision, body.p_kind, body.p_initial_error_type,
        body.p_subject_id, body.p_topic_id, body.p_tags,
      ]);
    case '/rest/v1/rpc/mb_search_records':
      return tx.query('select mb_search_records($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as scalar_result', [
        body.p_archived, body.p_text, body.p_from, body.p_until, body.p_subjects,
        body.p_topics, body.p_kinds, body.p_error_types, body.p_tags, body.p_before, body.p_before_id,
      ]);
    case '/rest/v1/rpc/mb_batch_classify_records':
      return tx.query('select mb_batch_classify_records($1,$2) as scalar_result',
        [JSON.stringify(body.p_records), JSON.stringify(body.p_changes)]);
    case '/rest/v1/rpc/mb_batch_set_record_archived':
      return tx.query('select mb_batch_set_record_archived($1,$2) as scalar_result',
        [JSON.stringify(body.p_records), body.p_archived]);
    case '/rest/v1/rpc/mb_set_record_archived':
      return tx.query('select * from mb_set_record_archived($1,$2,$3)',
        [body.p_id, body.p_expected_revision, body.p_archived]);
    case '/rest/v1/mb_subjects':
      return body
        ? tx.query('insert into mb_subjects(name) values ($1) returning *', [body.name])
        : tx.query('select * from mb_subjects where user_id = $1 order by name, id', [params.get('user_id').slice(3)]);
    case '/rest/v1/mb_topics':
      return body
        ? tx.query('insert into mb_topics(name, subject_id) values ($1, $2) returning *', [body.name, body.subject_id])
        : tx.query('select * from mb_topics where user_id = $1 order by name, id', [params.get('user_id').slice(3)]);
    case '/rest/v1/mb_records': {
      assert.equal(params.get('published_at'), 'not.is.null');
      if (params.get('select') === 'tags') return tx.query(`select tags from mb_records
        where user_id = $1 and published_at is not null and cardinality(tags) > 0 order by id
        offset $2 limit $3`,
      [params.get('user_id').slice(3), params.get('offset') || 0, params.get('limit') || 500]);
      if (params.has('id')) return tx.query(`select * from mb_records
        where id = $1 and user_id = $2 and published_at is not null`,
      [params.get('id').slice(3), params.get('user_id').slice(3)]);
      assert.equal(params.get('archived_at'), 'is.null');
      assert.equal(params.get('order'), 'captured_at.desc,id.desc');
      const cursor = params.get('or')?.match(/^\(captured_at\.lt\.([^,]+),and\(captured_at\.eq\.\1,id\.lt\.([\da-f-]+)\)\)$/);
      if (params.has('or')) assert.ok(cursor, 'Invalid timestamp and ID cursor');
      return tx.query(`select *, count(*) over() as total from mb_records
        where ($1::text is null or workflow = $1) and published_at is not null and archived_at is null
        and ($5::uuid is null or user_id = $5)
        and ($2::timestamptz is null or (captured_at, id) < ($2, $3::uuid))
        order by captured_at desc, id desc limit $4`,
      [params.get('workflow')?.slice(3) ?? null, cursor?.[1] ?? null, cursor?.[2] ?? null,
        params.get('limit'), params.get('user_id')?.slice(3) ?? null]);
    }
    default: throw new Error('Unexpected request to ' + pathname);
  }
}
