import { useEffect, useState } from 'react';
import { useTranslation } from '../../locale/languageContext.js';
import { authErrorMessage, authRedirect } from '../../lib/accountAuth.js';
import { supabase } from '../../lib/supabase.js';
import PasswordForm from '../PasswordForm.jsx';

export default function AccountSecurity({ user, callbackMessage }) {
  const { t } = useTranslation();
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(callbackMessage || '');
  const pendingEmail = user.new_email && user.new_email !== user.email ? user.new_email : null;

  useEffect(() => {
    if (!pendingEmail) return;
    let active = true;
    let checking = false;
    async function refresh() {
      if (checking) return;
      checking = true;
      try {
        const { data, error } = await supabase.auth.getUser();
        if (!active || error || data.user?.id !== user.id || data.user.email === user.email) return;
        const result = await supabase.auth.refreshSession();
        if (active && !result.error && result.data.user?.id === user.id && result.data.user.email !== user.email) {
          setMessage('Your email address has been changed.');
        }
      } finally {
        checking = false;
      }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [pendingEmail, user.email, user.id]);

  function choose(next) {
    setForm(next);
    setMessage('');
  }

  async function changeEmail(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const newEmail = fields.get('email').trim();
    if (newEmail.toLowerCase() !== fields.get('confirmation').trim().toLowerCase()) {
      setMessage('The email addresses do not match.');
      return;
    }
    if (newEmail.toLowerCase() === user.email?.toLowerCase()) {
      setMessage('Enter an email address different from your current one.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const { data, error } = await supabase.auth.updateUser({ email: newEmail }, { emailRedirectTo: authRedirect('email-change') });
      if (error) {
        setMessage(authErrorMessage(error, 'Could not start the email change. Try again.'));
        return;
      }
      setForm(null);
      setMessage(data.user.email === user.email
        ? 'Check your current and new inboxes for confirmation links.'
        : 'Your email address has been changed.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="profile-security" aria-label={t('Account and security')}>
    <section>
      <h2>{t('Account')}</h2>
      <p>{user.email || t('未绑定邮箱')}
        {user.email && <span className="profile-email-status">{t(user.email_confirmed_at ? '已确认' : '未确认')}</span>}
      </p>
      {pendingEmail && <p>{t('Awaiting confirmation for {}.', pendingEmail)} {t('Check your current and new inboxes for confirmation links.')}</p>}
      {form === 'email' ? <form className="profile-auth-form" onSubmit={changeEmail}>
        <p>{t('You may need to confirm the change from both email addresses.')}</p>
        <label>{t('New email address')}<input type="email" autoComplete="email" name="email" required disabled={busy} /></label>
        <label>{t('Confirm new email address')}<input type="email" autoComplete="off" name="confirmation" required disabled={busy} /></label>
        <button className="profile-action" type="submit" disabled={busy}>{t(busy ? 'Please wait…' : 'Send confirmation links')}</button>
        <button className="profile-action" type="button" disabled={busy} onClick={() => choose(null)}>{t('Cancel')}</button>
      </form> : <button className="profile-action" disabled={form !== null} onClick={() => choose('email')}>{t('Change email')}</button>}
    </section>
    <section>
      <h2>{t('Security')}</h2>
      {form === 'password' ? <PasswordForm onCancel={() => choose(null)} onSuccess={() => {
        setForm(null);
        setMessage('Your password has been updated.');
      }} /> : <button className="profile-action" disabled={form !== null} onClick={() => choose('password')}>{t('Change password')}</button>}
    </section>
    {message && <p role="status">{t(message)}</p>}
  </section>;
}
