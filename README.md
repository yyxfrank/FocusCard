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

#### Mistake Book preview (Slice 1.2)

The web toolbar entry is off by default. After verifying the [Slice 1.1 migrations](supabase/README.md#mistake-book-database-foundation-slice-11), set `VITE_MISTAKE_BOOK_ENABLED=true` in `focuscards-web/.env.local` and restart Vite or rebuild. Open **Mistake Book** from the editor or card browser. No deck is required.

Type or paste text, then click **Save to Inbox** or press **Ctrl+Enter** (**⌘+Enter** on Mac). If the save is unconfirmed, retry the unchanged text in the same workspace to reuse its record ID. Drafts stay in memory. Reloading opens Flashcards. Reopen Mistake Book to see saved records.

Run `npm test` at the repository root for database and regression checks. The separate browser check uses Playwright, a temporary PGlite database with the project migrations, simulated Supabase sessions and a local REST adapter. It writes screenshots to `screenshots/mistake-book/`. With root and web dependencies installed, run these commands from the root.

```sh
npm install --no-save playwright
npx playwright install chromium
node --test tests/browser/mistake-inbox.mjs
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
│   ├── MistakeBook/                           # Quick capture and Inbox
│   ├── Preview/PreviewPane.jsx                # Live Markdown/LaTeX preview
│   └── Toolbar/Toolbar.jsx                    # Top navigation bar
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
