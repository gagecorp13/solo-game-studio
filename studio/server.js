const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, spawnSync } = require("child_process");

const BASE_PORT = Number(process.env.STUDIO_PORT || 3456);
let boundPort = BASE_PORT;
const AUTO_OPEN = process.argv.includes("--open");
const HOST = "127.0.0.1";
const TEMPLATE_STUDIO_DIR = __dirname;
const TEMPLATE_ROOT = path.resolve(TEMPLATE_STUDIO_DIR, "..");
const MAX_BODY_BYTES = 5 * 1024 * 1024;

let activeRoot = TEMPLATE_ROOT;

const DEFAULT_FOLDERS = {
  artReferences: "art/references",
  docs: "docs",
  builds: "builds",
  qaScreenshots: "qa/screenshots"
};

function normalizeRelFolder(val, fallback) {
  if (typeof val !== "string") return fallback;
  let cleaned = val.trim().replace(/\\/g, "/");
  if (!cleaned || cleaned.includes("\0")) return fallback;
  cleaned = cleaned.replace(/^\.\/+/, "").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!cleaned || cleaned === ".") return fallback;
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.some(p => p === "..")) return fallback;
  return parts.join("/");
}

function normalizeFolderConfig(raw = {}, fallbacks = DEFAULT_FOLDERS) {
  return {
    artReferences: normalizeRelFolder(raw?.artReferences, fallbacks.artReferences),
    docs: normalizeRelFolder(raw?.docs, fallbacks.docs),
    builds: normalizeRelFolder(raw?.builds, fallbacks.builds),
    qaScreenshots: normalizeRelFolder(raw?.qaScreenshots, fallbacks.qaScreenshots)
  };
}

function getConfiguredFolders(stateOverride) {
  let s = stateOverride;
  if (!s) {
    try {
      s = readTracker().state;
    } catch {
      s = null;
    }
  }
  return normalizeFolderConfig(s?.quickLinks?.folders || {});
}

function getStudioDir() {
  return path.join(activeRoot, "studio");
}
function getTrackerPath() {
  return path.join(getStudioDir(), "game-tracker.json");
}
function getInboxPath() {
  return path.join(getStudioDir(), "ai-inbox.json");
}
function getSnapshotDir() {
  return path.join(getStudioDir(), ".doc-snapshots");
}
function getDocsDir() {
  const docsRel = getConfiguredFolders().docs;
  return resolveSafePath(docsRel) || path.join(activeRoot, "docs");
}
function getDashboardPath() {
  const localDash = path.join(getStudioDir(), "dashboard.html");
  if (fs.existsSync(localDash)) return localDash;
  return path.join(TEMPLATE_STUDIO_DIR, "dashboard.html");
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

const ART_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const ALLOWED_LOCAL_EXTS = new Set([...ART_EXTS, ".md", ".txt", ".json"]);
const BUILD_LAUNCH_EXTS = new Set([".exe", ".bat", ".cmd", ".html"]);
const DOC_EXTS = new Set([".md", ".txt"]);

function resolveSafePath(targetPath) {
  if (typeof targetPath !== "string" || targetPath.includes("\0")) return null;
  const trimmed = targetPath.trim();
  const candidate = trimmed === ""
    ? activeRoot
    : path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(activeRoot, trimmed);

  if (process.platform === "win32") {
    const cLow = candidate.toLowerCase();
    const rLow = activeRoot.toLowerCase();
    if (cLow === rLow || cLow.startsWith(rLow + path.sep.toLowerCase())) {
      return candidate;
    }
    return null;
  }

  if (candidate === activeRoot || candidate.startsWith(activeRoot + path.sep)) {
    return candidate;
  }
  return null;
}

function readTracker() {
  const trackerPath = getTrackerPath();
  const raw = fs.readFileSync(trackerPath, "utf8");
  const stat = fs.statSync(trackerPath);
  return {
    state: JSON.parse(raw),
    mtimeMs: stat.mtimeMs
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function openWithOS(target) {
  if (process.platform === "win32") {
    const ps = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "Start-Process -FilePath $env:STUDIO_OPEN_TARGET"],
      {
        shell: false,
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: { ...process.env, STUDIO_OPEN_TARGET: target }
      }
    );
    ps.on("error", () => {
      const fb = spawn("explorer.exe", [target], {
        shell: false,
        detached: true,
        stdio: "ignore",
        windowsHide: false
      });
      fb.unref();
    });
    ps.unref();
    return;
  }
  const cmd = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(cmd, [target], {
    shell: false,
    detached: true,
    stdio: "ignore"
  });
  child.unref();
}

function launchExecutableOrScript(resolvedPath) {
  const stat = fs.statSync(resolvedPath);
  if (stat.isDirectory()) {
    openWithOS(resolvedPath);
    return;
  }

  if (process.platform === "win32") {
    const cwd = path.dirname(resolvedPath);
    const ext = path.extname(resolvedPath).toLowerCase();
    if (ext === ".exe") {
      const child = spawn(resolvedPath, [], {
        cwd,
        shell: false,
        detached: true,
        stdio: "ignore"
      });
      child.unref();
      return;
    }
    if (ext === ".bat" || ext === ".cmd") {
      const child = spawn("cmd.exe", ["/c", "start", '""', "/D", cwd, resolvedPath], {
        shell: false,
        detached: true,
        stdio: "ignore"
      });
      child.unref();
      return;
    }
  }
  openWithOS(resolvedPath);
}

function openUrlInBrowser(url) {
  openWithOS(url);
}

function browseDirectories(requestedPath) {
  const defaultRoot = path.dirname(TEMPLATE_ROOT);
  let currentPath = defaultRoot;

  if (typeof requestedPath === "string" && requestedPath.trim()) {
    const candidate = path.resolve(requestedPath.trim());
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      currentPath = candidate;
    }
  }
  if (!fs.existsSync(currentPath) || !fs.statSync(currentPath).isDirectory()) {
    currentPath = os.homedir();
  }

  const rawParent = path.dirname(currentPath);
  const parentPath = rawParent && rawParent !== currentPath ? rawParent : null;

  const skipNames = new Set(["$RECYCLE.BIN", "System Volume Information", "Recovery"]);
  const dirs = [];
  try {
    const items = fs.readdirSync(currentPath, { withFileTypes: true });
    for (const item of items) {
      if (!item.isDirectory()) continue;
      if (skipNames.has(item.name)) continue;
      const fullPath = path.join(currentPath, item.name);
      let hasStudio = false;
      let hasGit = false;
      try {
        hasStudio = fs.existsSync(path.join(fullPath, "studio", "game-tracker.json"));
        hasGit = fs.existsSync(path.join(fullPath, ".git"));
      } catch {
        // Ignore permission-restricted probe
      }
      dirs.push({ name: item.name, fullPath, hasStudio, hasGit });
    }
  } catch (err) {
    return { status: 403, payload: { ok: false, error: `Cannot read folder: ${err.message}` } };
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name));

  const home = os.homedir();
  const shortcutCandidates = [
    { label: path.basename(path.dirname(TEMPLATE_ROOT)) || "Projects", path: path.dirname(TEMPLATE_ROOT) },
    { label: "Home", path: home },
    { label: "Desktop", path: path.join(home, "Desktop") },
    { label: "Documents", path: path.join(home, "Documents") }
  ];
  const shortcuts = shortcutCandidates.filter(s => {
    try { return fs.existsSync(s.path) && fs.statSync(s.path).isDirectory(); } catch { return false; }
  });

  const drives = [];
  if (process.platform === "win32") {
    for (let code = 67; code <= 90; code++) {
      const drv = `${String.fromCharCode(code)}:\\`;
      try { if (fs.existsSync(drv)) drives.push(drv); } catch {}
    }
  } else {
    drives.push("/");
  }

  return {
    status: 200,
    payload: { ok: true, currentPath, parentPath, drives, shortcuts, dirs }
  };
}

