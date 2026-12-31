import assert from 'node:assert/strict';
import test from 'node:test';
import { startApp } from './mistake-fixture.mjs';

test('Chinese sign-in keeps the loading translation and button arrow', async t => {
  const { addAccount, openPage } = await startApp(t, { enabled: false });
  await addAccount('auth_check');
  const page = await openPage('/', null, { locale: 'zh-CN' });
  const login = page.locator('.auth-form button[type="submit"]');
  await page.getByRole('button', { name: '新用户？创建账号' }).click();
  await page.getByText('用户名须为 3-32 个字符，只能包含英文字母、数字或下划线，不区分大小写。', { exact: true }).waitFor();
  await page.locator('.language-switch').selectOption('en');
  await page.getByText('3-32 letters, digits or underscores. Usernames ignore capitalization.', { exact: true }).waitFor();
  await page.locator('.language-switch').selectOption('zh-CN');
  await page.getByRole('button', { name: '已有账号？登录' }).click();
  const { promise, resolve } = Promise.withResolvers();
  try {
    await page.route('https://fixture.supabase.invalid/functions/v1/username-login', async route => {
      await promise;
      await route.fallback();
    });
    await page.locator('input[name="username"]').fill('auth_check');
    await page.locator('input[name="password"]').fill('test-password-1');
    await login.click();
    await page.getByRole('button', { name: '请稍候…', exact: true }).waitFor();
    assert.equal(await login.isDisabled(), true);
    assert.equal(await login.locator('[aria-hidden="true"]').textContent(), '→');
  } finally {
    resolve();
  }
  await page.locator('.account-identity').getByText('auth_check@example.com').waitFor();
});

test('duplicate signup offers sign-in, recovery and a rate-limited resend', async t => {
  const { openPage } = await startApp(t, { enabled: false });
  const page = await openPage();
  const button = name => page.getByRole('button', { name, exact: true });
  let resent = 0;
  await page.route('https://fixture.supabase.invalid/auth/v1/signup**', async route => {
    const { email } = route.request().postDataJSON();
    const identities = email === 'confirmed@example.test' ? [] : [{ provider: 'email' }];
    await route.fulfill({ json: { id: crypto.randomUUID(), email, identities } });
  });
  await page.route('https://fixture.supabase.invalid/auth/v1/resend**', async route => {
    const { email, type } = route.request().postDataJSON();
    assert.equal(email, 'pending@example.test');
    assert.equal(type, 'signup');
    assert.equal(new URL(route.request().url()).searchParams.has('redirect_to'), true);
    resent++;
    await route.fulfill({ json: {} });
  });
  async function register(email) {
    await button('New here? Create an account').click();
    await page.getByLabel('Username').fill('duplicate_check');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('test-password-1');
    await button('Create account').click();
    await page.getByRole('heading', { name: 'Verify your email' }).waitFor();
  }
  await register('confirmed@example.test');
  await page.getByText('This email may already be registered. Please sign in or reset your password.').waitFor();
  assert.equal(await button('Forgot password?').isVisible(), true);
  await button('Sign in').click();
  await page.clock.install();
  await register('pending@example.test');
  await page.getByText('If verification is needed, check your inbox. You can resend the verification email below.').waitFor();
  assert.equal(await page.getByRole('button', { name: /Resend in/ }).isDisabled(), true);
  await page.clock.fastForward(61_000);
  await button('Resend verification email').click();
  await page.getByText('If verification is still needed, check your inbox for a verification email.').waitFor();
  assert.equal(resent, 1);
  assert.equal(await page.getByRole('button', { name: /Resend in/ }).isDisabled(), true);
});

