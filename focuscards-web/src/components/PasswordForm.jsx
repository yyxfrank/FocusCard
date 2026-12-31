import { useState } from 'react';
import { MIN_PASSWORD_LENGTH, RESEND_DELAY, authErrorMessage } from '../lib/accountAuth.js';
import { supabase } from '../lib/supabase.js';
import { useTranslation } from '../locale/languageContext.js';

export default function PasswordForm({ recovery = false, onSuccess, onCancel }) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [needsCurrent, setNeedsCurrent] = useState(false);
  const [resendAfter, setResendAfter] = useState(0);
  const inputType = visible ? 'text' : 'password';

  async function sendCode() {
    if (Date.now() < resendAfter) {
      setMessage('Wait one minute before requesting another code.');
      return;
    }
    setBusy(true);
    setResendAfter(Date.now() + RESEND_DELAY);
    try {
      const { error } = await supabase.auth.reauthenticate();
      setMessage(error ? authErrorMessage(error, 'Could not send a verification code. Try again.')
        : 'Check your email for a verification code.');
    } catch {
      setMessage('Could not send a verification code. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get('password');
    if (password !== form.get('confirmation')) {
      setMessage('The passwords do not match.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const updates = { password };
      if (needsCode) updates.nonce = form.get('nonce').trim();
      if (needsCurrent) updates.current_password = form.get('currentPassword');
      const { error } = await supabase.auth.updateUser(updates);
      if (!error) {
        onSuccess();
      } else if (error.code === 'reauthentication_needed') {
        setNeedsCode(true);
        setMessage('Request an email verification code to change your password.');
      } else if (!recovery && ['current_password_required', 'current_password_mismatch'].includes(error.code)) {
        setNeedsCurrent(true);
        setMessage('Enter your current password and try again.');
      } else {
        setMessage(authErrorMessage(error, 'Could not update your password. Try again.'));
      }
    } catch {
      setMessage('Could not update your password. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <form className={recovery ? 'auth-form' : 'profile-auth-form'} onSubmit={submit}>
    {needsCurrent && <label>{t('Current password')}
      <input className="block w-full" type={inputType} name="currentPassword" autoComplete="current-password" required disabled={busy} />
    </label>}
    <label>{t('New password')}
      <input className="block w-full" type={inputType} name="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required disabled={busy} />
    </label>
    <label>{t('Confirm new password')}
      <input className="block w-full" type={inputType} name="confirmation" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required disabled={busy} />
    </label>
    <label className="password-visibility">
      <input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)} />
      {t('Show passwords')}
    </label>
    {needsCode && <>
      <label>{t('Verification code')}
        <input className="block w-full" name="nonce" autoComplete="one-time-code" inputMode="numeric" required disabled={busy} />
      </label>
      <button className={recovery ? 'auth-switch' : 'profile-action'} type="button" disabled={busy} onClick={sendCode}>{t('Send verification code')}</button>
    </>}
    {message && <p role="status" className={recovery ? 'auth-message' : undefined}>{t(message)}</p>}
    <button className={recovery ? 'auth-submit' : 'profile-action'} disabled={busy} type="submit">
      {t(busy ? 'Please wait…' : recovery ? 'Reset password' : 'Save password')}
    </button>
    <button className={recovery ? 'auth-switch' : 'profile-action'} disabled={busy} type="button" onClick={onCancel}>{t('Cancel')}</button>
  </form>;
}
