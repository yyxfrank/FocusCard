import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createDownloadHandler } from '../../supabase/functions/mistake-file-download/handler.mjs';
import { createReviewHandler } from '../../supabase/functions/mistake-review/handler.mjs';
import { createMistakeAIHandler } from '../../supabase/functions/mistake-ai/handler.mjs';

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
export async function startApp(t, { enabled = true, openAI } = {}) {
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
  // PGlite stands in for Vault's storage API. Hosted encryption uses the real extension.
  await db.exec(`
    create schema vault;
    create table vault.secrets (id uuid primary key default gen_random_uuid(), secret text not null);
    create view vault.decrypted_secrets as select id, secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(text) returns uuid language sql
      as 'insert into vault.secrets(secret) values ($1) returning id';
    create function vault.update_secret(uuid, text) returns void language sql
      as 'update vault.secrets set secret = $2 where id = $1';
  `);
  for (const name of (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(name, migrations), 'utf8');
    await db.exec(sql.replace('create extension if not exists supabase_vault with schema vault;', ''));
  }
  await db.exec(`insert into storage.buckets(id, file_size_limit, allowed_mime_types)
    values ('mistake-book', 31457280, array['image/png','image/jpeg','image/webp','application/pdf']);
    insert into mb_private.file_settings(quota_bytes, max_pending) values (125829120, 4)`);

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
  const objects = new Map();
  const withinAccount = (id, operation, work) => db.transaction(async tx => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('storage.test_operation', $2, true)", [id, operation]);
    return work(tx);
  });
  async function addAccount(name, { fresh = false, email = name + '@example.com', verified = true } = {}) {
    const id = crypto.randomUUID();
    await db.query('insert into auth.users values ($1, $2)', [id, { username: name }]);
    if (!fresh) await db.query("update tutorial_progress set status = 'dismissed' where user_id = $1", [id]);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const payload = Buffer.from(JSON.stringify({ sub: id, exp })).toString('base64url');
    const created = new Date().toISOString();
    const session = {
      user: { id, created_at: created, email, email_confirmed_at: verified ? created : null,
        user_metadata: { username: name } }, expires_at: exp,
      access_token: `e30.${payload}.e30`, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600,
    };
    accounts.set(name, session);
    return session;
  }

  async function openPage(path = '/', session = null, { expectedUnavailable = [], ...options } = {}) {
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
      if (message.text().includes('status of 503') && expectedUnavailable.some(path =>
        message.location().url.startsWith(project + path))) return;
      if (message.type() === 'error') errors.push(message.text() + ' ' + message.location().url);
    });
    t.after(() => assert.deepEqual(errors, []));
    await page.route('https://cdn.jsdelivr.net/**/katex.min.css', route =>
      route.fulfill({ path: fileURLToPath(new URL('node_modules/katex/dist/katex.min.css', web)) }));
    await page.routeWebSocket('wss://fixture.supabase.invalid/**', () => {});
    await page.route(project + '/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/auth/v1/signup') {
        const { email, data: { username } } = request.postDataJSON();
        const { user } = await addAccount(username, { email, fresh: true, verified: false });
        return route.fulfill({ json: { ...user, identities: [{ provider: 'email' }] } });
      }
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
      if (url.pathname === '/functions/v1/mistake-ai' && openAI) {
        const handler = createMistakeAIHandler({ url: project, publicKey: 'fixture', secretKey: 'sb_secret_fixture' },
          async (target, options) => {
            const address = new URL(target);
            const path = address.pathname;
            if (address.hostname === 'api.openai.com') return openAI(JSON.parse(options.body), options);
            if (path === '/auth/v1/user') return Response.json({ id: current.user.id, role: 'authenticated' });
            if (path.startsWith('/storage/')) {
              const bytes = objects.get(path.split('/mistake-book/')[1]);
              return bytes ? new Response(bytes) : new Response(null, { status: 404 });
            }
            const body = JSON.parse(options.body);
            try {
              if (path.endsWith('/mb_resolve_file_download')) {
                const { rows } = await withinAccount(current.user.id, '', tx =>
                  tx.query('select * from mb_resolve_file_download($1)', [body.p_id]));
                return Response.json(rows);
              }
              if (path.endsWith('/mb_ai_context')) {
                const { rows } = await withinAccount(current.user.id, '', tx =>
                  tx.query('select mb_ai_context($1,$2) as result', [body.p_record, body.p_occurrence]));
                return Response.json(rows[0].result);
              }
              assert.equal(path, '/rest/v1/rpc/mb_apply_ai_diagnosis');
              assert.equal(options.headers.apikey, 'sb_secret_fixture');
              const { rows } = await db.transaction(async tx => {
                await tx.exec('set local role service_role');
                return tx.query('select mb_apply_ai_diagnosis($1,$2,$3) as result', [body.p_owner, body.p_ticket, body.p_fields]);
              });
              return Response.json(rows[0].result);
            } catch (error) {
              if (!error.code) throw error;
              t.diagnostic(`Mistake AI RPC (${error.code}) ${error.message}`);
              return Response.json({ code: error.code }, { status: 400 });
            }
          });
        const result = await handler(new Request(url, {
          method: request.method(), headers: request.headers(), body: request.postData(),
        }));
        return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
      }
      if (url.pathname === '/functions/v1/mistake-review') {
        const handler = createReviewHandler({ url: project, publicKey: 'fixture', secretKey: 'sb_secret_fixture' },
          async (target, options) => {
            const path = new URL(target).pathname;
            if (path === '/auth/v1/user') return Response.json({ id: current.user.id, role: 'authenticated' });
            assert.equal(options.headers.apikey, 'sb_secret_fixture');
            const body = JSON.parse(options.body);
            try {
              const { rows } = await db.transaction(async tx => {
                await tx.exec('set local role service_role');
                if (path === '/rest/v1/rpc/mb_review_rating_state') {
                  return tx.query('select mb_review_rating_state($1,$2,$3,$4,$5) as result',
                    [body.p_owner, body.p_kind, body.p_target, body.p_session, body.p_request]);
                }
                assert.equal(path, '/rest/v1/rpc/mb_submit_review_rating');
                return tx.query('select mb_submit_review_rating($1,$2,$3,$4,$5) as result',
                  [body.p_owner, body.p_input, body.p_calculated_revision, body.p_interval_days, body.p_ease_factor]);
              });
              return Response.json(rows[0].result);
            } catch (error) {
              if (!error.code) throw error;
              t.diagnostic(`Review RPC (${error.code}) ${error.message}`);
              return Response.json({ code: error.code, message: error.message }, { status: 400 });
            }
          });
        const result = await handler(new Request(url, {
          method: request.method(), headers: request.headers(), body: request.postData(),
        }));
        return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
      }
      if (url.pathname.startsWith('/functions/v1/mistake-file-download/')) {
        const handler = createDownloadHandler({ url: project, publicKey: 'fixture', secretKey: 'sb_secret_fixture' },
          async (target, options) => {
            const path = new URL(target).pathname;
            if (path === '/auth/v1/user') return Response.json({ id: current.user.id, role: 'authenticated' });
            if (path === '/rest/v1/rpc/mb_resolve_file_download') {
              const { p_id } = JSON.parse(options.body);
              const { rows } = await withinAccount(current.user.id, '', tx =>
                tx.query('select * from mb_resolve_file_download($1)', [p_id]));
              return Response.json(rows);
            }
            const bytes = objects.get(path.split('/mistake-book/')[1]);
            return bytes ? new Response(bytes) : new Response(null, { status: 404 });
          });
        const result = await handler(new Request(url, { method: request.method(), headers: request.headers() }));
        return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers),
          body: Buffer.from(await result.arrayBuffer()) });
      }
      if (url.pathname.startsWith('/storage/v1/object/mistake-book') && request.method() === 'POST') {
        const key = url.pathname.split('/mistake-book/')[1];
        const form = await new Response(request.postDataBuffer(), {
          headers: { 'Content-Type': request.headers()['content-type'] },
        }).formData();
        const file = form.get('');
        assert.equal(request.headers()['x-upsert'], 'false');
        await withinAccount(current.user.id, 'object.upload', tx => tx.query(
          "insert into storage.objects(bucket_id,name,owner_id,metadata) values ('mistake-book',$1,$2,$3)",
          [key, current.user.id, { size: file.size, mimetype: file.type }]));
        objects.set(key, Buffer.from(await file.arrayBuffer()));
        return route.fulfill({ json: { Key: 'mistake-book/' + key } });
      }
      if (url.pathname === '/storage/v1/object/mistake-book' && request.method() === 'DELETE') {
        const { prefixes } = request.postDataJSON();
        const result = await withinAccount(current.user.id, 'object.delete_many', tx => tx.query(
          "delete from storage.objects where bucket_id = 'mistake-book' and name = any($1) returning name", [prefixes]));
        for (const { name } of result.rows) objects.delete(name);
        return route.fulfill({ json: result.rows });
      }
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
  async function openEmailLink(page, username, type) {
    const session = accounts.get(username);
    session.user.email_confirmed_at ??= new Date().toISOString();
    const fragment = new URLSearchParams({ type, access_token: session.access_token,
      refresh_token: session.refresh_token, token_type: session.token_type, expires_in: session.expires_in });
    const destination = type === 'email_change' ? 'email-change' : type;
    await page.goto(origin + '/?auth=' + destination + '#' + fragment);
  }

  return { db, signIn, addAccount, openPage, openEmailLink, shot };
}

