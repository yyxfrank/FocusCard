import { useTranslation } from "../locale/languageContext.js";
import { useEffect, useState } from 'react';
import { authCallback, supabase } from '../lib/supabase.js';
import { MIN_PASSWORD_LENGTH, RESEND_DELAY, authCallbackStatus, authErrorMessage, authRedirect, clearAuthCallback, signupNotice } from '../lib/accountAuth.js';
import { normalizeUsername, signInWithUsername } from '../lib/usernameAuth.js';
import { ThemeProvider, ThemeSwitch } from './ThemeProvider.jsx';
import { useWebTheme } from '../hooks/useWebTheme.js';
import { LanguageSwitch } from '../locale/LanguageProvider.jsx';
import PasswordForm from './PasswordForm.jsx';

const titles = {
  signin: 'Sign in to FocusCards',
  signup: 'Create your account',
  verify: 'Verify your email',
  forgot: 'Reset your password',
  recovery: 'Choose a new password',
  'link-error': 'Email link unavailable',
  'email-change-pending': 'Confirm your email change',
};

export default function AuthGate({ children }) {
  return <ThemeProvider><AuthContent>{children}</AuthContent></ThemeProvider>;
}

function AuthContent({ children }) {
  const { t } = useTranslation();
  const { theme } = useWebTheme();
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState('signin');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [resentUntil, setResentUntil] = useState({});
  const [now, setNow] = useState(Date.now);
  const [accountDestination, setAccountDestination] = useState(null);

  useEffect(() => {
    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, value) => {
      setSession(value);
      if (event === 'SIGNED_OUT') {
        setMode('signin');
        setEmail('');
        setNotice('');
        setMessage('');
        setAccountDestination(null);
        setRecoveryUser(null);
      }
    });

    async function initialize() {
      const { error: callbackError } = await supabase.auth.initialize();
      const { data, error } = await supabase.auth.getSession();
      if (!active) return;
      const current = data.session;
      const user = current?.user;
      setSession(current);
      if (authCallback) {
        clearAuthCallback();
        setRecoveryUser(null);
        const status = authCallbackStatus(authCallback, current, callbackError || error);
        if (status === 'invalid') {
          setMode('link-error');
          setMessage(authErrorMessage({ code: authCallback.errorCode }, 'This email link is invalid or expired. Request a new link and try again.'));
        } else if (status === 'email-change-pending') {
          const pending = 'One link was accepted. Confirm the link sent to your other inbox.';
          if (user?.email_confirmed_at) setAccountDestination({ userId: user.id, message: pending });
          else {
            setMode('email-change-pending');
            setMessage(pending);
          }
        } else if (status === 'recovery') {
          setRecoveryUser(user.id);
          setMode('recovery');
        } else if (status === 'email-change') {
          // The SDK loads the current user from Auth before saving the callback session.
          setAccountDestination({ userId: user.id, message: 'Your email address has been changed.' });
        } else if (status === 'signup') {
          setMessage('Your email address has been verified.');
        }
      } else if (user?.id && recoveryUser() === user.id) {
        setMode('recovery');
      } else if (user?.email && !user.email_confirmed_at) {
        setMode('verify');
        setEmail(user.email);
        setNotice('Verify your email before opening your workspace.');
      }
      setReady(true);
    }

    void initialize();
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const remaining = Math.max(0, Math.ceil(((resentUntil[email.trim().toLowerCase()] ?? 0) - now) / 1000));
  useEffect(() => {
    if (mode !== 'verify' || !remaining) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [mode, remaining]);

  function choose(next) {
    setMode(next);
    setMessage('');
    setNotice('');
  }

  function startCooldown(address) {
    const time = Date.now();
    setNow(time);
    setResentUntil(previous => ({ ...previous, [address.toLowerCase()]: time + RESEND_DELAY }));
  }

  async function authenticate(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const registering = mode === 'signup';
    const address = email.trim();
    setBusy(true);
    setMessage('');
    try {
      const username = normalizeUsername(form.get('username'));
      const password = form.get('password');
      if (!registering) {
        await signInWithUsername(supabase, username, password);
        return;
      }
      if (username.startsWith('user_')) {
        setMessage('The user_ prefix is reserved. Choose another username.');
        return;
      }
      const { data, error } = await supabase.auth.signUp({ email: address, password,
        options: { data: { username }, emailRedirectTo: authRedirect('signup') } });
      if (data?.session) {
        // A signup session means Confirm Email is disabled for this deployment.
        await supabase.auth.signOut({ scope: 'local' });
        setMode('verify');
        setEmail(address);
        setNotice('Email confirmation is unavailable. Contact support before using this account.');
        return;
      }
      const next = signupNotice(data, error);
      if (!next) {
        if (error?.code === 'over_email_send_rate_limit') {
          startCooldown(address);
          setMode('verify');
          setNotice('If verification is needed, check your inbox. You can resend the verification email below.');
        }
        setMessage(authErrorMessage(error, 'Could not create the account. Check your details and try another username.'));
        return;
      }
      startCooldown(address);
      setNotice(next);
      setMode('verify');
    } catch (error) {
      setMessage(registering ? 'Could not create the account. Check your details and try another username.' : error.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendEmail(event) {
    event.preventDefault();
    const address = email.trim();
    const verifying = mode === 'verify';
    if (verifying && remaining) return;
    setBusy(true);
    setMessage('');
    try {
      if (verifying) startCooldown(address);
      const { error } = verifying
        ? await supabase.auth.resend({ type: 'signup', email: address, options: { emailRedirectTo: authRedirect('signup') } })
        : await supabase.auth.resetPasswordForEmail(address, { redirectTo: authRedirect('recovery') });
      const rateLimited = error && ['over_email_send_rate_limit', 'over_request_rate_limit'].includes(error.code);
      const privateOutcome = error && ['user_not_found', 'email_not_confirmed'].includes(error.code);
      if (rateLimited || (error && !verifying && !privateOutcome)) {
        setMessage(authErrorMessage(error, 'Could not process the request. Try again.'));
      } else {
        setMessage(verifying
          ? 'If verification is still needed, check your inbox for a verification email.'
          : 'If an account exists with this email, a password reset email has been sent. Please check your inbox.');
      }
    } catch {
      setMessage('Could not process the request. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function signOut(scope) {
    setBusy(true);
    try {
      const { error } = await supabase.auth.signOut({ scope });
      if (error) setMessage('Could not sign out. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const verifiedUser = session?.user.email_confirmed_at ? session.user : null;
  const canReset = mode === 'recovery' && verifiedUser && recoveryUser() === verifiedUser.id;
  const themeClass = theme === 'dark' ? 'dark' : '';
  const emailInput = <label>{t('Email')}<input placeholder="you@example.com" className="block w-full"
    type="email" autoComplete="email" required disabled={busy} value={email} onChange={event => { setEmail(event.target.value); setNow(Date.now()); }} /></label>;
  const link = (label, next) => <button className="auth-switch" type="button" disabled={busy} onClick={() => choose(next)}>{t(label)}</button>;

  if (!ready) return <div className={`${themeClass} auth-loading`}><span className="brand-mark">{t("F")}</span><p>{t("INITIALIZING WORKSPACE…")}</p></div>;
  if (verifiedUser && mode === 'signin') return <div key={verifiedUser.id} className={`${themeClass} app-shell flex flex-col h-screen`}>
    {children(verifiedUser, <div className="account-bar">
      <span className="account-identity"><span className="status-dot" />{verifiedUser.email}</span>
      <div className="account-actions"><ThemeSwitch /><button disabled={busy} onClick={() => signOut('global')}>{t("Sign out")}</button><LanguageSwitch /></div>
    </div>, accountDestination?.userId === verifiedUser.id ? accountDestination.message : null)}
    {message && <p role="status" className="auth-message auth-workspace-status">{t(message)}</p>}
  </div>;

  return <div className={`${themeClass} auth-page`}>
    <header className="auth-nav"><a href="/" className="brand"><span className="brand-mark" aria-hidden="true">{t("F")}</span>{t("FocusCards")}<span className="brand-tag">{t("/ MEMORY SYSTEM")}</span></a><div className="account-actions"><span className="auth-nav-note">{t("BUILD KNOWLEDGE. KEEP IT.")}</span><ThemeSwitch /><LanguageSwitch /></div></header>
    <main className="auth-layout">
      <section className="auth-intro">
        <p className="eyebrow"><span className="status-dot" /> {t("YOUR PERSONAL KNOWLEDGE BASE")}</p>
        <h1>{t("Learn deeply.")}<br /><span>{t("Remember longer.")}</span></h1>
        <p className="intro-copy">{t("A focused workspace for the things you want to know by heart. Write, review, repeat.")}</p>
        <div className="terminal-card" aria-hidden="true">
          <div className="terminal-heading"><span>{t("STACK / KNOWLEDGE")}</span><span>01 — 03</span></div>
          <div className="terminal-row"><span>01</span><strong>{t("Capture the idea.")}</strong><code>{t("Markdown + code")}</code></div>
          <div className="terminal-row"><span>02</span><strong>{t("Test your recall.")}</strong><code>{t("Spaced repetition")}</code></div>
          <div className="terminal-row"><span>03</span><strong>{t("Make it stick.")}</strong><code>{t("One day at a time")}</code></div>
        </div>
      </section>
      <section className="auth-panel">
        <div className="auth-panel-heading">
          <h2>{t(titles[mode])}</h2>
          {mode === 'signin' && <p>{t('Your next review starts here.')}</p>}
          {mode === 'signup' && <p>{t('Start building your personal deck library.')}</p>}
        </div>
        {(mode === 'signin' || mode === 'signup') && <form key={mode} className="auth-form" onSubmit={authenticate}>
          <label>{t('Username')}<input name="username" placeholder={t('your_username')} disabled={busy} className="block w-full"
            autoComplete="username" autoCapitalize="none" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_]{3,32}" /></label>
          {mode === 'signup' && <>
            <p>{t('3–32 letters, digits or underscores. Usernames ignore capitalization.')}</p>
            {emailInput}
          </>}
          <label>{t('Password')}<input name="password" className="block w-full" type="password" required disabled={busy}
            placeholder={t(mode === 'signup' ? 'At least 6 characters' : 'Enter your password')}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            minLength={mode === 'signup' ? MIN_PASSWORD_LENGTH : undefined} /></label>
          <button className="auth-submit" disabled={busy} type="submit">{t(busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Continue')}<span aria-hidden="true">→</span></button>
          {mode === 'signin' ? <>
            {link('Forgot password?', 'forgot')}
            {link('New here? Create an account', 'signup')}
            {link('Resend verification email', 'verify')}
          </> : link('Already have an account? Sign in', 'signin')}
          {message && <p className="auth-message" role="status">{t(message)}</p>}
        </form>}
        {(mode === 'verify' || mode === 'forgot') && <form key={mode} className="auth-form" onSubmit={sendEmail}>
          {notice && <p className="auth-message" role="status">{t(notice)}</p>}
          {emailInput}
          <button className="auth-submit" disabled={busy || (mode === 'verify' && remaining > 0)} type="submit">
            {busy ? t('Please wait…') : mode === 'forgot' ? t('Send reset email')
              : remaining ? t('Resend in {} s', remaining) : t('Resend verification email')}
          </button>
          {message && <p className="auth-message" role="status">{t(message)}</p>}
          {link('Sign in', 'signin')}
          {mode === 'verify' && link('Forgot password?', 'forgot')}
        </form>}
        {canReset && <PasswordForm recovery onCancel={() => signOut('local')}
          onSuccess={() => { setRecoveryUser(null); choose('signin'); setMessage('Your password has been updated.'); }} />}
        {(['link-error', 'email-change-pending'].includes(mode) || (mode === 'recovery' && (!canReset || message))) &&
          <div className="auth-form">
            <p className="auth-message" role="status">{t(message || 'This email link is invalid or expired. Request a new link and try again.')}</p>
            {!canReset && link(verifiedUser ? 'Continue to workspace' : 'Sign in', 'signin')}
            {mode !== 'email-change-pending' && !verifiedUser && <>
              {link('Forgot password?', 'forgot')}
              {link('Resend verification email', 'verify')}
            </>}
          </div>}
        <div className="auth-panel-footer"><span className="status-dot" /> {t("PRIVATE DECKS. ONE ACCOUNT. EVERY DEVICE.")}</div>
      </section>
    </main>
    <footer className="auth-footer"><span>{t("FOCUSCARDS")}</span><span>{t("LESS NOISE. MORE RECALL.")}</span></footer>
  </div>;
}

function recoveryUser() {
  return window.history.state?.focusCardsRecoveryUser;
}

function setRecoveryUser(userId) {
  const state = { ...window.history.state };
  if (userId) state.focusCardsRecoveryUser = userId;
  else delete state.focusCardsRecoveryUser;
  window.history.replaceState(state, '');
}
