# Feature: Account Management & Security

## Objective

Implement a complete account management experience for FocusCard (亿卡通), covering:

1. One email address corresponds to one account.
2. Email change from the Profile page.
3. Password change from the Profile page.
4. Forgot password and password reset flows.
5. Clear registration feedback when an email may already be registered.
6. Proper email verification and authentication handling.

Use the existing Supabase Auth infrastructure and Resend SMTP configuration.

This is a single-developer personal project. Keep the implementation lightweight. Avoid unnecessary abstractions, database migrations, extensive tests, or unrelated refactoring.

---

## 1. Inspect Existing Authentication Architecture

Before modifying anything:

- Inspect existing Supabase Auth registration and login flows.
- Inspect the Profile page and its existing account-related UI.
- Inspect existing authentication callbacks and redirect handling.
- Check the current Supabase JS SDK version.
- Check existing Chinese/English internationalization.
- Check the existing email verification and password recovery implementation.

Reuse existing components, routes, and conventions.

Do not introduce a second authentication mechanism.

## 2. Account Uniqueness and Registration

### Account rule

- One email address can belong to only one Supabase Auth user.
- Use Supabase Auth's existing email uniqueness mechanism.
- Do not create a custom user table to manage duplicate email addresses.
- Do not create a second account when an email already belongs to an existing user.

### Registration behavior

Handle the following situations:

**A. New email address**

- Create the account using the existing signup flow.
- Send the confirmation email.
- Redirect to the existing Email Verification Notice page.
- Do not grant access to protected features before verification.

**B. Email already registered and verified**

Show a clear, friendly message:

Chinese:
"该邮箱可能已经注册，请直接登录，或使用忘记密码功能。"

English:
"This email may already be registered. Please sign in or reset your password."

Provide links to:
- Sign in
- Forgot password

**C. Email already registered but not verified**

- Do not create another account.
- Provide a resend verification email option.
- Reuse the existing Supabase resend API.
- Respect the existing resend cooldown and rate limits.
- Show clear feedback.

### Security constraints

Supabase intentionally obfuscates some duplicate-signup responses to prevent account enumeration.

- Handle documented duplicate-signup response behavior where reliably available.
- Do not query `auth.users` from the frontend.
- Do not expose Supabase service_role credentials.
- Do not introduce an Edge Function merely to check whether an email exists.
- If the result is ambiguous, use a safe generic message rather than claiming that an account definitely exists.

## 3. Profile Page: Account Management

Add an Account / Security section to the existing Profile page.

Keep the UI minimal and consistent with FocusCard's current design system.

Display:

- Current email address.
- Email verification status.
- Change email action.
- Change password action.

Use separate, compact forms or dialogs for changing email and password.

Support both English and Chinese.

### 3.1 Change Email

Allow authenticated users to change their email address.

Requirements:

1. Display the current email.
2. Allow the user to enter a new email address.
3. Validate the new email format.
4. Require confirmation of the new email address.
5. Use Supabase's authenticated user update API:

   `supabase.auth.updateUser({ email: newEmail })`

6. Do not create a new Supabase Auth user.
7. Do not change the user's UUID.
8. Preserve all existing user-owned records, flashcards, mistake records, files, and relationships.

### Email verification

Respect Supabase's Secure Email Change mechanism.

By default, Supabase may require confirmation from both the current and new email addresses.

- Keep this security protection enabled.
- Explain that confirmation may be required from both inboxes.
- Do not immediately replace the displayed current email before Supabase confirms the change.
- Display a pending confirmation state.
- Update the displayed email only after the change is confirmed and the authenticated user state has refreshed.

Handle:
- Invalid email addresses.
- New email already belonging to another account.
- Expired confirmation links.
- Failed confirmation.
- Successful confirmation.

If the new email is already registered, explain that the address cannot be used and leave the existing account unchanged.

Do not merge accounts or transfer records automatically.

### 3.2 Change Password

Allow authenticated users to change their password from the Profile page.

Requirements:

- New password input.
- Confirm new password input.
- Password visibility toggle.
- Validate password requirements.
- Require the new password and confirmation to match.
- Require appropriate recent authentication or reauthentication for sensitive changes, following the existing Supabase Auth configuration.
- Use the supported Supabase `updateUser` API.
- Never store or log passwords.

Show clear success and failure feedback.