function createSubdirectory(parentPath, folderName) {
  if (typeof parentPath !== "string" || !parentPath.trim()) {
    return { status: 400, payload: { ok: false, error: "Missing parentPath" } };
  }
  const cleanName = typeof folderName === "string" ? folderName.trim() : "";
  if (!cleanName || cleanName === "." || cleanName === ".." || /[\\/:*?"<>|]/.test(cleanName)) {
    return { status: 400, payload: { ok: false, error: "Invalid folder name" } };
  }
  const resolvedParent = path.resolve(parentPath.trim());
  if (!fs.existsSync(resolvedParent) || !fs.statSync(resolvedParent).isDirectory()) {
    return { status: 404, payload: { ok: false, error: `Parent folder not found: ${resolvedParent}` } };
  }
  const createdPath = path.join(resolvedParent, cleanName);
  fs.mkdirSync(createdPath, { recursive: true });
  return { status: 200, payload: { ok: true, createdPath } };
}

function listSiblingProjects() {
  const parentDir = path.dirname(TEMPLATE_ROOT);
  const templateName = path.basename(TEMPLATE_ROOT);
  const siblings = [];

  try {
    const items = fs.readdirSync(parentDir, { withFileTypes: true });
    for (const item of items) {
      if (!item.isDirectory()) continue;
      if (item.name === templateName || item.name === "archives" || item.name.startsWith(".")) continue;
      const fullPath = path.join(parentDir, item.name);
      const hasStudio = fs.existsSync(path.join(fullPath, "studio", "game-tracker.json"));
      siblings.push({ name: item.name, fullPath, hasStudio });
    }
  } catch {
    // Ignore scan errors
  }

  siblings.sort((a, b) => a.name.localeCompare(b.name));
  return {
    ok: true,
    parentDir,
    activeRoot,
    templateRoot: TEMPLATE_ROOT,
    siblings
  };
}

function detectProjectFolders(requestedPath) {
  const targetRoot = typeof requestedPath === "string" && requestedPath.trim()
    ? path.resolve(requestedPath.trim())
    : activeRoot;

  if (!fs.existsSync(targetRoot) || !fs.statSync(targetRoot).isDirectory()) {
    return { status: 404, payload: { ok: false, error: `Folder does not exist: ${targetRoot}` } };
  }

  const skipDirs = new Set([
    "node_modules", ".git", ".next", ".nuxt", ".svelte-kit", ".cache", ".vite",
    ".godot", ".import", "library", "temp", "obj", "bin", "__pycache__", "studio", ".agent"
  ]);

  const folderStats = [];

  function walk(dir, depth) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    let imgCount = 0;
    let mdCount = 0;
    let buildCount = 0;
    const subdirs = [];

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name.toLowerCase()) && !entry.name.startsWith(".")) {
          subdirs.push(path.join(dir, entry.name));
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (ART_EXTS.has(ext)) imgCount++;
        if (DOC_EXTS.has(ext)) mdCount++;
        if (BUILD_LAUNCH_EXTS.has(ext) && entry.name.toLowerCase() !== "index.html") buildCount++;
      }
    }

    const relPath = path.relative(targetRoot, dir).replace(/\\/g, "/");
    if (relPath) {
      folderStats.push({ relPath, imgCount, mdCount, buildCount });
    }

    if (depth < 3) {
      for (const sd of subdirs) walk(sd, depth + 1);
    }
  }

  walk(targetRoot, 0);

  const artCandidates = [];
  const docsCandidates = [];
  const buildsCandidates = [];
  const qaCandidates = [];

  for (const st of folderStats) {
    const low = st.relPath.toLowerCase();
    const parts = low.split("/");
    const leaf = parts[parts.length - 1];

    // Art & reference candidates
    let artNameScore = 0;
    if (/ref|concept|moodboard/i.test(low)) artNameScore += 45;
    if (/art|mockup|visual|sprite|texture|illust/i.test(low)) artNameScore += 30;
    if (low === "art/references") artNameScore += 25;
    if (parts[0] === "dist" || parts[0] === "build" || parts[0] === "builds" || leaf === "assets") artNameScore -= 30;
    if (st.imgCount > 0 || artNameScore >= 30) {
      const score = (st.imgCount > 0 ? 100 + Math.min(st.imgCount, 50) : 0) + artNameScore;
      artCandidates.push({ relPath: st.relPath, imgCount: st.imgCount, score });
    }

    // Docs candidates
    let docNameScore = 0;
    if (leaf === "docs" || leaf === "doc") docNameScore += 100;
    else if (leaf === "documentation" || leaf === "gdd" || leaf === "design" || leaf === "wiki") docNameScore += 70;
    if (parts.includes("docs") || parts.includes("doc")) docNameScore += 20;
    if (st.mdCount > 0 || docNameScore > 0) {
      const score = docNameScore + (st.mdCount > 0 ? 40 + Math.min(st.mdCount, 30) : 0) - (parts.length - 1) * 15;
      docsCandidates.push({ relPath: st.relPath, mdCount: st.mdCount, score });
    }

    // Builds candidates
    let buildNameScore = 0;
    if (["builds", "build", "dist", "exports", "export", "release", "releases", "out"].includes(leaf)) buildNameScore += 80;
    if (leaf === "builds") buildNameScore += 15;
    if (st.buildCount > 0 || buildNameScore > 0) {
      const score = buildNameScore + (st.buildCount > 0 ? 60 + Math.min(st.buildCount, 20) : 0) - (parts.length - 1) * 10;
      buildsCandidates.push({ relPath: st.relPath, buildCount: st.buildCount, score });
    }

    // QA candidates
    let qaScore = 0;
    if (low === "qa/screenshots") qaScore = 100;
    else if (leaf === "screenshots" || leaf === "qa" || leaf === "playtests") qaScore = 75;
    if (qaScore > 0) {
      qaCandidates.push({ relPath: st.relPath, score: qaScore });
    }
  }

  artCandidates.sort((a, b) => b.score - a.score || b.imgCount - a.imgCount || a.relPath.localeCompare(b.relPath));
  docsCandidates.sort((a, b) => b.score - a.score || b.mdCount - a.mdCount || a.relPath.localeCompare(b.relPath));
  buildsCandidates.sort((a, b) => b.score - a.score || b.buildCount - a.buildCount || a.relPath.localeCompare(b.relPath));
  qaCandidates.sort((a, b) => b.score - a.score || a.relPath.localeCompare(b.relPath));

  // Ignore empty default art/references scaffold if other real image folders exist
  const nonEmptyArt = artCandidates.filter(c => c.imgCount > 0);
  const topArt = (nonEmptyArt[0] || artCandidates[0])?.relPath || DEFAULT_FOLDERS.artReferences;
  const topDocs = docsCandidates[0]?.relPath || DEFAULT_FOLDERS.docs;
  const topBuilds = buildsCandidates[0]?.relPath || DEFAULT_FOLDERS.builds;
  const topQa = qaCandidates[0]?.relPath || DEFAULT_FOLDERS.qaScreenshots;

  const extraArtFolders = nonEmptyArt
    .map(c => c.relPath)
    .filter(p => p !== topArt && !/^public$|^dist(\/|$)/i.test(p))
    .slice(0, 6);

  return {
    status: 200,
    payload: {
      ok: true,
      targetRoot,
      detected: {
        artReferences: topArt,
        docs: topDocs,
        builds: topBuilds,
        qaScreenshots: topQa
      },
      extraArtFolders,
      candidates: {
        artReferences: artCandidates.slice(0, 8).map(({ relPath, imgCount }) => ({ relPath, imgCount })),
        docs: docsCandidates.slice(0, 8).map(({ relPath, mdCount }) => ({ relPath, mdCount })),
        builds: buildsCandidates.slice(0, 8).map(({ relPath, buildCount }) => ({ relPath, buildCount })),
        qaScreenshots: qaCandidates.slice(0, 6).map(({ relPath }) => ({ relPath }))
      }
    }
  };
}

