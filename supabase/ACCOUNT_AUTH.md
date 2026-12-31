# Web account verification and recovery

Apply the following settings in Staging first. The Web app uses the existing
Supabase email/password provider, username login function and Resend SMTP.
Account updates use the signed-in user's Auth UUID and existing data ownership.

## Dashboard checklist

1. Under **Authentication → Sign In / Providers → Email**, enable the Email
   provider, **Confirm email**, and **Secure email change**. Confirm email is
   required for verification at signup. Enable **Secure password change**
   (require recent authentication) so Supabase challenges older sessions by
   email. The Profile form also handles **Require current password** if enabled.
2. Under **Authentication → URL Configuration**, set **Site URL** to that
   project's deployed Web app. Add these exact URLs using the actual Web origin
   and entry path for that environment. For a root deployment, use
   `<web-origin>/?auth=signup`, `<web-origin>/?auth=email-change`, and
   `<web-origin>/?auth=recovery`. Add localhost equivalents only where needed.
   The app derives redirects from the current Web entry URL. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
3. In **Authentication → Email Templates**, check **Confirm signup**,
   **Change email address**, and **Reset password**. Each link should use
   `href="{{ .ConfirmationURL }}"`. Existing templates using that variable need
   no change. Keep the reauthentication template's `{{ .Token }}` so users can
   enter their email code. If the Web app is the email destination, give the
   templates Web login copy. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)
4. Verify the existing Resend SMTP sender, email rate limits, and link expiry.
   The verification form uses a 60-second cooldown in the current page and
   Supabase enforces the project's limits. Disable any provider click tracking
   that rewrites Auth links. [Supabase production email guidance](https://supabase.com/docs/guides/deployment/going-into-prod)

The three callbacks use query parameters on the existing Web entry page. Supabase
JS handles the browser's implicit session callback. Mobile users can confirm
through the Web Site URL and return to the native app to sign in with their
username. Native account forms are outside this Web change.

Accounts created while Confirm email was off can already be marked confirmed
by Supabase. Enabling it applies to new signups. Inventory old accounts before
relying on their stored verification status as evidence of inbox ownership.

## Staging acceptance checklist

Use disposable test accounts and inboxes under your control.

- Register a fresh address. Check that the verification notice opens, that
  sign-in and a direct Profile link require verification, and that the email
  link opens a verified Web session.
- Register again with the verified address. Check for the safe duplicate
  hint when Supabase indicates a possible duplicate, sign-in and reset links,
  and a single Auth user for the address. Repeat with an unverified address and
  check for the generic notice, no additional account, and working resend.
- Verify the resend countdown and try resending after it ends. Confirm that the
  latest delivered verification link works. Repeat with expired or reused
  links and check that the app provides a way to request a new one.
- Create a deck, card, mistake record and attachment where enabled. Record the
  account UUID. Change the email in **Profile → Account** using a fresh address.
  Check that after the first confirmation the current email is still displayed.
  After the second confirmation, check that the new email is displayed in
  Profile and the account bar. Verify the UUID and access to the same records,
  including after signing in again with the same username.
- Attempt to change the email to the second test account's address. Check the
  error and the original email. Open an invalid email-change link while signed
  in and check the existing session can continue.
- Change the password in **Profile → Account**. Check mismatched inputs, the
  visibility toggle, and the email code if Supabase requires reauthentication.
  Verify the session continues, then exercise sign-in with the new password.
- Request password recovery with both a known address and an unused address.
  Check that the confirmation copy is identical. Open the delivered link,
  verify that the new-password form opens before the workspace, then save the
  password. Sign in using the same username and the reset password. Check that
  an expired or reused recovery link does not open the reset form, even if an
  existing workspace session is active.
- Repeat a visible form and email callback in both Chinese and English.
