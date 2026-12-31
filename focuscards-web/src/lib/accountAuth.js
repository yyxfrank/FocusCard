export const MIN_PASSWORD_LENGTH = 6;
export const RESEND_DELAY = 60_000;

export function authRedirect(kind, location = window.location) {
  const url = new URL(location.origin);
  url.pathname = location.pathname;
  url.searchParams.set('auth', kind);
  return url.href;
}

export function readAuthCallback(href) {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const get = key => hash.get(key) ?? url.searchParams.get(key);
  const type = get('type');
  const errorCode = get('error_code');
  const failed = Boolean(errorCode || get('error') || get('error_description'));
  const awaitingOtherEmail = get('message') ===
    'Confirmation link accepted. Please proceed to confirm link sent to the other email';
  const hasSession = Boolean(get('access_token') && get('refresh_token'));
  const destination = url.searchParams.get('auth');
  const kind = type === 'email_change' || awaitingOtherEmail ? 'email-change'
    : type === 'signup' || type === 'recovery' ? type : hasSession
      ? (type === 'email' && destination === 'signup' ? 'signup' : null)
      : destination;
  if (!kind && !failed && !hasSession && !get('code')) return null;
  return { kind, hasSession, failed, awaitingOtherEmail, errorCode };
}

export function authCallbackStatus(callback, session, error) {
  if (callback.failed || error) return 'invalid';
  if (callback.awaitingOtherEmail) return 'email-change-pending';
  if (!callback.hasSession || !session?.user.email_confirmed_at) return 'invalid';
  return callback.kind ?? 'signed-in';
}

export function clearAuthCallback() {
  const url = new URL(window.location.href);
  for (const key of ['auth', 'type', 'code', 'error', 'error_code', 'error_description',
    'message', 'sb', 'access_token', 'refresh_token', 'expires_in', 'expires_at',
    'token_type', 'provider_token', 'provider_refresh_token']) url.searchParams.delete(key);
  url.hash = '';
  window.history.replaceState(window.history.state, '', url);
}

export function isDuplicateEmail(error) {
  return ['user_already_exists', 'email_exists'].includes(error?.code);
}

export function signupNotice(data, error) {
  if (isDuplicateEmail(error) || (!error && Array.isArray(data?.user?.identities) && !data.user.identities.length)) {
    return 'This email may already be registered. Please sign in or reset your password.';
  }
  if (error) return null;
  return 'If verification is needed, check your inbox. You can resend the verification email below.';
}

export function authErrorMessage(error, fallback) {
  if (isDuplicateEmail(error)) return 'This email address cannot be used. Choose a different address.';
  switch (error?.code) {
    case 'email_address_invalid':
      return 'Enter a valid email address.';
    case 'weak_password':
      return 'This password does not meet the security requirements. Try a stronger password.';
    case 'same_password':
      return 'Choose a password different from your current password.';
    case 'reauthentication_not_valid':
      return 'The verification code is invalid or expired. Request a new code and try again.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Too many requests. Wait before trying again.';
    default:
      return fallback;
  }
}
