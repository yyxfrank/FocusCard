import assert from 'node:assert/strict';
import test from 'node:test';
import { authCallbackStatus, authErrorMessage, authRedirect, readAuthCallback, signupNotice }
  from '../focuscards-web/src/lib/accountAuth.js';

const web = 'https://staging.example.test/focuscards/';
const verified = { user: { email_confirmed_at: '2026-12-31T00:00:00Z' } };
const status = (suffix, session, error) => authCallbackStatus(readAuthCallback(web + suffix), session, error);

test('email requests use the current deployment and existing entry page', () => {
  const location = new URL(web + '?view=profile#old');
  for (const kind of ['signup', 'email-change', 'recovery']) {
    assert.equal(authRedirect(kind, location), web + '?auth=' + kind);
  }
  assert.equal(readAuthCallback(web + '?view=profile'), null);
});

test('registration distinguishes documented duplicate signals from ambiguous signup results', () => {
  const duplicate = signupNotice({ user: { identities: [] } });
  assert.match(duplicate, /may already be registered/);
  assert.equal(signupNotice(null, { code: 'user_already_exists' }), duplicate);
  assert.equal(signupNotice(null, { code: 'email_exists' }), duplicate);
  const unconfirmed = signupNotice({ user: { identities: [{ provider: 'email' }] } });
  assert.match(unconfirmed, /resend the verification email/);
  assert.equal(signupNotice({ user: {} }), unconfirmed);
  assert.equal(signupNotice(null, { code: 'weak_password' }), null);
});

test('valid signup, email change and recovery callbacks use the SDK session', () => {
  const tokens = '#access_token=test&refresh_token=test&type=';
  assert.equal(status('?auth=signup' + tokens + 'signup', verified), 'signup');
  assert.equal(status('?auth=email-change' + tokens + 'email_change', verified), 'email-change');
  assert.equal(status('?auth=recovery' + tokens + 'recovery', verified), 'recovery');
  assert.equal(status(tokens + 'recovery', verified), 'recovery');
  assert.equal(status('?auth=recovery' + tokens + 'signup', verified), 'signup');
  assert.equal(status('?auth=recovery' + tokens + 'magiclink', verified), 'signed-in');
  assert.equal(status(tokens + 'recovery', { user: {} }), 'invalid');
});

test('a missing or invalid callback cannot use a preexisting session to authorize reset', () => {
  assert.equal(status('?auth=recovery', verified), 'invalid');
  assert.equal(status('?auth=recovery#error_code=otp_expired&error=access_denied', verified), 'invalid');
  assert.equal(status('?auth=recovery#access_token=test&refresh_token=test&type=recovery', verified, new Error()), 'invalid');
});

test('the first secure email confirmation keeps the change pending without a new session', () => {
  const partial = 'Confirmation link accepted. Please proceed to confirm link sent to the other email';
  assert.equal(status('?auth=email-change#message=' + encodeURIComponent(partial), verified), 'email-change-pending');
  assert.equal(status('#message=' + encodeURIComponent(partial), null), 'email-change-pending');
  assert.match(authErrorMessage({ code: 'email_exists' }), /address cannot be used/);
});