function installToProject({ targetFolder, includeStarterDocs = true, updateGitignore = true, switchAfterInstall = true, folders = null }) {
  if (typeof targetFolder !== "string" || !targetFolder.trim()) {
    return { status: 400, payload: { ok: false, error: "Please select or enter a target project folder." } };
  }
  const targetRoot = path.resolve(targetFolder.trim());
  if (!fs.existsSync(targetRoot) || !fs.statSync(targetRoot).isDirectory()) {
    return { status: 404, payload: { ok: false, error: `Folder does not exist: ${targetRoot}` } };
  }
  if (targetRoot === TEMPLATE_ROOT) {
    return { status: 400, payload: { ok: false, error: "Select a different game project folder (not the template folder itself)." } };
  }

  const detectedRes = detectProjectFolders(targetRoot);
  const fallbackDetected = detectedRes.status === 200 ? detectedRes.payload.detected : DEFAULT_FOLDERS;
  const resolvedFolders = normalizeFolderConfig(folders || {}, fallbackDetected);

  const copied = [];
  const skipped = [];

  const ensureDir = (rel) => fs.mkdirSync(path.join(targetRoot, rel), { recursive: true });
  ensureDir("studio");
  ensureDir(path.join("studio", ".doc-snapshots"));
  ensureDir(path.join(".agent", "rules"));
  ensureDir(resolvedFolders.artReferences);
  if (includeStarterDocs || fs.existsSync(path.join(targetRoot, resolvedFolders.docs))) {
    ensureDir(resolvedFolders.docs);
  }
  ensureDir(resolvedFolders.builds);
  ensureDir(resolvedFolders.qaScreenshots);

  // Always copy uniquely-named studio engine & rule files
  const alwaysCopy = [
    ["studio/package.json", path.join(TEMPLATE_STUDIO_DIR, "package.json"), path.join(targetRoot, "studio", "package.json")],
    ["studio/server.js", path.join(TEMPLATE_STUDIO_DIR, "server.js"), path.join(targetRoot, "studio", "server.js")],
    ["studio/dashboard.html", path.join(TEMPLATE_STUDIO_DIR, "dashboard.html"), path.join(targetRoot, "studio", "dashboard.html")],
    ["studio/AGENT_POINTER_SNIPPET.md", path.join(TEMPLATE_STUDIO_DIR, "AGENT_POINTER_SNIPPET.md"), path.join(targetRoot, "studio", "AGENT_POINTER_SNIPPET.md")],
    [".agent/rules/studio-tracker.md", path.join(TEMPLATE_ROOT, ".agent", "rules", "studio-tracker.md"), path.join(targetRoot, ".agent", "rules", "studio-tracker.md")]
  ];

  for (const [rel, src, dst] of alwaysCopy) {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
      copied.push(rel);
    }
  }
  const studioPkgDst = path.join(targetRoot, "studio", "package.json");
  if (!fs.existsSync(studioPkgDst)) {
    fs.writeFileSync(studioPkgDst, JSON.stringify({ private: true, type: "commonjs" }, null, 2) + "\n", "utf8");
    copied.push("studio/package.json");
  }

  // Copy launchers only if missing
  for (const launcher of ["start-dashboard.bat", "start-dashboard.sh", "start-dashboard.command"]) {
    const lSrc = path.join(TEMPLATE_ROOT, launcher);
    const lDst = path.join(targetRoot, launcher);
    if (fs.existsSync(lSrc)) {
      if (fs.existsSync(lDst)) skipped.push(`${launcher} (already exists)`);
      else {
        fs.copyFileSync(lSrc, lDst);
        copied.push(launcher);
      }
    }
  }

  // Copy studio/ai-inbox.json only if missing
  const inboxDst = path.join(targetRoot, "studio", "ai-inbox.json");
  if (fs.existsSync(inboxDst)) {
    skipped.push("studio/ai-inbox.json (already exists)");
  } else {
    fs.writeFileSync(inboxDst, JSON.stringify({
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      entries: []
    }, null, 2) + "\n", "utf8");
    copied.push("studio/ai-inbox.json");
  }

  // Copy studio/game-tracker.json if missing, or non-destructively update quickLinks.folders if present
  const trackerSrc = path.join(TEMPLATE_STUDIO_DIR, "game-tracker.json");
  const trackerDst = path.join(targetRoot, "studio", "game-tracker.json");
  if (fs.existsSync(trackerDst)) {
    try {
      const existingTracker = JSON.parse(fs.readFileSync(trackerDst, "utf8"));
      existingTracker.quickLinks = existingTracker.quickLinks || {};
      existingTracker.quickLinks.folders = {
        ...(existingTracker.quickLinks.folders || {}),
        ...resolvedFolders
      };
      existingTracker.updatedAt = new Date().toISOString();
      fs.writeFileSync(trackerDst, JSON.stringify(existingTracker, null, 2) + "\n", "utf8");
      copied.push("studio/game-tracker.json (wired folder paths)");
    } catch {
      skipped.push("studio/game-tracker.json (already exists)");
    }
  } else if (fs.existsSync(trackerSrc)) {
    const templateState = JSON.parse(fs.readFileSync(trackerSrc, "utf8"));
    templateState.updatedAt = new Date().toISOString();
    templateState.game = templateState.game || {};
    templateState.game.projectLinked = true;
    templateState.game.title = path.basename(targetRoot);
    templateState.quickLinks = templateState.quickLinks || {};
    templateState.quickLinks.folders = { ...resolvedFolders };
    if (templateState.quickLinks.latestBuild) {
      templateState.quickLinks.latestBuild.folderPath = resolvedFolders.builds;
      templateState.quickLinks.latestBuild.path = resolvedFolders.builds;
      if (templateState.quickLinks.latestBuild.exeOrBatPath === "builds/test-game.bat") {
        templateState.quickLinks.latestBuild.exeOrBatPath = "";
        templateState.quickLinks.latestBuild.launchTarget = "";
      }
    }
    if (Array.isArray(templateState.quickLinks.artReferences)) {
      const ref0 = templateState.quickLinks.artReferences.find(r => r.id === "art-ref-1");
      if (ref0) ref0.urlOrPath = resolvedFolders.artReferences;
      const extras = detectedRes.status === 200 ? (detectedRes.payload.extraArtFolders || []) : [];
      extras.forEach((extraPath, idx) => {
        if (!templateState.quickLinks.artReferences.some(r => r.urlOrPath === extraPath)) {
          templateState.quickLinks.artReferences.push({
            id: `art-ref-detected-${idx + 1}`,
            label: `Detected Art: ${extraPath}`,
            urlOrPath: extraPath,
            category: "Folder",
            notes: "Auto-detected image folder during Studio Workbench install."
          });
        }
      });
    }
    if (Array.isArray(templateState.quickLinks.documents)) {
      templateState.quickLinks.documents.forEach(doc => {
        if (typeof doc.relPath === "string" && doc.relPath.startsWith("docs/")) {
          doc.relPath = `${resolvedFolders.docs}/${doc.relPath.slice(5)}`;
        }
      });
    }
    fs.writeFileSync(trackerDst, JSON.stringify(templateState, null, 2) + "\n", "utf8");
    copied.push("studio/game-tracker.json");
  }

  // Non-destructively copy missing starter docs + seed snapshots
  if (includeStarterDocs) {
    ensureDir(resolvedFolders.docs);
    const tmplDocsDir = path.join(TEMPLATE_ROOT, "docs");
    const docsSnapPrefix = resolvedFolders.docs.replace(/[\\/]/g, "__");
    if (fs.existsSync(tmplDocsDir)) {
      const files = fs.readdirSync(tmplDocsDir).filter(f => f.endsWith(".md"));
      for (const file of files) {
        const srcDoc = path.join(tmplDocsDir, file);
        const dstDoc = path.join(targetRoot, resolvedFolders.docs, file);
        const snapDst = path.join(targetRoot, "studio", ".doc-snapshots", `${docsSnapPrefix}__${file}`);
        if (fs.existsSync(dstDoc)) {
          skipped.push(`${resolvedFolders.docs}/${file} (already exists)`);
          if (!fs.existsSync(snapDst)) {
            fs.copyFileSync(dstDoc, snapDst);
          }
        } else {
          fs.copyFileSync(srcDoc, dstDoc);
          fs.copyFileSync(srcDoc, snapDst);
          copied.push(`${resolvedFolders.docs}/${file}`);
        }
      }
    }
  }

  // Auto-configure .gitignore cleanly
  let gitignoreUpdated = false;
  if (updateGitignore) {
    const giPath = path.join(targetRoot, ".gitignore");
    const existing = fs.existsSync(giPath) ? fs.readFileSync(giPath, "utf8") : "";
    const lines = existing.split(/\r?\n/).map(l => l.trim());
    if (!lines.includes("studio/*.tmp")) {
      const prefix = existing && !existing.endsWith("\n") ? "\n\n" : existing ? "\n" : "";
      const block = "# Solo Game Studio Workbench temporary atomic-write files\nstudio/*.tmp\n";
      fs.writeFileSync(giPath, existing + prefix + block, "utf8");
      gitignoreUpdated = true;
      copied.push(".gitignore (added studio/*.tmp)");
    } else {
      skipped.push(".gitignore (already ignores studio/*.tmp)");
    }
  }

  if (switchAfterInstall) {
    activeRoot = targetRoot;
    rebindWatchers();
    broadcastUpdate("project-switched");
  }

  return {
    status: 200,
    payload: {
      ok: true,
      targetFolder: targetRoot,
      folders: resolvedFolders,
      copied,
      skipped,
      gitignoreUpdated,
      switched: Boolean(switchAfterInstall)
    }
  };
}

