# BayitBeSeder (בית בסדר) - Shared Home Maintenance App

@AGENTS.md

## Project Overview
Home maintenance management app for 2 users (Elad & Inbal/ענבל). Hebrew RTL, mobile-first PWA with gamification.

## Tech Stack
- **Framework:** Next.js 15 (App Router)
- **Language:** TypeScript (strict)
- **Styling:** Tailwind CSS 4 + Heebo font
- **Backend:** Supabase (PostgreSQL + Realtime + Auth)
- **Animation:** framer-motion
- **Charts:** Recharts
- **Celebrations:** canvas-confetti
- **Toast:** Sonner

## Package Manager
- **bun** (not npm/yarn/pnpm) — bun.lock is the lockfile

## Commands
- `bun run dev` - Start dev server
- `bun run build` - Production build
- `bunx tsc --noEmit` - Type check

## Key Directories
```
src/app/(auth)/     → Login, OAuth callback
src/app/(app)/      → Dashboard, Tasks, Weekly, Stats, Settings, Emergency
src/components/     → Bottom nav, dashboard components, gamification
src/lib/            → Supabase clients, types, seed data, coaching messages, achievements
supabase/           → SQL migration
```

## Database
- Run `supabase/migration.sql` in Supabase SQL Editor
- Supabase project uqumzjmyejlhoyliyesu is SHARED with the events app ("kidushishi"): measured 10.11.2026, 45 public tables, 12 of them the events app's, plus its user_roles. profiles and the auth users are shared too. Never drop or rewrite shared tables; see supabase/migrations/026 and src/lib/privacy/delete-account.ts.
- RLS enabled on all tables
- Realtime on: task_instances, households, streaks

## Environment Variables
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
```

## Design Notes
- RTL-first (dir="rtl", lang="he")
- Primary color: #4F46E5 (Indigo)
- Background: #FAFAF9 (Warm white)
- Font: Heebo (Hebrew-optimized)
- Mobile-first, max-width: lg (512px)
- Bottom navigation with 5 tabs

---

## UI/Design Tools (MANDATORY - Feb 2026)

### Google Stitch MCP (USE FOR ALL UI WORK)
Before designing ANY UI component, page, or layout:
1. Use Stitch MCP tools: `build_site`, `get_screen_code`, `get_screen_image`
2. Generate designs in stitch.withgoogle.com first, then pull code via MCP
3. Use `/enhance-prompt` skill to optimize prompts for Stitch
4. Use `/design-md` skill to document design decisions
5. Use `/react-components` skill to convert Stitch designs to React

### Available Design Skills
- `/stitch-loop` - Generate multi-page sites from a single prompt
- `/enhance-prompt` - Refine UI ideas into Stitch-optimized prompts
- `/design-md` - Create design documentation from Stitch projects
- `/react-components` - Convert Stitch screens to React components
- `/shadcn-ui` - shadcn/ui component integration guidance
- `/remotion` - Create walkthrough videos from designs
- `/omc-frontend-ui-ux` - Designer-developer UI/UX agent

### Rule: NEVER design UI from scratch with Claude tokens. Always use Stitch MCP or v0.dev first!

## Design & Quality Stack (Feb 2026)

### Mandatory Design Workflow
1. **Stitch MCP** - Design screens BEFORE coding UI
2. **ReactBits** (reactbits.dev) - Animated interactive components
3. **shadcn/ui** - Base UI primitives

### Quality Gates (run before completing ANY UI task)
- React Doctor: `npx -y react-doctor@latest .` (security, perf, correctness, architecture)
- TypeScript: `bunx tsc --noEmit`
- Accessibility: check aria-labels, keyboard nav, focus states

### Animation Rules
- Framer Motion or CSS transforms only
- Max 200ms for feedback animations
- No width/height/top/left animations - use transform/opacity

---

## Agent Tools & MCP (חובה!)

### לפני כתיבת קוד
- **Context7 MCP**: `resolve-library-id` → `query-docs` - לבדוק API/syntax עדכני
- **Octocode MCP**: `githubSearchCode` - לחפש implementations אמיתיים ב-GitHub
- **DeepWiki MCP**: `ask_question` - לשאול על ריפו ספציפי

### לעבודת UI (אם רלוונטי)
- **Stitch MCP**: `build_site` / `get_screen_code` - לעיצוב לפני קוד
- **ReactBits**: reactbits.dev - קומפוננטות אנימטיביות

### בסיום כל איטרציה
1. עדכן PROGRESS.md עם מה שנעשה בפועל
2. הרץ typecheck: `bunx tsc --noEmit`
3. ודא build עובד לפני commit: `bun run build`
4. commit עם הודעה: `feat/fix/refactor: תיאור באנגלית`


---

## Iteration Protocol (MANDATORY)

This project follows the global iteration protocol:
- Reference: `~/.claude/rules/iteration-protocol.md`
- Update `PROGRESS.md` every 10-15 exchanges
- End every session with verification + HTML review
- Non-negotiable: PROGRESS.md must be updated before session ends
