# Solo Game Studio Workbench

A bright, zero-dependency, two-way local production workbench built for a **solo human founder + AI coding partner** (19 indie studio hats across an 8-stage game pipeline).

Works completely offline, uses a single Git-friendly JSON state file (`studio/game-tracker.json`), and supports **any AI coding agent** (Antigravity/Gemini, Claude Code, DeepSeek, Cursor, Codex, Windsurf).

---

## Quick Start (3 Steps, Zero `npm install`)

1. **Prerequisite:** Install [Node.js](https://nodejs.org/) (v18 or newer).
2. **Launch the Workbench:**
   - **Windows:** Double-click `start-dashboard.bat`
   - **macOS:** Double-click `start-dashboard.command` (or run `sh start-dashboard.sh`)
   - **Linux / Terminal:** Run `node studio/server.js --open`
   The server automatically binds to `http://127.0.0.1:3456` (or the next free port if busy) and opens your browser.
3. **Choose Your Setup Mode** from the top **`⚠️ Not Currently Tracking Project`** bar:
   - **✨ New Game Project:** Enter your game name, genre, and engine → clicks **Create & Launch New Game Project** to scaffold a fresh folder, `docs/`, Git repo + `.gitignore`, `AGENTS.md` / `CLAUDE.md`, and switch the live dashboard right over.
   - **📂 Existing Game Project:** Pick your existing repo folder → clicks **Install Into Existing Project** to copy `studio/` + `.agent/rules/studio-tracker.md` non-destructively (never overwriting existing `AGENTS.md`, `CLAUDE.md`, or `docs/`), configure `.gitignore`, and switch live. Then paste the copied onboarding prompt into your AI chat.

---

## What's Inside

- **8-Stage Game Quest Map:**
  1. ① Concept & Core Loop
  2. ② Creative Design *(original theme & 3 memorable elements)*
  3. ③ Art Direction *(consistent style & core assets first)*
  4. ④ Benchmark Level *(polished home screen + 1 level demo)*
  5. ⑤ Core Development *(controls, SFX, animations, feedback)*
  6. ⑥ Mass Production *(level generator, solver, difficulty tools)*
  7. ⑦ Automated QA *(Agent playtesting, screenshots, issue triage)*
  8. ⑧ Launch & Iteration *(optimize from real player behavior data)*
- **Human-Approval Gate:** Your AI marks finished tasks, todos, bug fixes, and milestones as `Ready for Review` (`studio/game-tracker.json`), and only you mark them **Agreed / Complete** or advance stages.
- **Latest Build & Test Launcher:** Direct top-bar links to your build folder and `.exe` / `.bat` test launcher, plus auto-discovery inside `builds/` and Build Version History.
- **Key Studio Docs + AI Change Inbox:** In-dashboard Edit/Preview/Split Markdown editor (`docs/game-bible.md`, `art-direction.md`, `mechanics-spec.md`, `audio-design.md`, `narrative.md`) + automatic diff tracking into `studio/ai-inbox.json` with a live **`🟢 AI Synced` / `🟡 AI Unread Edits`** badge.
- **Playtest Journal, Bug & Agent-QA Tracker, Decisions & Scope-Cut Log, Launch KPIs & Solo Budget Ledger.**