function createNewProject({
  parentFolder,
  projectName,
  genre = "Action / Puzzle",
  engine = "Godot / Unity",
  initGit = true,
  createAgentPointers = true,
  switchAfterInstall = true,
  folders = null
}) {
  const cleanName = typeof projectName === "string" ? projectName.trim() : "";
  if (!cleanName) {
    return { status: 400, payload: { ok: false, error: "Please enter a Game Name." } };
  }

  const baseParent = typeof parentFolder === "string" && parentFolder.trim()
    ? path.resolve(parentFolder.trim())
    : path.dirname(TEMPLATE_ROOT);
  if (!fs.existsSync(baseParent) || !fs.statSync(baseParent).isDirectory()) {
    return { status: 404, payload: { ok: false, error: `Parent folder does not exist: ${baseParent}` } };
  }

  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "my-indie-game";
  const targetRoot = path.join(baseParent, slug);
  if (fs.existsSync(targetRoot)) {
    return {
      status: 409,
      payload: {
        ok: false,
        error: `Folder already exists: ${targetRoot}. Use 'Existing Game Project' mode or pick another name.`
      }
    };
  }

  const resolvedFolders = normalizeFolderConfig(folders || {}, DEFAULT_FOLDERS);
  const created = [];
  const ensureDir = (rel) => fs.mkdirSync(path.join(targetRoot, rel), { recursive: true });
  ensureDir("studio");
  ensureDir(path.join("studio", ".doc-snapshots"));
  ensureDir(path.join(".agent", "rules"));
  ensureDir(resolvedFolders.docs);
  ensureDir(resolvedFolders.artReferences);
  ensureDir(resolvedFolders.builds);
  ensureDir(resolvedFolders.qaScreenshots);

  const copyPairs = [
    ["studio/package.json", path.join(TEMPLATE_STUDIO_DIR, "package.json"), path.join(targetRoot, "studio", "package.json")],
    ["studio/server.js", path.join(TEMPLATE_STUDIO_DIR, "server.js"), path.join(targetRoot, "studio", "server.js")],
    ["studio/dashboard.html", path.join(TEMPLATE_STUDIO_DIR, "dashboard.html"), path.join(targetRoot, "studio", "dashboard.html")],
    ["studio/AGENT_POINTER_SNIPPET.md", path.join(TEMPLATE_STUDIO_DIR, "AGENT_POINTER_SNIPPET.md"), path.join(targetRoot, "studio", "AGENT_POINTER_SNIPPET.md")],
    [".agent/rules/studio-tracker.md", path.join(TEMPLATE_ROOT, ".agent", "rules", "studio-tracker.md"), path.join(targetRoot, ".agent", "rules", "studio-tracker.md")],
    ["start-dashboard.bat", path.join(TEMPLATE_ROOT, "start-dashboard.bat"), path.join(targetRoot, "start-dashboard.bat")],
    ["start-dashboard.sh", path.join(TEMPLATE_ROOT, "start-dashboard.sh"), path.join(targetRoot, "start-dashboard.sh")],
    ["start-dashboard.command", path.join(TEMPLATE_ROOT, "start-dashboard.command"), path.join(targetRoot, "start-dashboard.command")],
    [`${resolvedFolders.builds}/test-game.bat`, path.join(TEMPLATE_ROOT, "builds", "test-game.bat"), path.join(targetRoot, resolvedFolders.builds, "test-game.bat")],
    [`${resolvedFolders.builds}/README.md`, path.join(TEMPLATE_ROOT, "builds", "README.md"), path.join(targetRoot, resolvedFolders.builds, "README.md")],
    [`${resolvedFolders.artReferences}/README.md`, path.join(TEMPLATE_ROOT, "art", "references", "README.md"), path.join(targetRoot, resolvedFolders.artReferences, "README.md")],
    [`${resolvedFolders.qaScreenshots}/README.md`, path.join(TEMPLATE_ROOT, "qa", "screenshots", "README.md"), path.join(targetRoot, resolvedFolders.qaScreenshots, "README.md")]
  ];

  for (const [rel, src, dst] of copyPairs) {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
      created.push(rel);
    }
  }
  const studioPkgDst = path.join(targetRoot, "studio", "package.json");
  if (!fs.existsSync(studioPkgDst)) {
    fs.writeFileSync(studioPkgDst, JSON.stringify({ private: true, type: "commonjs" }, null, 2) + "\n", "utf8");
    created.push("studio/package.json");
  }

  fs.writeFileSync(path.join(targetRoot, "studio", "ai-inbox.json"), JSON.stringify({
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    entries: []
  }, null, 2) + "\n", "utf8");
  created.push("studio/ai-inbox.json");

  const trackerSrc = path.join(TEMPLATE_STUDIO_DIR, "game-tracker.json");
  const trackerState = JSON.parse(fs.readFileSync(trackerSrc, "utf8"));
  trackerState.updatedAt = new Date().toISOString();
  trackerState.game = trackerState.game || {};
  trackerState.game.projectLinked = true;
  trackerState.game.title = cleanName;
  trackerState.game.genre = (genre || "Action / Puzzle").trim();
  trackerState.game.engine = (engine || "Godot / Unity").trim();
  trackerState.game.currentStageIndex = 0;
  trackerState.quickLinks = trackerState.quickLinks || {};
  trackerState.quickLinks.folders = { ...resolvedFolders };
  if (trackerState.quickLinks.latestBuild) {
    trackerState.quickLinks.latestBuild.folderPath = resolvedFolders.builds;
    trackerState.quickLinks.latestBuild.path = resolvedFolders.builds;
    trackerState.quickLinks.latestBuild.exeOrBatPath = `${resolvedFolders.builds}/test-game.bat`;
    trackerState.quickLinks.latestBuild.launchTarget = `${resolvedFolders.builds}/test-game.bat`;
  }
  if (Array.isArray(trackerState.quickLinks.artReferences)) {
    const ref0 = trackerState.quickLinks.artReferences.find(r => r.id === "art-ref-1");
    if (ref0) ref0.urlOrPath = resolvedFolders.artReferences;
  }
  if (Array.isArray(trackerState.quickLinks.documents)) {
    trackerState.quickLinks.documents.forEach(doc => {
      if (typeof doc.relPath === "string" && doc.relPath.startsWith("docs/")) {
        doc.relPath = `${resolvedFolders.docs}/${doc.relPath.slice(5)}`;
      }
    });
  }
  fs.writeFileSync(path.join(targetRoot, "studio", "game-tracker.json"), JSON.stringify(trackerState, null, 2) + "\n", "utf8");
  created.push("studio/game-tracker.json");

  const tmplDocsDir = path.join(TEMPLATE_ROOT, "docs");
  const docsSnapPrefix = resolvedFolders.docs.replace(/[\\/]/g, "__");
  if (fs.existsSync(tmplDocsDir)) {
    const files = fs.readdirSync(tmplDocsDir).filter(f => f.endsWith(".md"));
    for (const file of files) {
      let content = fs.readFileSync(path.join(tmplDocsDir, file), "utf8");
      if (file === "game-bible.md") {
        content = content
          .replace("Working Title:** Untitled Indie Project", `Working Title:** ${cleanName}`)
          .replace("Genre:** Action / Puzzle", `Genre:** ${trackerState.game.genre}`);
      }
      fs.writeFileSync(path.join(targetRoot, resolvedFolders.docs, file), content, "utf8");
      fs.writeFileSync(path.join(targetRoot, "studio", ".doc-snapshots", `${docsSnapPrefix}__${file}`), content, "utf8");
      created.push(`${resolvedFolders.docs}/${file}`);
    }
  }

  fs.writeFileSync(
    path.join(targetRoot, ".gitignore"),
    "# Solo Game Studio Workbench temporary atomic-write files\nstudio/*.tmp\n\n# OS junk\n.DS_Store\nThumbs.db\n",
    "utf8"
  );
  created.push(".gitignore");

  if (createAgentPointers) {
    const ptr = `# Agent Instructions — ${cleanName}\n\nThis repository uses the **Solo Game Studio Workbench** (\`studio/game-tracker.json\`, \`studio/ai-inbox.json\`, and \`${resolvedFolders.docs}/\`).\n\n- Before starting any task, read and follow \`.agent/rules/studio-tracker.md\`.\n- Always check \`studio/ai-inbox.json\` for unread doc edits and follow the Human-Approval Gate (\`"status": "ready_for_review"\`, \`"updatedBy": "ai"\`).\n`;
    fs.writeFileSync(path.join(targetRoot, "AGENTS.md"), ptr, "utf8");
    fs.writeFileSync(path.join(targetRoot, "CLAUDE.md"), ptr, "utf8");
    created.push("AGENTS.md", "CLAUDE.md");
  }

  let gitInitialized = false;
  if (initGit) {
    let gRes = spawnSync("git", ["init", "-b", "main"], { cwd: targetRoot, shell: false });
    if (gRes.status !== 0) {
      gRes = spawnSync("git", ["init"], { cwd: targetRoot, shell: false });
    }
    gitInitialized = gRes.status === 0;
  }

  if (switchAfterInstall) {
    activeRoot = targetRoot;
    rebindWatchers();
    broadcastUpdate("project-switched");
  }

  return {
    status: 200,
    payload: {
      ok: true,
      targetFolder: targetRoot,
      folders: resolvedFolders,
      created,
      gitInitialized,
      switched: Boolean(switchAfterInstall)
    }
  };
}

