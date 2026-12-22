import express from "express";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applicationDefault, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const firebaseConfig = JSON.parse(
  readFileSync(path.join(__dirname, "firebase-applet-config.json"), "utf8")
);

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      credential: applicationDefault(),
      projectId: firebaseConfig.projectId,
    });

const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonParse(raw, fallback) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

async function fetchPublicPageByHandle(rawHandle) {
  const clean = String(rawHandle ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@/, "");
  if (!/^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/.test(clean)) return null;

  const handleSnap = await adminDb.collection("handles").doc(clean).get();
  if (!handleSnap.exists) return null;
  const ownerId = handleSnap.data()?.ownerId;
  if (!ownerId || typeof ownerId !== "string") return null;

  const pageSnap = await adminDb.collection("pages").doc(ownerId).get();
  if (!pageSnap.exists) return null;
  const d = pageSnap.data();
  if (!d || d.isPublished !== true || d.handle !== clean) return null;

  return {
    handle: d.handle,
    displayName: String(d.displayName ?? ""),
    tagline: String(d.tagline ?? ""),
    bio: String(d.bio ?? ""),
    avatarInitials: String(d.avatarInitials ?? ""),
    avatarUrl: String(d.avatarUrl ?? ""),
    theme: String(d.theme ?? "obsidian"),
    featuredTitle: String(d.featuredTitle ?? ""),
    featuredUrl: String(d.featuredUrl ?? ""),
    releases: safeJsonParse(d.releasesJson, []),
    links: safeJsonParse(d.linksJson, []),
  };
}

// Public read endpoint: serves only non-PII published artist pages
app.get("/api/public/pages/:handle", async (req, res) => {
  try {
    const page = await fetchPublicPageByHandle(req.params.handle);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ page });
  } catch (err) {
    console.error("Failed to load public page:", err);
    res.status(500).json({ error: "Could not load page right now" });
  }
});

// Public directory of recent published artist pages (non-PII fields only)
app.get("/api/public/discover", async (_req, res) => {
  try {
    const snap = await adminDb
      .collection("pages")
      .where("isPublished", "==", true)
      .limit(12)
      .get();
    const items = snap.docs.map((doc) => {
      const d = doc.data();
      return {
        handle: String(d.handle ?? ""),
        displayName: String(d.displayName ?? ""),
        tagline: String(d.tagline ?? ""),
        avatarInitials: String(d.avatarInitials ?? ""),
        avatarUrl: String(d.avatarUrl ?? ""),
        theme: String(d.theme ?? "obsidian"),
      };
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ items });
  } catch {
    res.json({ items: [] });
  }
});

function renderShell({ title, description, initialPage = null }) {
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);
  const bootstrap = initialPage
    ? `<script id="__INITIAL_PAGE__" type="application/json">${JSON.stringify(initialPage).replace(/</g, "\\u003c")}</script>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <meta name="description" content="${safeDesc}" />
  <meta property="og:type" content="profile" />
  <meta property="og:title" content="${safeTitle}" />
  <meta property="og:description" content="${safeDesc}" />
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <div id="root"></div>
  ${bootstrap}
  <script type="module" src="/app.js"></script>
</body>
</html>`;
}

// Public /@handle and /u/:handle routes with server-injected OpenGraph metadata
app.get(["/@:handle", "/u/:handle"], async (req, res) => {
  let page = null;
  try {
    page = await fetchPublicPageByHandle(req.params.handle);
  } catch {
    page = null;
  }
  const title = page
    ? `${page.displayName} (@${page.handle}) | StageBio`
    : `@${req.params.handle} | StageBio`;
  const description = page
    ? page.tagline || page.bio || `Listen to ${page.displayName}'s music and links.`
    : "Artist bio and music smart-links on StageBio.";
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(renderShell({ title, description, initialPage: page }));
});

app.get("/{*splat}", (_req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(
    renderShell({
      title: "StageBio — Music Smart-Links & Artist Bio Pages",
      description:
        "Claim your /@handle, embed Spotify and YouTube releases, and share multi-platform streaming buttons in one link.",
    })
  );
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";
app.listen(port, host, () => {
  console.log(`StageBio running at http://localhost:${port}`);
});