test('email changes and recovery keep the existing account and use the configured callbacks', async t => {
  const { db, addAccount, openPage, openEmailLink } = await startApp(t, { enabled: false });
  const account = await addAccount('auth_check');
  const oldEmail = account.user.email;
  const newEmail = 'updated@example.test';
  await db.query('insert into decks(name, user_id) values ($1, $2)', ['Owned deck', account.user.id]);
  const page = await openPage('/?view=profile', account);
  const button = name => page.getByRole('button', { name, exact: true });
  const workspaceEmail = email => page.locator('.account-identity').getByText(email, { exact: true }).waitFor();
  const status = message => page.getByRole('status').getByText(message, { exact: true }).waitFor();
  const passwordRequests = [];
  await page.route('https://fixture.supabase.invalid/auth/v1/user**', async route => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const body = route.request().postDataJSON();
    if (body.email) {
      assert.equal(body.email, newEmail);
      const redirect = new URL(route.request().url()).searchParams.get('redirect_to');
      assert.equal(new URL(redirect).searchParams.get('auth'), 'email-change');
      account.user.new_email = body.email;
    } else {
      assert.equal(body.email, undefined);
      passwordRequests.push(body.password);
    }
    await route.fulfill({ json: account.user });
  });
  await button('Account').click();
  await button('Change email').click();
  await page.getByLabel('New email address', { exact: true }).fill(newEmail);
  await page.getByLabel('Confirm new email address').fill(newEmail);
  await button('Send confirmation links').click();
  await page.getByText('Awaiting confirmation for ' + newEmail + '.', { exact: false }).waitFor();
  await workspaceEmail(oldEmail);
  const origin = new URL(page.url()).origin;
  await page.goto(origin + '/?auth=email-change#message=' + encodeURIComponent(
    'Confirmation link accepted. Please proceed to confirm link sent to the other email'));
  await status('One link was accepted. Confirm the link sent to your other inbox.');
  await workspaceEmail(oldEmail);

  account.user.email = account.user.new_email;
  delete account.user.new_email;
  await openEmailLink(page, 'auth_check', 'email_change');
  await workspaceEmail(newEmail);
  await status('Your email address has been changed.');
  await button('Change password').click();
  await page.getByLabel('New password', { exact: true }).fill('first-password-1');
  await page.getByLabel('Confirm new password').fill('first-password-2');
  await button('Save password').click();
  await status('The passwords do not match.');
  await page.getByLabel('Confirm new password').fill('first-password-1');
  await button('Save password').click();
  await status('Your password has been updated.');
  await workspaceEmail(newEmail);
  await button('Flashcard Profile').click();
  await page.getByText('Owned deck', { exact: true }).waitFor();

  await page.goto(origin + '/?auth=recovery#error_code=otp_expired&error=access_denied');
  await page.getByRole('heading', { name: 'Email link unavailable' }).waitFor();
  assert.equal(await page.getByLabel('New password', { exact: true }).count(), 0);
  await button('Continue to workspace').click();
  await workspaceEmail(newEmail);
  await button('Sign out').click();
  await page.route('https://fixture.supabase.invalid/auth/v1/recover**', async route => {
    assert.equal(route.request().postDataJSON().email, newEmail);
    const redirect = new URL(route.request().url()).searchParams.get('redirect_to');
    assert.equal(redirect, origin + '/?auth=recovery');
    await route.fulfill({ json: {} });
  });
  await button('Forgot password?').click();
  await page.getByLabel('Email').fill(newEmail);
  await button('Send reset email').click();
  await status('If an account exists with this email, a password reset email has been sent. Please check your inbox.');
  await openEmailLink(page, 'auth_check', 'recovery');
  await page.getByRole('heading', { name: 'Choose a new password' }).waitFor();
  assert.equal(await page.locator('.app-shell').count(), 0);
  assert.equal(new URL(page.url()).hash, '');
  await page.reload();
  await page.getByLabel('New password', { exact: true }).fill('second-password-2');
  await page.getByLabel('Confirm new password').fill('second-password-2');
  await button('Reset password').click();
  await status('Your password has been updated.');
  await workspaceEmail(newEmail);
  assert.deepEqual(passwordRequests, ['first-password-1', 'second-password-2']);
});