function listBuildTargets() {
  const buildsRel = getConfiguredFolders().builds;
  const buildsDir = resolveSafePath(buildsRel);
  if (!buildsDir || !fs.existsSync(buildsDir)) {
    return { buildsDir: buildsRel, entries: [], folders: [] };
  }

  const entries = [];
  const folders = [];

  function scan(dir, depth) {
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (depth === 0) {
          const stat = fs.statSync(full);
          folders.push({
            name: item.name,
            relPath: path.relative(activeRoot, full).replace(/\\/g, "/"),
            mtimeMs: stat.mtimeMs
          });
        }
        if (depth < 2) {
          scan(full, depth + 1);
        }
      } else if (item.isFile()) {
        const ext = path.extname(item.name).toLowerCase();
        if (BUILD_LAUNCH_EXTS.has(ext)) {
          const stat = fs.statSync(full);
          const relPath = path.relative(activeRoot, full).replace(/\\/g, "/");
          const folderRelPath = path.relative(activeRoot, path.dirname(full)).replace(/\\/g, "/") || buildsRel;
          entries.push({
            name: item.name,
            relPath,
            folderRelPath,
            ext,
            size: stat.size,
            mtimeMs: stat.mtimeMs
          });
        }
      }
    }
  }

  scan(buildsDir, 0);
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  folders.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { buildsDir: buildsRel, entries, folders };
}

function listArtFiles() {
  let state = null;
  try {
    state = readTracker().state;
  } catch {
    state = null;
  }
  const foldersCfg = getConfiguredFolders(state);
  const candidateRelSet = new Set([foldersCfg.artReferences]);

  const refs = state?.quickLinks?.artReferences || [];
  for (const ref of refs) {
    const raw = typeof ref?.urlOrPath === "string" ? ref.urlOrPath.trim() : "";
    if (!raw || /^https?:\/\//i.test(raw)) continue;
    const resolved = resolveSafePath(raw);
    if (resolved && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      const rel = path.relative(activeRoot, resolved).replace(/\\/g, "/");
      if (rel) candidateRelSet.add(rel);
    }
  }

  const results = [];
  const seenFiles = new Set();
  const scannedFolders = [];

  function scan(dir, depth) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 2) {
        scan(full, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (ART_EXTS.has(ext)) {
          const relPath = path.relative(activeRoot, full).replace(/\\/g, "/");
          if (seenFiles.has(relPath)) continue;
          seenFiles.add(relPath);
          const stat = fs.statSync(full);
          results.push({
            name: entry.name,
            relPath,
            folder: path.dirname(relPath).replace(/\\/g, "/"),
            size: stat.size,
            mtimeMs: stat.mtimeMs
          });
        }
      }
    }
  }

  for (const rel of candidateRelSet) {
    const resolvedDir = resolveSafePath(rel);
    if (resolvedDir && fs.existsSync(resolvedDir) && fs.statSync(resolvedDir).isDirectory()) {
      scannedFolders.push(rel);
      scan(resolvedDir, 0);
    }
  }

  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return {
    primaryFolder: foldersCfg.artReferences,
    folders: scannedFolders.length ? scannedFolders : [foldersCfg.artReferences],
    files: results
  };
}