After successful password change:
- Keep the current session active if Supabase permits.
- Do not unnecessarily log the user out.
- Refresh authentication state if needed.

Do not silently modify other account information.

## 4. Forgot Password and Password Reset

Ensure users can reset forgotten passwords from the login page.

### Login page

Add a visible:

"Forgot password?" / "忘记密码？"

link.

### Password recovery flow

Step 1: User enters their registered email address.

Use:

`supabase.auth.resetPasswordForEmail(email, { redirectTo })`

Step 2: Display a confirmation message.

Chinese:
"如果该邮箱对应一个账户，我们已经发送了密码重置邮件，请检查收件箱。"

English:
"If an account exists with this email, a password reset email has been sent. Please check your inbox."

Do not reveal whether an email address exists.

Step 3: User clicks the email link and returns to FocusCard.

Step 4: Display a dedicated password reset form.

- New password.
- Confirm new password.
- Submit button.

Step 5: Update the password through Supabase Auth.

Handle expired or invalid recovery links gracefully.

Ensure the callback correctly handles the existing PKCE or authentication flow.

Do not introduce duplicate callback routes.

## 5. Authentication Callback and Redirect Handling

Inspect the existing callback implementation before changing it.

Ensure that the callback correctly distinguishes:

- Signup email confirmation.
- Email change confirmation.
- Password recovery.
- Expired or invalid authentication links.

Requirements:

- Use the existing callback architecture.
- Preserve the user's current session when appropriate.
- Refresh user information after successful email changes.
- Send users to the correct page after each operation.
- Prevent unverified or unauthenticated users from accessing protected pages.

Use the existing production and staging URL configuration.

Do not hardcode environment-specific URLs.

## 6. Email Templates and Supabase Configuration

Provide a manual configuration checklist for Supabase Dashboard.

Check the following templates:

- Confirm Signup
- Change Email Address
- Reset Password

Ensure that the confirmation links and callback URLs match the implemented routes.

Use the existing Resend SMTP configuration.

Do not create a separate email-sending service or custom token system.

Document any required dashboard configuration changes.

## 7. UI / UX Requirements

Keep the Profile page clean.

Suggested structure:

### Account

Email address
Verified / Unverified

[Change Email]

### Security

Password
Last changed (only if reliably available)

[Change Password]

### Login page

- Sign in
- Sign up
- Forgot password
- Clear feedback for potentially registered email addresses
- Link between registration and login

All new UI must support Chinese and English through the existing i18n system.

Reuse existing components and styles.

Do not redesign the entire Profile or Login page.

## 8. Security Requirements

- One email address must not create multiple accounts.
- Never expose service_role keys.
- Never query protected Auth user tables from the frontend.
- Do not bypass email confirmation.
- Do not disable Secure Email Change for convenience.
- Do not allow unauthenticated users to change account credentials.
- Do not log passwords, recovery tokens, or confirmation tokens.
- Do not automatically merge accounts.
- Preserve existing RLS policies and user ownership relationships.
- Avoid exposing account existence through unnecessary API endpoints.

## 9. Testing Requirements

This is a personal project. Keep testing proportionate.

Perform focused checks for:

1. New user registration.
2. Duplicate registration using an existing verified email.
3. Duplicate registration using an unverified email.
4. Resend verification email.
5. Successful email change.
6. Attempted email change to an address already in use.
7. Successful password change.
8. Forgot password and recovery callback.
9. Invalid or expired confirmation links.
10. Existing account data remains accessible after changing email.

Run:
- Lint.
- Production build.
- Only necessary focused tests.

Do not introduce extensive test suites or unnecessary test infrastructure.

## 10. Deployment and Deliverables

Implement and verify the feature in the existing development workflow.

Prefer testing against Staging before Production.

After implementation, report:

1. Changed files and implementation summary.
2. New routes or UI components.
3. Any Supabase Dashboard configuration required.
4. Any email template changes required.
5. Manual acceptance checklist.
6. Any known limitations.

Update tasks.md only if appropriate.

## Important Constraints

- Inspect before modifying.
- Reuse the existing Supabase Auth architecture.
- Preserve user UUIDs and all existing user data.
- No unnecessary database migrations.
- No unnecessary Edge Functions.
- No unrelated refactoring.
- Keep the implementation suitable for a single-developer project.
- Keep testing minimal but verify the complete account lifecycle.

Implement the feature rather than merely proposing a design.