// Only translate the HTTP calls used by this flow. The migrations handle all
// persistence, workflow, idempotency and ownership checks under authenticated.
function execute(tx, { pathname, searchParams: params }, body) {
  switch (pathname) {
    case '/rest/v1/rpc/get_account_ai_settings':
      return tx.query('select * from public.get_account_ai_settings($1)', [body.p_user_id]);
    case '/rest/v1/rpc/save_account_ai_provider':
      return tx.query('select public.save_account_ai_provider($1, $2, $3, $4, $5, $6) as scalar_result',
        [body.p_user_id, body.p_feature, body.p_provider, body.p_model, body.p_api_key, body.p_activate]);
    case '/rest/v1/rpc/mb_ai_context':
      return tx.query('select mb_ai_context($1,$2) as scalar_result', [body.p_record, body.p_occurrence]);
    case '/rest/v1/rpc/mb_review_history':
      return tx.query('select mb_review_history($1,$2,$3,$4,$5) as scalar_result',
        [body.p_kind, body.p_target, body.p_before_at, body.p_before_type, body.p_before_id]);
    case '/rest/v1/rpc/mb_review_evidence':
      return tx.query('select mb_review_evidence($1,$2) as scalar_result', [body.p_example_id, body.p_section]);
    case '/rest/v1/rpc/mb_review_queue':
      return tx.query('select mb_review_queue($1,$2,$3,$4,$5,$6,$7) as scalar_result',
        [body.p_kind, body.p_course, body.p_practice, body.p_session, body.p_text, body.p_after_due, body.p_after_target]);
    case '/rest/v1/rpc/mb_set_course_exam_date':
      return tx.query('select mb_set_course_exam_date($1,$2,$3) as scalar_result',
        [body.p_id, body.p_revision, body.p_exam_date]);
    case '/rest/v1/rpc/mb_record_diagnosis':
      return tx.query('select mb_record_diagnosis($1) as scalar_result', [body.p_record]);
    case '/rest/v1/rpc/mb_pattern_catalog':
      return tx.query('select mb_pattern_catalog() as scalar_result');
    case '/rest/v1/rpc/mb_save_pattern':
      return tx.query('select * from mb_save_pattern($1,$2,$3,$4,$5,$6)', [
        body.p_id, body.p_expected_revision, body.p_title, body.p_shared_cause, body.p_rule, body.p_retired,
      ]);
    case '/rest/v1/rpc/mb_search_pattern_evidence':
      return tx.query('select mb_search_pattern_evidence($1,$2,$3,$4) as scalar_result',
        [body.p_pattern, JSON.stringify(body.p_filters), body.p_before, body.p_before_id]);
    case '/rest/v1/rpc/mb_knowledge_gaps':
      return tx.query('select mb_knowledge_gaps($1) as scalar_result', [JSON.stringify(body.p_filters ?? {})]);
    case '/rest/v1/rpc/mb_search_knowledge_gap':
      return tx.query('select mb_search_knowledge_gap($1,$2,$3,$4) as scalar_result',
        [body.p_tag, JSON.stringify(body.p_filters ?? {}), body.p_before, body.p_before_id]);
    case '/rest/v1/rpc/mb_write_occurrence':
      return tx.query('select mb_write_occurrence($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as scalar_result', [
        body.p_record_id, body.p_record_revision, body.p_occurrence_id, body.p_occurrence_revision, body.p_request_id,
        body.p_action, JSON.stringify(body.p_fields), JSON.stringify(body.p_sources), body.p_pattern_id, body.p_pattern_title, body.p_reason,
      ]);
    case '/rest/v1/rpc/mb_reassign_occurrence_pattern':
      return tx.query('select * from mb_reassign_occurrence_pattern($1,$2,$3)',
        [body.p_occurrence_id, body.p_expected_revision, body.p_pattern_id]);
    case '/rest/v1/rpc/mb_create_and_reassign_occurrence_pattern':
      return tx.query('select * from mb_create_and_reassign_occurrence_pattern($1,$2,$3)',
        [body.p_occurrence_id, body.p_expected_revision, body.p_title]);
    case '/rest/v1/rpc/mb_void_occurrence_pattern':
      return tx.query('select * from mb_void_occurrence_pattern($1,$2)',
        [body.p_occurrence_id, body.p_expected_revision]);
    case '/rest/v1/rpc/mb_finish_record':
      return tx.query('select * from mb_finish_record($1,$2)', [body.p_id, body.p_revision]);
    case '/rest/v1/rpc/mb_library_catalog':
      return tx.query('select mb_library_catalog() as scalar_result');
    case '/rest/v1/rpc/mb_record_sources':
      return tx.query('select mb_record_sources($1) as scalar_result',
        [body.p_record]);
    case '/rest/v1/rpc/mb_document_mistakes':
      return tx.query('select mb_document_mistakes($1) as scalar_result',
        [body.p_document]);
    case '/rest/v1/rpc/mb_linkable_records':
      return tx.query('select mb_linkable_records($1, $2) as scalar_result',
        [body.p_document, body.p_text]);
    case '/rest/v1/rpc/mb_academic_context_options':
      return tx.query('select mb_academic_context_options() as scalar_result');
    case '/rest/v1/rpc/mb_save_record_academic_context':
      return tx.query('select * from mb_save_record_academic_context($1,$2,$3,$4,$5,$6)',
        [body.p_id, body.p_expected_revision, body.p_year_id, body.p_year_name, body.p_course_id, body.p_course_name]);
    case '/rest/v1/rpc/mb_batch_save_record_academic_context':
      return tx.query('select mb_batch_save_record_academic_context($1,$2,$3,$4,$5,$6,$7) as scalar_result',
        [JSON.stringify(body.p_records), body.p_change_year, body.p_year_id, body.p_year_name,
          body.p_change_course, body.p_course_id, body.p_course_name]);
    case '/rest/v1/rpc/mb_course_records':
      return tx.query('select mb_course_records($1) as scalar_result', [body.p_course]);
    case '/rest/v1/rpc/mb_save_library_folder':
      return tx.query('select mb_save_library_folder($1,$2,$3,$4,$5,$6) as scalar_result',
        [body.p_kind, body.p_id, body.p_parent, body.p_name, body.p_revision, body.p_archived]);
    case '/rest/v1/rpc/mb_delete_library_folder':
      return tx.query('select mb_delete_library_folder($1,$2,$3) as scalar_result',
        [body.p_kind, body.p_id, body.p_revision]);
    case '/rest/v1/rpc/mb_reserve_library_document':
      return tx.query('select mb_reserve_library_document($1,$2,$3,$4,$5,$6,$7) as scalar_result',
        [body.p_id, body.p_file, body.p_folder, body.p_title, body.p_kind, body.p_filename, body.p_bytes]);
    case '/rest/v1/rpc/mb_update_library_document':
      return tx.query('select mb_update_library_document($1,$2,$3,$4,$5,$6) as scalar_result',
        [body.p_id, body.p_revision, body.p_folder, body.p_title, body.p_kind, body.p_archived]);
    case '/rest/v1/rpc/mb_reserve_file':
      return tx.query('select * from mb_reserve_file($1,$2,$3,$4)',
        [body.p_id, body.p_purpose, body.p_media_type, body.p_expected_bytes]);
    case '/rest/v1/rpc/mb_set_record_course':
      return tx.query('select * from mb_set_record_course($1,$2,$3)',
        [body.p_id, body.p_revision, body.p_course]);
    case '/rest/v1/rpc/mb_save_record_document':
      return tx.query('select mb_save_record_document($1,$2,$3,$4,$5,$6,$7,$8) as scalar_result',
        [body.p_id, body.p_record, body.p_document, body.p_page, body.p_question, body.p_note, body.p_revision, body.p_cross_course]);
    case '/rest/v1/rpc/mb_delete_record_document':
      return tx.query('select mb_delete_record_document($1,$2,$3) as scalar_result',
        [body.p_id, body.p_record, body.p_revision]);
    case '/rest/v1/rpc/mb_save_source_conflict':
      return tx.query('select mb_save_source_conflict($1,$2,$3,$4,$5,$6) as scalar_result',
        [body.p_id, body.p_record, body.p_first, body.p_second, body.p_note, body.p_remove]);
    case '/rest/v1/mb_files':
      return tx.query('select * from mb_files where id = $1', [params.get('id').slice(3)]);
    case '/rest/v1/rpc/mb_record_attachments':
      return tx.query('select * from mb_record_attachments($1)', [body.p_record_id]);
    case '/rest/v1/rpc/mb_deleted_record_files':
      return tx.query('select * from mb_deleted_record_files()');
    case '/rest/v1/rpc/mb_delete_record':
      return tx.query('select mb_delete_record($1,$2) as scalar_result', [body.p_id, body.p_expected_revision]);
    case '/rest/v1/rpc/mb_cancel_image_intent':
      return tx.query('select mb_cancel_image_intent($1) as scalar_result', [body.p_id]);
    case '/rest/v1/rpc/mb_create_image_capture':
      return tx.query('select * from mb_create_image_capture($1,$2,$3)', [body.p_id, JSON.stringify(body.p_images), body.p_captured_text]);
    case '/rest/v1/rpc/mb_edit_record_image':
      return tx.query('select * from mb_edit_record_image($1,$2,$3,$4)',
        [body.p_id, body.p_role, body.p_neighbor, body.p_direction]);
    case '/rest/v1/rpc/mb_move_record_image':
      return tx.query('select * from mb_move_record_image($1,$2,$3)', [body.p_id, body.p_target, body.p_after]);
    case '/rest/v1/rpc/mb_renew_record_image_reservation':
      return tx.query('select * from mb_renew_record_image_reservation($1)', [body.p_id]);
    case '/rest/v1/rpc/mb_reserve_record_attachment':
      if (Object.hasOwn(body, 'p_attachment_role')) {
        return tx.query('select * from mb_reserve_record_attachment($1,$2,$3,$4,$5,$6)',
          [body.p_id, body.p_record_id, body.p_original_filename, body.p_media_type, body.p_expected_bytes, body.p_attachment_role]);
      }
      return tx.query('select * from mb_reserve_record_attachment($1,$2,$3,$4,$5)',
        [body.p_id, body.p_record_id, body.p_original_filename, body.p_media_type, body.p_expected_bytes]);
    case '/rest/v1/rpc/mb_finalize_file':
      return tx.query('select * from mb_finalize_file($1)', [body.p_id]);
    case '/rest/v1/rpc/mb_begin_file_delete':
      return tx.query('select * from mb_begin_file_delete($1)', [body.p_id]);
    case '/rest/v1/rpc/mb_finish_file_delete':
      return tx.query('select * from mb_finish_file_delete($1)', [body.p_id]);
    case '/rest/v1/tutorial_progress': {
      const match = [params.get('user_id').slice(3), Number(params.get('tutorial_version').slice(3))];
      return body
        ? tx.query('update tutorial_progress set status = $3 where user_id = $1 and tutorial_version = $2 returning status',
          [...match, body.status])
        : tx.query('select status from tutorial_progress where user_id = $1 and tutorial_version = $2', match);
    }
    case '/rest/v1/decks':
      if (body?.name && !params.has('id')) return tx.query('insert into decks(name, daily_review_limit) values ($1, $2) returning *',
        [body.name, body.daily_review_limit]);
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
    case '/rest/v1/rpc/mb_capture_with_evidence':
      return tx.query('select * from mb_capture_with_evidence($1,$2,$3,$4,$5)',
        [body.p_id, body.p_captured_text, JSON.stringify(body.p_images), body.p_original_work_md, body.p_corrected_solution_md]);
    case '/rest/v1/rpc/mb_save_record_draft':
      if (Object.hasOwn(body, 'p_original_work_md')) {
        return tx.query('select * from mb_save_record_draft($1,$2,$3,$4,$5,$6)',
          [body.p_id, body.p_expected_revision, body.p_question_source, body.p_question_md,
            body.p_corrected_solution_md, body.p_original_work_md]);
      }
      return tx.query('select * from mb_save_record_draft($1, $2, $3, $4, $5)', [
        body.p_id, body.p_expected_revision, body.p_question_source,
        body.p_question_md, body.p_corrected_solution_md,
      ]);
    case '/rest/v1/rpc/mb_save_record_classification':
      return tx.query('select * from mb_save_record_classification($1, $2, $3, $4, $5, $6)', [
        body.p_id, body.p_expected_revision, body.p_kind,
        body.p_subject_id, body.p_topic_id, body.p_tags,
      ]);
    case '/rest/v1/rpc/mb_search_records':
      assert.ok(Array.isArray(body.p_subjects) && Array.isArray(body.p_topics), 'Search RPC requires both legacy filter arguments');
      assert.ok(Array.isArray(body.p_categories), 'Search RPC requires occurrence categories');
      return tx.query('select mb_search_records($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as scalar_result', [
        body.p_archived, body.p_text, body.p_from, body.p_until, body.p_subjects,
        body.p_topics, body.p_kinds, body.p_categories, body.p_tags, body.p_before, body.p_before_id,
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