// AI Document Change Inbox & Diff Helpers
function toRelPath(resolvedPath) {
  return path.relative(activeRoot, resolvedPath).replace(/\\/g, "/");
}

function snapshotFileFor(relPath) {
  const safeName = relPath.replace(/[\\/]/g, "__");
  return path.join(getSnapshotDir(), safeName);
}

function readInbox() {
  const inboxPath = getInboxPath();
  if (!fs.existsSync(inboxPath)) {
    return { schemaVersion: 1, updatedAt: new Date().toISOString(), entries: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(inboxPath, "utf8"));
    if (!parsed || !Array.isArray(parsed.entries)) {
      return { schemaVersion: 1, updatedAt: new Date().toISOString(), entries: [] };
    }
    return parsed;
  } catch {
    return { schemaVersion: 1, updatedAt: new Date().toISOString(), entries: [] };
  }
}

function writeInbox(inbox) {
  const inboxPath = getInboxPath();
  inbox.updatedAt = new Date().toISOString();
  const tmpPath = inboxPath + ".tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(inbox, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, inboxPath);
}

function getUnreadCount(inbox) {
  return (inbox?.entries || []).filter(e => !e.acknowledgedByAI).length;
}

function computeSimpleDiff(oldText, newText) {
  const a = String(oldText || "").replace(/\r\n/g, "\n").split("\n");
  const b = String(newText || "").replace(/\r\n/g, "\n").split("\n");

  const headingsForLine = (lines) => {
    const map = new Array(lines.length).fill("");
    let cur = "";
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s{0,3}(#{1,3})\s+(.+?)\s*$/);
      if (m) cur = m[2];
      map[i] = cur;
    }
    return map;
  };

  const headingsA = headingsForLine(a);
  const headingsB = headingsForLine(b);
  const changedHeadingsSet = new Set();
  const diffLines = [];
  let addedLines = 0;
  let removedLines = 0;

  if (a.length <= 800 && b.length <= 800) {
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (a[i] === b[j]) dp[i][j] = 1 + dp[i + 1][j + 1];
        else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }

    let i = 0;
    let j = 0;
    while (i < m || j < n) {
      if (i < m && j < n && a[i] === b[j]) {
        i++;
        j++;
      } else if (j < n && (i === m || dp[i][j + 1] >= dp[i + 1][j])) {
        addedLines++;
        if (headingsB[j]) changedHeadingsSet.add(headingsB[j]);
        if (diffLines.length < 80) diffLines.push(`+ ${b[j]}`);
        j++;
      } else {
        removedLines++;
        if (headingsA[i]) changedHeadingsSet.add(headingsA[i]);
        if (diffLines.length < 80) diffLines.push(`- ${a[i]}`);
        i++;
      }
    }
  } else {
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      if (a[i] !== b[i]) {
        if (i < a.length) {
          removedLines++;
          if (headingsA[i]) changedHeadingsSet.add(headingsA[i]);
          if (diffLines.length < 80) diffLines.push(`- ${a[i]}`);
        }
        if (i < b.length) {
          addedLines++;
          if (headingsB[i]) changedHeadingsSet.add(headingsB[i]);
          if (diffLines.length < 80) diffLines.push(`+ ${b[i]}`);
        }
      }
    }
  }

  return {
    addedLines,
    removedLines,
    changedHeadings: Array.from(changedHeadingsSet).slice(0, 8),
    diffSnippet: diffLines.join("\n")
  };
}

function recordDocChange(relPath, newContent, source = "dashboard") {
  fs.mkdirSync(getSnapshotDir(), { recursive: true });
  const snapPath = snapshotFileFor(relPath);
  const oldContent = fs.existsSync(snapPath) ? fs.readFileSync(snapPath, "utf8") : "";
  const normOld = oldContent.replace(/\r\n/g, "\n");
  const normNew = String(newContent || "").replace(/\r\n/g, "\n");

  const inbox = readInbox();
  if (normOld === normNew) {
    const before = inbox.entries.length;
    inbox.entries = inbox.entries.filter(e => !(e.relPath === relPath && !e.acknowledgedByAI));
    if (inbox.entries.length !== before) {
      writeInbox(inbox);
      broadcastUpdate("inbox-change");
    }
    return { changed: false, inbox };
  }

  const diff = computeSimpleDiff(normOld, normNew);
  const nowIso = new Date().toISOString();
  const existingIdx = inbox.entries.findIndex(e => e.relPath === relPath && !e.acknowledgedByAI);

  if (existingIdx >= 0) {
    const cur = inbox.entries[existingIdx];
    cur.source = source;
    cur.updatedAt = nowIso;
    cur.addedLines = diff.addedLines;
    cur.removedLines = diff.removedLines;
    cur.changedHeadings = diff.changedHeadings;
    cur.diffSnippet = diff.diffSnippet;
    inbox.entries.splice(existingIdx, 1);
    inbox.entries.unshift(cur);
  } else {
    inbox.entries.unshift({
      id: "chg-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      relPath,
      source,
      updatedAt: nowIso,
      addedLines: diff.addedLines,
      removedLines: diff.removedLines,
      changedHeadings: diff.changedHeadings,
      diffSnippet: diff.diffSnippet,
      acknowledgedByAI: false,
      acknowledgedAt: null
    });
  }

  writeInbox(inbox);
  broadcastUpdate("inbox-change");
  return { changed: true, inbox };
}

// SSE client registry & dynamic watchers
const sseClients = new Set();
let studioWatcher = null;
let docsWatcher = null;
let watchTimer = null;
const recentDocWrites = new Map();
const docWatchTimers = new Map();

