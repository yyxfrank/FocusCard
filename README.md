# FocusCards

A distraction-free flashcard ecosystem for computer science and mathematics. Web-first card creation with full Markdown and LaTeX support, mobile-first review with spaced repetition.

## Architecture

```
FocusCard/
├── focuscards-web/       # Card creation & management (Vite + React)
├── focuscards-mobile/    # Card review & spaced repetition (Expo SDK 57)
└── prompts/              # Development documentation & specifications
```

- **Web Client** — Vite + React 19 + Tailwind CSS + CodeMirror editor. Used for creating, editing, and managing flashcards with live Markdown/LaTeX preview.
- **Mobile Client** — Expo SDK 57 (React Native 0.86). Used for reviewing cards with SM-2 spaced repetition algorithm.
- **Backend** — Supabase (PostgreSQL). Stores decks, cards, and check-in streaks.

## Features

- **Split-Screen Editor**: Left pane for Markdown/LaTeX source, right pane for live compiled preview.
- **Code Syntax Highlighting**: 100+ languages via CodeMirror and react-syntax-highlighter.
- **Math Rendering**: Inline and block LaTeX via KaTeX.
- **Spaced Repetition**: Two-tier SM-2 algorithm for efficient long-term retention.
- **Cross-Platform Sync**: Decks and cards sync in real-time through Supabase.

## Getting Started

### Prerequisites

- Node.js >= 22.13
- Supabase project (create one at [supabase.com](https://supabase.com))
- `.env` files with Supabase credentials in both `focuscards-web/` and `focuscards-mobile/`
- Apply the migration and enable email authentication as described in [supabase/README.md](supabase/README.md). Both clients require sign-in; use the same account to sync your cards.

### Web

```bash
cd focuscards-web
npm install
npm run dev
```

Opens at `http://localhost:5174`.

#### Learning dashboard and Mistake Book preview (Slice 1.3)

The preview is off by default. Apply the [Mistake Book migrations](supabase/README.md#mistake-book-database-foundation-slice-11) through `202612230003_mistake_book_dashboard.sql` in a test environment. Set `VITE_MISTAKE_BOOK_ENABLED=true` in `focuscards-web/.env.local` and restart Vite or rebuild. Disabling the preview restores the Flashcards landing page.

Sign in or reload to open **Home**. **错误记录** opens Quick Capture and Inbox without a deck. **闪卡创建** opens the editor and resumes a new-card draft. **错题复习** is reserved for a future release. **闪卡复习** lets you choose a deck and start the existing review flow without changing the editor draft.

**Profile** shows account information above three panels. **AI API** contains the provider, model and API key settings. **Mistake Profile** counts all published records including archived entries, and the unarchived Inbox awaiting analysis. Counts refresh on entry, window focus and manual refresh. **Flashcard Profile** shows deck and card totals, due counts, check-ins and deck actions.

Click **FocusCards** (the **F** on small screens) at the top left to return home. Open the adjacent workspace name to switch between **Home**, **Mistake Book**, **Flashcards** and **Profile**. The Flashcards breadcrumb lets you switch between **Editor**, **Cards** and **Review**. Select a deck first to browse or review. Switching workspaces preserves the card draft and list view. With the preview disabled, the logo opens the card editor.

Direct links such as `/?view=mistake-book`, `/?view=cards` and `/?view=profile` open the requested view after sign-in. The app removes the one-time `view` parameter once authenticated. Other values open the default workspace.

In Quick Capture, type or paste text, then click **Save to Inbox** or press **Ctrl+Enter** (**⌘+Enter** on Mac). If the save is unconfirmed, retry the unchanged text in the same workspace to reuse its record ID. Drafts stay in memory. Reopen Mistake Book to see saved records.

Open a record from **Inbox** or **All Records** to view the original capture and save partial work. **Save draft** updates the question source, description and corrected solution. **Save classification** updates Type and Tags independently. Saving the first Error Occurrence moves the record out of Inbox. The optional Rule can be added later through **Correct diagnosis**. If another tab saved a newer version, copy any local edits you want to keep before using **Reload saved version**.

Run `npm test` at the repository root for database and regression checks. The separate browser checks use Playwright, a temporary PGlite database with the project migrations, simulated Supabase sessions and a local REST adapter. Each test suite saves temporary screenshots in its own `screenshots/playwright-*` folder. Teardown removes that run's screenshots on success or failure and reports the count. Existing screenshots stay untouched. With root and web dependencies installed, run these commands from the root.

```sh
npm install --no-save playwright
npx playwright install chromium
node --test --test-concurrency=1 tests/browser/mistake-inbox.mjs tests/browser/mistake-dashboard.mjs tests/browser/mistake-detail.mjs
```

To use an installed Edge or Chrome instead of downloading Chromium, set `BROWSER_CHANNEL` to `msedge` or `chrome` and skip the browser installation step.

### Mobile

```bash
cd focuscards-mobile
npm install
npx expo start
```

Scan the QR code with Expo Go (Android/iOS) or press `w` to open in browser.

## Project Structure

### Web (`focuscards-web/`)

```
src/
├── App.jsx                                    # Main app with state management
├── components/
│   ├── CardManager/CardManager.jsx            # Browse, edit, delete cards
│   ├── Editor/EditorPane.jsx                  # CodeMirror editor (front/back fields)
│   ├── HomeDashboard.jsx                      # Signed-in home and learning actions
│   ├── WorkspaceLayout.jsx                    # Shared breadcrumbs and account controls
│   ├── MistakeBook/                           # Quick capture and Inbox
│   ├── Preview/PreviewPane.jsx                # Live Markdown/LaTeX preview
│   └── Toolbar/Toolbar.jsx                    # Deck selector and card actions
├── hooks/useMistakeBook.js                    # Capture and Inbox request state
├── hooks/useSupabase.js                       # Supabase CRUD operations
├── lib/mistakeBook/records.js                 # Record commands and Inbox queries
├── lib/supabase.js                            # Supabase client config
├── utils/srsEngine.js                         # SM-2 spaced repetition engine
└── utils/srsEngine.test.js                    # SRS engine unit tests
```

### Mobile (`focuscards-mobile/`)

```
src/
├── app/                                       # Expo Router file-based routing
│   ├── _layout.tsx                            # Root layout
│   ├── index.tsx                              # Deck dashboard
│   ├── pre-review.tsx                         # Pre-review gatekeeper screen
│   └── review.tsx                              # Review canvas with card flip
├── components/
│   ├── markdown-content.tsx                    # Mobile Markdown/LaTeX renderer
│   ├── animated-icon.tsx                       # Reanimated icon component
│   └── ui/collapsible.tsx                      # Collapsible UI primitive
├── hooks/use-theme.ts                          # Theme color scheme hook
├── lib/supabase.js                             # Supabase client config
├── lib/syncEngine.js                           # SRS sync engine
└── utils/srsEngine.js                          # SM-2 algorithm implementation
```

## Tech Stack

| Layer | Web | Mobile |
|-------|-----|--------|
| **Framework** | Vite 8 + React 19 | Expo SDK 57 (React Native 0.86) |
| **Styling** | Tailwind CSS 4 | StyleSheet |
| **Editor** | CodeMirror 6 + @uiw/react-codemirror | — |
| **Rendering** | react-markdown + rehype-katex | react-native-markdown-display + KaTeX |
| **State** | React hooks + useCallback | React hooks |
| **Backend** | Supabase (PostgreSQL) | Supabase (PostgreSQL) |

## License

MIT
