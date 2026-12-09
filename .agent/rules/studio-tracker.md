# Solo Game Studio Tracker Sync Rules

This repository uses `studio/game-tracker.json` as the single source of truth for the live 2-way **Solo Game Studio Workbench** (`studio/dashboard.html`, served by `studio/server.js`). These instructions apply to **any AI coding agent** (Antigravity/Gemini, Claude, DeepSeek, Cursor, Codex, Windsurf, etc.).

## 1. Startup Check (Keep Token Overhead Low)
- **Check unread doc edits first:** Read `studio/ai-inbox.json` (tiny ~22 tokens when synced).
  - If any entry has `"acknowledgedByAI": false`: read its diff + the updated file in `docs/`, briefly tell the user what changed and whether it affects current code or tasks, then mark the entry `"acknowledgedByAI": true` with `"acknowledgedAt"` (ISO-8601) and copy the updated file contents to `studio/.doc-snapshots/<relPath with / replaced by __>` (or `POST http://127.0.0.1:3456/api/inbox/ack`).
- **Read project state:** Read `studio/game-tracker.json` for:
  - `game.currentStageIndex` (`0`–`7`, corresponding to stages ①–⑧)
  - Open tasks in the current stage and `todos`
  - Recent `playtests`, open `bugs`, and `decisions` (especially `scope_cut` entries so you never re-introduce cut scope)
- **Skip UI/server files:** Do not read `studio/dashboard.html` or `studio/server.js` during normal game development.

## 2. Human-Approval Gate (Required)
- **Never** set tasks, `todos`, or `launchChecklist.items` to `"status": "done"`, or `bugs` to `"status": "fixed"`, without explicit human confirmation.
- When you complete a task, todo, or bug fix, set:
  - `"status": "ready_for_review"`
  - `"updatedBy": "ai"`
- When all tasks in the current stage are ready, set `"milestoneStatus": "ready_for_review"` — **never** set `"milestoneStatus": "agreed"` or increment `game.currentStageIndex` without explicit human approval.

## 3. Initial Project Integration Checklist (Non-Destructive Merge)
When onboarding a new or existing repository:
1. **Never overwrite** existing `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, or existing `docs/*.md` files.
2. **Merge AI pointer safely:** Append the short block from `studio/AGENT_POINTER_SNIPPET.md` to any existing `AGENTS.md`, `CLAUDE.md`, or `GEMINI.md` (if not already present). Only create `AGENTS.md` if none of those files exist yet.
3. **Link the game:** Set `game.projectLinked: true` and populate `game.title`, `genre`, `engine`, `targetLaunch`, and `currentStageIndex`.
4. **Wire project folders:** Inspect where the repo already stores reference art/concepts, docs, builds, and QA screenshots, and update `quickLinks.folders` (`artReferences`, `docs`, `builds`, `qaScreenshots`) plus `quickLinks.artReferences` to match so all workbench buttons and galleries point to the real folders.
5. **Discover builds:** Scan for existing executables/scripts (`.exe`, `.bat`, `.cmd`, WebGL URLs) and update `quickLinks.latestBuild` (`version`, `folderPath`, `exeOrBatPath`, `launchTarget`, `url`, `updatedAt`, `notes`, `history`).
6. **Map docs without clobbering:** Point `quickLinks.documents` to the repo's existing `.md` docs first; only create missing starter docs under the configured docs folder (and copy snapshots to `studio/.doc-snapshots/`) without overwriting existing files.
7. **Preserve 8 stages:** Keep all 8 stage objects (`stage-1`..`stage-8`) intact and mark already-completed historical items `"status": "ready_for_review"` for human sign-off.

## 4. Ongoing Updates
- Update root `updatedAt` (ISO-8601) whenever modifying `studio/game-tracker.json`.
- When cutting a build, update `quickLinks.latestBuild` and prepend an entry to `quickLinks.latestBuild.history`.
- During Stage ⑦ (Automated QA), log every issue in `bugs` with `"source": "agent_qa"`, `severity`, `reproSteps`, and `screenshotPath` (e.g., `qa/screenshots/<name>.png`).
- Record agreed design choices and intentional scope cuts in `decisions`.