function broadcastUpdate(reason = "file-change") {
  let payload = { reason, timestamp: Date.now(), activeRoot };
  try {
    const stat = fs.statSync(getTrackerPath());
    payload.mtimeMs = stat.mtimeMs;
  } catch {
    // Ignore transient stat error during atomic rename
  }
  const msg = `event: update\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

function rebindWatchers() {
  if (studioWatcher) {
    try { studioWatcher.close(); } catch {}
    studioWatcher = null;
  }
  if (docsWatcher) {
    try { docsWatcher.close(); } catch {}
    docsWatcher = null;
  }

  const studioDir = getStudioDir();
  if (fs.existsSync(studioDir)) {
    try {
      studioWatcher = fs.watch(studioDir, (eventType, filename) => {
        if (!filename || filename === "game-tracker.json" || filename === "ai-inbox.json") {
          clearTimeout(watchTimer);
          watchTimer = setTimeout(() => broadcastUpdate("disk-watch"), 150);
        }
      });
    } catch (err) {
      console.warn("Studio watcher unavailable:", err.message);
    }
  }

  const docsDir = getDocsDir();
  if (fs.existsSync(docsDir)) {
    try {
      docsWatcher = fs.watch(docsDir, { recursive: false }, (eventType, filename) => {
        if (!filename) return;
        const ext = path.extname(filename).toLowerCase();
        if (!DOC_EXTS.has(ext)) return;
        const fullPath = path.join(docsDir, filename);
        const relPath = toRelPath(fullPath);

        clearTimeout(docWatchTimers.get(relPath));
        docWatchTimers.set(relPath, setTimeout(() => {
          const lastSelf = recentDocWrites.get(relPath) || 0;
          if (Date.now() - lastSelf < 1000) return;
          if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return;
          try {
            const content = fs.readFileSync(fullPath, "utf8");
            recordDocChange(relPath, content, "external");
          } catch {
            // Ignore transient read error during external editor atomic save
          }
        }, 300));
      });
    } catch (err) {
      console.warn("Docs watcher unavailable:", err.message);
    }
  }
}

rebindWatchers();

setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(": heartbeat\n\n");
    } catch {
      sseClients.delete(res);
    }
  }
}, 25000).unref();

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${HOST}:${boundPort}`);
  const pathname = parsedUrl.pathname;

  try {
    if (req.method === "GET" && pathname === "/") {
      const html = fs.readFileSync(getDashboardPath(), "utf8");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end(html);
      return;
    }

    if (req.method === "GET" && pathname === "/api/state") {
      const { state, mtimeMs } = readTracker();
      sendJson(res, 200, {
        state,
        meta: {
          projectRoot: activeRoot,
          templateRoot: TEMPLATE_ROOT,
          isTemplateRoot: activeRoot === TEMPLATE_ROOT,
          trackerPath: getTrackerPath(),
          port: boundPort,
          mtimeMs
        }
      });
      return;
    }

    if (req.method === "PUT" && pathname === "/api/state") {
      const rawBody = await readRequestBody(req);
      let nextState;
      try {
        nextState = JSON.parse(rawBody);
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
        return;
      }

      if (!nextState || typeof nextState !== "object" || !nextState.game || !Array.isArray(nextState.stages) || nextState.stages.length !== 8) {
        sendJson(res, 400, { ok: false, error: "Invalid tracker state schema" });
        return;
      }

      const prevDocsDir = getDocsDir();
      const trackerPath = getTrackerPath();
      nextState.updatedAt = new Date().toISOString();
      const tmpPath = trackerPath + ".tmp";
      fs.writeFileSync(tmpPath, JSON.stringify(nextState, null, 2) + "\n", "utf8");
      fs.renameSync(tmpPath, trackerPath);
      if (getDocsDir() !== prevDocsDir) {
        rebindWatchers();
      }
      const stat = fs.statSync(trackerPath);
      sendJson(res, 200, { ok: true, updatedAt: nextState.updatedAt, mtimeMs: stat.mtimeMs });
      return;
    }

    if (req.method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive"
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, activeRoot })}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (req.method === "GET" && pathname === "/api/list-sibling-projects") {
      sendJson(res, 200, listSiblingProjects());
      return;
    }

    if (req.method === "GET" && pathname === "/api/detect-project-folders") {
      const reqPath = parsedUrl.searchParams.get("path") || "";
      const resData = detectProjectFolders(reqPath);
      sendJson(res, resData.status, resData.payload);
      return;
    }

    if (req.method === "GET" && pathname === "/api/browse-dirs") {
      const reqPath = parsedUrl.searchParams.get("path") || "";
      const resData = browseDirectories(reqPath);
      sendJson(res, resData.status, resData.payload);
      return;
    }

    if (req.method === "POST" && pathname === "/api/mkdir") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }
      const resData = createSubdirectory(body.parentPath, body.folderName);
      sendJson(res, resData.status, resData.payload);
      return;
    }

    if (req.method === "POST" && pathname === "/api/install-to-project") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }
      const resData = installToProject(body);
      sendJson(res, resData.status, resData.payload);
      return;
    }

    if (req.method === "POST" && pathname === "/api/create-new-project") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }
      const resData = createNewProject(body);
      sendJson(res, resData.status, resData.payload);
      return;
    }

    if (req.method === "POST" && pathname === "/api/switch-project") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }

      const target = typeof body.targetFolder === "string" && body.targetFolder.trim()
        ? path.resolve(body.targetFolder.trim())
        : TEMPLATE_ROOT;
      const trackerCheck = path.join(target, "studio", "game-tracker.json");
      if (!fs.existsSync(trackerCheck)) {
        sendJson(res, 404, { ok: false, error: `No studio/game-tracker.json found in ${target}` });
        return;
      }

      activeRoot = target;
      rebindWatchers();
      broadcastUpdate("project-switched");
      sendJson(res, 200, { ok: true, activeRoot });
      return;
    }

    if (req.method === "GET" && pathname === "/api/list-art") {
      sendJson(res, 200, listArtFiles());
      return;
    }

    if (req.method === "GET" && pathname === "/api/list-builds") {
      sendJson(res, 200, listBuildTargets());
      return;
    }

    if (req.method === "GET" && pathname === "/api/doc") {
      const reqPath = parsedUrl.searchParams.get("path") || "";
      const resolved = resolveSafePath(reqPath);
      if (!resolved) {
        sendJson(res, 403, { ok: false, error: "Forbidden: path outside project root" });
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      if (!DOC_EXTS.has(ext)) {
        sendJson(res, 403, { ok: false, error: "Only .md and .txt documents are supported." });
        return;
      }
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        sendJson(res, 404, { ok: false, error: `Document not found: ${reqPath}` });
        return;
      }
      const relPath = toRelPath(resolved);
      const content = fs.readFileSync(resolved, "utf8");
      const stat = fs.statSync(resolved);
      const inbox = readInbox();
      const hasUnread = inbox.entries.some(e => e.relPath === relPath && !e.acknowledgedByAI);
      sendJson(res, 200, { ok: true, relPath, content, mtimeMs: stat.mtimeMs, hasUnread });
      return;
    }

    if (req.method === "PUT" && pathname === "/api/doc") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = JSON.parse(rawBody);
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
        return;
      }

      const reqPath = typeof body.path === "string" ? body.path.trim() : "";
      const content = typeof body.content === "string" ? body.content : null;
      if (!reqPath || content === null) {
        sendJson(res, 400, { ok: false, error: "Missing path or content" });
        return;
      }

      const resolved = resolveSafePath(reqPath);
      if (!resolved) {
        sendJson(res, 403, { ok: false, error: "Forbidden: path outside project root" });
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      if (!DOC_EXTS.has(ext)) {
        sendJson(res, 403, { ok: false, error: "Only .md and .txt documents can be edited." });
        return;
      }
      if (!fs.existsSync(resolved) && !body.createIfMissing) {
        sendJson(res, 404, { ok: false, error: `Document not found: ${reqPath}` });
        return;
      }

      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      const relPath = toRelPath(resolved);
      recentDocWrites.set(relPath, Date.now());
      const tmpPath = resolved + ".tmp";
      fs.writeFileSync(tmpPath, content, "utf8");
      fs.renameSync(tmpPath, resolved);

      const result = recordDocChange(relPath, content, "dashboard");
      sendJson(res, 200, {
        ok: true,
        relPath,
        changed: result.changed,
        unreadCount: getUnreadCount(result.inbox),
        inbox: result.inbox
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/open-doc-external") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }
      const reqPath = typeof body.path === "string" ? body.path.trim() : "";
      const resolved = resolveSafePath(reqPath);
      if (!resolved) {
        sendJson(res, 403, { ok: false, error: "Forbidden: path outside project root" });
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      if (!DOC_EXTS.has(ext)) {
        sendJson(res, 403, { ok: false, error: "Only .md and .txt files can be opened." });
        return;
      }
      if (!fs.existsSync(resolved)) {
        sendJson(res, 404, { ok: false, error: `Document not found: ${reqPath}` });
        return;
      }
      openWithOS(resolved);
      sendJson(res, 200, { ok: true, opened: resolved });
      return;
    }

    if (req.method === "GET" && pathname === "/api/inbox") {
      const inbox = readInbox();
      sendJson(res, 200, { ok: true, inbox, unreadCount: getUnreadCount(inbox) });
      return;
    }

    if (req.method === "POST" && pathname === "/api/inbox/ack") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }

      const inbox = readInbox();
      const nowIso = new Date().toISOString();
      fs.mkdirSync(getSnapshotDir(), { recursive: true });

      inbox.entries.forEach(entry => {
        if (!entry.acknowledgedByAI && (body.all || (body.id && entry.id === body.id))) {
          entry.acknowledgedByAI = true;
          entry.acknowledgedAt = nowIso;
          const docResolved = resolveSafePath(entry.relPath);
          if (docResolved && fs.existsSync(docResolved)) {
            fs.writeFileSync(snapshotFileFor(entry.relPath), fs.readFileSync(docResolved, "utf8"), "utf8");
          }
        }
      });

      writeInbox(inbox);
      broadcastUpdate("inbox-ack");
      sendJson(res, 200, { ok: true, unreadCount: getUnreadCount(inbox), inbox });
      return;
    }

    if (req.method === "GET" && pathname === "/api/local-file") {
      const reqPath = parsedUrl.searchParams.get("path") || "";
      const resolved = resolveSafePath(reqPath);
      if (!resolved) {
        sendJson(res, 403, { ok: false, error: "Forbidden: path outside project root" });
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      if (!ALLOWED_LOCAL_EXTS.has(ext)) {
        sendJson(res, 403, { ok: false, error: "Forbidden file type" });
        return;
      }
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        sendJson(res, 404, { ok: false, error: "File not found" });
        return;
      }
      const data = fs.readFileSync(resolved);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      res.end(data);
      return;
    }

    if (req.method === "POST" && pathname === "/api/open-folder") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }

      const { state } = readTracker();
      const foldersCfg = getConfiguredFolders(state);
      const folderKey = typeof body.folderKey === "string" ? body.folderKey.trim() : "";
      let requested = typeof body.targetPath === "string" ? body.targetPath.trim() : "";
      if (!requested && folderKey && folderKey !== "root" && foldersCfg[folderKey]) {
        requested = foldersCfg[folderKey];
      }

      let resolved = null;
      if (requested === "") {
        const customRoot = state.quickLinks?.projectFolder?.trim();
        if (customRoot && path.isAbsolute(customRoot) && fs.existsSync(customRoot) && fs.statSync(customRoot).isDirectory()) {
          resolved = path.resolve(customRoot);
        } else {
          resolved = activeRoot;
        }
      } else {
        resolved = resolveSafePath(requested);
        if (!resolved && state.quickLinks?.projectFolder && path.resolve(requested) === path.resolve(state.quickLinks.projectFolder)) {
          resolved = path.resolve(requested);
        }
      }

      if (!resolved) {
        sendJson(res, 403, { ok: false, error: "Path must stay inside project root" });
        return;
      }

      const autoCreatable = new Set([
        resolveSafePath(foldersCfg.artReferences),
        resolveSafePath(foldersCfg.builds),
        resolveSafePath(foldersCfg.qaScreenshots),
        resolveSafePath(foldersCfg.docs)
      ].filter(Boolean));
      if (!fs.existsSync(resolved) && autoCreatable.has(resolved)) {
        fs.mkdirSync(resolved, { recursive: true });
      }
      if (!fs.existsSync(resolved)) {
        sendJson(res, 404, { ok: false, error: `Folder not found: ${requested || activeRoot}` });
        return;
      }

      openWithOS(resolved);
      sendJson(res, 200, { ok: true, opened: resolved, relPath: toRelPath(resolved) || "." });
      return;
    }

    if (req.method === "POST" && pathname === "/api/run-test") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }

      const targetPath = typeof body.targetPath === "string" ? body.targetPath.trim() : "";
      if (!targetPath) {
        sendJson(res, 400, { ok: false, error: "Missing targetPath" });
        return;
      }

      const resolved = resolveSafePath(targetPath);
      if (!resolved) {
        sendJson(res, 403, { ok: false, error: "Forbidden: targetPath must stay inside project root." });
        return;
      }

      const ext = path.extname(resolved).toLowerCase();
      if (!BUILD_LAUNCH_EXTS.has(ext)) {
        sendJson(res, 403, { ok: false, error: "Only .exe, .bat, .cmd, or .html files can be launched." });
        return;
      }

      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        sendJson(res, 404, { ok: false, error: `Test target not found: ${targetPath}` });
        return;
      }

      launchExecutableOrScript(resolved);
      sendJson(res, 200, { ok: true, launched: resolved, folder: path.dirname(resolved) });
      return;
    }

    if (req.method === "POST" && pathname === "/api/launch-build") {
      const rawBody = await readRequestBody(req);
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }

      const { state } = readTracker();
      const lb = state.quickLinks?.latestBuild || {};
      const mode = body.mode || "auto";
      const urlVal = (lb.url || "").trim();
      const exeRel = (lb.exeOrBatPath || lb.launchTarget || "").trim();
      const folderRel = (lb.folderPath || lb.path || getConfiguredFolders(state).builds).trim();

      if (mode === "folder") {
        const resolvedFolder = resolveSafePath(folderRel);
        if (!resolvedFolder) {
          sendJson(res, 403, { ok: false, error: "Build folder path must stay inside project root." });
          return;
        }
        if (!fs.existsSync(resolvedFolder)) {
          sendJson(res, 404, { ok: false, error: `Build folder not found: ${folderRel}` });
          return;
        }
        openWithOS(resolvedFolder);
        sendJson(res, 200, { ok: true, mode: "folder", opened: resolvedFolder });
        return;
      }

      if (mode === "url" || (mode === "auto" && !exeRel && urlVal)) {
        if (urlVal && (urlVal.startsWith("http://") || urlVal.startsWith("https://"))) {
          sendJson(res, 200, { ok: true, mode: "url", url: urlVal });
          return;
        }
        sendJson(res, 400, { ok: false, error: "No valid WebGL URL configured." });
        return;
      }

      const targetRel = exeRel || folderRel;
      if (!targetRel) {
        sendJson(res, 400, { ok: false, error: "No build path, .exe/.bat, or WebGL URL configured yet." });
        return;
      }

      const resolved = resolveSafePath(targetRel);
      if (!resolved) {
        sendJson(res, 403, { ok: false, error: "Build path must stay inside project root." });
        return;
      }
      if (!fs.existsSync(resolved)) {
        sendJson(res, 404, { ok: false, error: `Build target not found: ${targetRel}` });
        return;
      }

      if (fs.statSync(resolved).isFile()) {
        const ext = path.extname(resolved).toLowerCase();
        if (!BUILD_LAUNCH_EXTS.has(ext)) {
          sendJson(res, 403, { ok: false, error: "Only .exe, .bat, .cmd, or .html files can be launched." });
          return;
        }
        launchExecutableOrScript(resolved);
      } else {
        openWithOS(resolved);
      }
      sendJson(res, 200, { ok: true, mode: "exe", launched: resolved });
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message || "Internal server error" });
  }
});

function startServer(port, attemptsLeft = 20) {
  const onError = (err) => {
    if (err.code === "EADDRINUSE" && attemptsLeft > 0) {
      console.warn(`Port ${port} is busy, trying ${port + 1}...`);
      server.removeListener("listening", onListening);
      startServer(port + 1, attemptsLeft - 1);
      return;
    }
    console.error("Failed to start Solo Game Studio server:", err.message);
    process.exit(1);
  };

  const onListening = () => {
    server.removeListener("error", onError);
    boundPort = port;
    const url = `http://${HOST}:${boundPort}`;
    console.log(`Solo Game Studio Dashboard running at ${url}`);
    console.log(`Active root: ${activeRoot}`);
    console.log(`Tracker file: ${getTrackerPath()}`);
    if (AUTO_OPEN) {
      openUrlInBrowser(url);
    }
  };

  server.once("error", onError);
  server.once("listening", onListening);
  server.listen(port, HOST);
}

startServer(BASE_PORT, 20);
