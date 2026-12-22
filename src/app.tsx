import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/instrument-serif";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource-variable/plus-jakarta-sans";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import {
  STREAMING_PLATFORMS,
  parseMusicEmbed,
  type ArtistPageData,
  type CustomLink,
  type PlatformKey,
  type SleeveTheme,
  type SmartRelease,
} from "./embed-utils";
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
  signInCreatorWithGoogle,
  signOutCreator,
} from "./firebase-client";

const STARTER_DRAFT: ArtistPageData = {
  handle: "yourname",
  displayName: "Your Artist Name",
  tagline: "Producer · Vocalist · Independent Artist",
  bio: "New releases, streaming links and studio sessions in one place.",
  avatarInitials: "YA",
  avatarUrl: "",
  theme: "obsidian",
  featuredTitle: "Featured stream",
  featuredUrl: "https://open.spotify.com/track/1arSni2LyqUTpsqsu9eBwe",
  releases: [
    {
      id: "rel-1",
      title: "Midnight Single",
      subtitle: "Out everywhere · Choose your music app",
      embedUrl: "",
      platforms: {
        spotify: "https://open.spotify.com/artist/4fsTDaHeTk9ZS5MBLwrLF7",
        youtubeMusic: "https://music.youtube.com/",
        appleMusic: "https://music.apple.com/",
        jiosaavn: "https://www.jiosaavn.com/",
      },
    },
  ],
  links: [
    {
      id: "lnk-1",
      label: "Book a Studio Session",
      sublabel: "Production, mixing & mastering inquiries",
      url: "https://www.instagram.com/",
    },
  ],
  isPublished: true,
};

const THEMES: { id: SleeveTheme; name: string; colors: [string, string, string] }[] = [
  { id: "obsidian", name: "Obsidian Brass", colors: ["#0e0d11", "#18161d", "#e09f3e"] },
  { id: "crimson", name: "Red Pressing", colors: ["#13090c", "#211116", "#e26d5c"] },
  { id: "emerald", name: "Backstage Green", colors: ["#07120e", "#10201a", "#44c98f"] },
  { id: "paper", name: "Liner Notes", colors: ["#f4eee2", "#eae1d0", "#b85d19"] },
];

function sanitizeHandle(raw: string) {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/^[-_]+/, "")
    .slice(0, 30);
}

function isValidHandleFormat(h: string) {
  return /^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/.test(h);
}

function normalizeUrl(raw: string) {
  const t = raw.trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t.replace(/^https?:\/\//i, (m) => m.toLowerCase());
  return `https://${t}`;
}

function computeInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SB";
  return parts
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

/* ------------------------------------------------------------------ */
/* Shared Artist Sleeve Renderer (used in Preview & Public /@handle)  */
/* ------------------------------------------------------------------ */
function ArtistSleeve({
  page,
  isPreview = false,
}: {
  page: ArtistPageData;
  isPreview?: boolean;
}) {
  const [openReleases, setOpenReleases] = useState<Record<string, boolean>>(() => {
    const first = page.releases[0]?.id;
    return first ? { [first]: true } : {};
  });
  const [copied, setCopied] = useState(false);

  const featuredEmbed = parseMusicEmbed(page.featuredUrl);
  const initials = (page.avatarInitials || computeInitials(page.displayName)).slice(0, 4);

  async function sharePage() {
    const url = `${window.location.origin}/@${page.handle}`;
    if (navigator.share && !isPreview) {
      try {
        await navigator.share({ title: page.displayName, url });
        return;
      } catch {
        // Fall back to clipboard
      }
    }
    await navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className={`sleeve-page theme-${page.theme}`}>
      <div className="sleeve-inner">
        <header className="sleeve-header">
          <div className="sleeve-avatar">
            {page.avatarUrl ? (
              <img src={page.avatarUrl} alt={page.displayName} />
            ) : (
              <span aria-hidden="true">{initials}</span>
            )}
          </div>
          <h1 className="sleeve-name">{page.displayName || "Artist Name"}</h1>
          {page.tagline && <p className="sleeve-tagline">{page.tagline}</p>}
          {page.bio && <p className="sleeve-bio">{page.bio}</p>}
        </header>

        {featuredEmbed && (
          <section aria-label={page.featuredTitle || "Featured player"}>
            {page.featuredTitle && <p className="sleeve-section-label">{page.featuredTitle}</p>}
            <div className="embed-card">
              <iframe
                src={featuredEmbed.embedUrl}
                height={featuredEmbed.height}
                title={page.featuredTitle || `${page.displayName} player`}
                loading="lazy"
                allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
              />
            </div>
          </section>
        )}

        {page.releases.length > 0 && (
          <section aria-label="Music smart-links">
            <p className="sleeve-section-label">Music releases</p>
            {page.releases.map((rel) => {
              const relEmbed = parseMusicEmbed(rel.embedUrl);
              const activePlatforms = STREAMING_PLATFORMS.filter((p) => {
                const u = rel.platforms[p.key];
                return Boolean(u && u.trim());
              });
              const isOpen = openReleases[rel.id] ?? true;

              return (
                <article key={rel.id} className="release-card">
                  <div className="release-top">
                    <div>
                      <h2 className="release-title">{rel.title || "Untitled release"}</h2>
                      {rel.subtitle && <p className="release-sub">{rel.subtitle}</p>}
                    </div>
                    {activePlatforms.length > 0 && (
                      <button
                        type="button"
                        className="release-toggle"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setOpenReleases((prev) => ({ ...prev, [rel.id]: !isOpen }))
                        }
                      >
                        {isOpen ? "Hide apps" : `Listen (${activePlatforms.length})`}
                      </button>
                    )}
                  </div>

                  {relEmbed && (
                    <div className="embed-card" style={{ marginTop: "0.85rem", marginBottom: 0 }}>
                      <iframe
                        src={relEmbed.embedUrl}
                        height={relEmbed.height}
                        title={`${rel.title} player`}
                        loading="lazy"
                        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                      />
                    </div>
                  )}

                  {isOpen && activePlatforms.length > 0 && (
                    <ul className="platform-list">
                      {activePlatforms.map((plat) => {
                        const href = normalizeUrl(rel.platforms[plat.key] || "");
                        return (
                          <li key={plat.key}>
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="platform-row"
                            >
                              <span className="platform-name">{plat.label}</span>
                              <span className="platform-cta">{plat.cta}</span>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </article>
              );
            })}
          </section>
        )}

        {page.links.length > 0 && (
          <section aria-label="Links">
            <p className="sleeve-section-label">Links</p>
            {page.links
              .filter((l) => l.label.trim() && l.url.trim())
              .map((lnk) => (
                <a
                  key={lnk.id}
                  href={normalizeUrl(lnk.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bio-link"
                >
                  <span>
                    <span className="bio-link-title">{lnk.label}</span>
                    {lnk.sublabel && <span className="bio-link-sub">{lnk.sublabel}</span>}
                  </span>
                  <span aria-hidden="true" style={{ color: "var(--sleeve-accent)", fontWeight: 700 }}>
                    ↗
                  </span>
                </a>
              ))}
          </section>
        )}

        <footer className="sleeve-footer">
          <button type="button" onClick={sharePage} className="sleeve-share-btn">
            {copied ? "Copied /@" + page.handle + " link" : "Share /@" + page.handle}
          </button>
          {!isPreview && (
            <a href="/" className="sleeve-credit">
              Create your artist page on StageBio
            </a>
          )}
        </footer>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Public /@handle Viewer Route                                       */
/* ------------------------------------------------------------------ */
function PublicProfileRoute({ handle }: { handle: string }) {
  const [page, setPage] = useState<ArtistPageData | null>(() => {
    const el = document.getElementById("__INITIAL_PAGE__");
    if (!el?.textContent) return null;
    try {
      const parsed = JSON.parse(el.textContent);
      return parsed ? { ...parsed, isPublished: true } : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(() => page === null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (page && page.handle === handle) return;
    let active = true;
    setLoading(true);
    fetch(`/api/public/pages/${encodeURIComponent(handle)}`)
      .then(async (r) => {
        if (!r.ok) {
          if (active) setNotFound(true);
          return;
        }
        const body = await r.json();
        if (active && body.page) {
          setPage({ ...body.page, isPublished: true });
        }
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [handle]);

  if (loading) {
    return (
      <div className="sleeve-page theme-obsidian">
        <div className="sleeve-inner" style={{ textAlign: "center", paddingTop: "4rem" }}>
          <p style={{ color: "var(--muted)" }}>Loading @{handle}…</p>
        </div>
      </div>
    );
  }

  if (notFound || !page) {
    return (
      <div className="sleeve-page theme-obsidian">
        <div className="sleeve-inner" style={{ textAlign: "center", paddingTop: "4rem" }}>
          <h1 className="sleeve-name">@{handle} isn’t claimed yet.</h1>
          <p className="sleeve-bio" style={{ marginTop: "1rem" }}>
            Want this handle for your music releases and smart-links? Claim it in under a minute.
          </p>
          <div style={{ marginTop: "1.8rem" }}>
            <a href={`/?claim=${encodeURIComponent(handle)}`} className="btn btn-primary">
              Claim @{handle}
            </a>
          </div>
        </div>
      </div>
    );
  }

  return <ArtistSleeve page={page} />;
}

/* ------------------------------------------------------------------ */
/* Studio Builder & Editor (/) — No Login Wall, Sign-In on Save       */
/* ------------------------------------------------------------------ */
function StudioEditor() {
  const [user, setUser] = useState<User | null>(null);
  const [savedHandle, setSavedHandle] = useState<string | null>(null);
  const [hasExistingDoc, setHasExistingDoc] = useState(false);
  const [draft, setDraft] = useState<ArtistPageData>(() => {
    const claim = new URLSearchParams(window.location.search).get("claim");
    if (claim) {
      const cleaned = sanitizeHandle(claim);
      if (cleaned) return { ...STARTER_DRAFT, handle: cleaned };
    }
    return STARTER_DRAFT;
  });

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [browserOpenUrl, setBrowserOpenUrl] = useState<string | null>(null);
  const [handleStatus, setHandleStatus] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    let unsubDoc: Unsubscribe | null = null;
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      unsubDoc?.();
      unsubDoc = null;
      setUser(nextUser);

      if (!nextUser) {
        setSavedHandle(null);
        setHasExistingDoc(false);
        return;
      }

      unsubDoc = onSnapshot(
        doc(db, "pages", nextUser.uid),
        (snap) => {
          if (!snap.exists()) {
            setHasExistingDoc(false);
            setSavedHandle(null);
            return;
          }
          const d = snap.data();
          setHasExistingDoc(true);
          setSavedHandle(String(d.handle ?? ""));
          let releases: SmartRelease[] = [];
          let links: CustomLink[] = [];
          try {
            releases = JSON.parse(String(d.releasesJson ?? "[]"));
          } catch {
            releases = [];
          }
          try {
            links = JSON.parse(String(d.linksJson ?? "[]"));
          } catch {
            links = [];
          }
          setDraft({
            handle: String(d.handle ?? ""),
            displayName: String(d.displayName ?? ""),
            tagline: String(d.tagline ?? ""),
            bio: String(d.bio ?? ""),
            avatarInitials: String(d.avatarInitials ?? ""),
            avatarUrl: String(d.avatarUrl ?? ""),
            theme: (d.theme as SleeveTheme) || "obsidian",
            featuredTitle: String(d.featuredTitle ?? ""),
            featuredUrl: String(d.featuredUrl ?? ""),
            releases: Array.isArray(releases) ? releases : [],
            links: Array.isArray(links) ? links : [],
            isPublished: Boolean(d.isPublished),
          });
        },
        (err) => handleFirestoreError(err, OperationType.GET, `pages/${nextUser.uid}`)
      );
    });

    return () => {
      unsubDoc?.();
      unsubAuth();
    };
  }, []);

  async function checkHandleAvailability() {
    const clean = sanitizeHandle(draft.handle);
    if (!isValidHandleFormat(clean)) {
      setHandleStatus("Use 3–30 lowercase letters, numbers, hyphens or underscores.");
      return;
    }
    if (!auth.currentUser) {
      const res = await signInCreatorWithGoogle();
      if (res.needsBrowserOpen) {
        setBrowserOpenUrl(res.needsBrowserOpen);
        return;
      }
    }
    if (!auth.currentUser) return;
    try {
      const snap = await getDoc(doc(db, "handles", clean));
      if (!snap.exists()) {
        setHandleStatus(`@${clean} is available!`);
      } else if (snap.data()?.ownerId === auth.currentUser.uid) {
        setHandleStatus(`@${clean} is already yours.`);
      } else {
        setHandleStatus(`@${clean} is taken—try another handle.`);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.GET, `handles/${clean}`);
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : "Could not check handle.");
      }
    }
  }

  async function handlePublishSave(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);

    const cleanHandle = sanitizeHandle(draft.handle);
    if (!isValidHandleFormat(cleanHandle)) {
      setErrorMsg("Handle must be 3–30 lowercase letters/numbers (e.g. mayankmanan).");
      return;
    }
    const cleanName = draft.displayName.trim().slice(0, 80);
    if (!cleanName) {
      setErrorMsg("Enter your artist or creator name.");
      return;
    }

    // Deferred Google Sign-In on Save if not signed in yet
    if (!auth.currentUser) {
      try {
        const res = await signInCreatorWithGoogle();
        if (res.needsBrowserOpen) {
          setBrowserOpenUrl(res.needsBrowserOpen);
          setErrorMsg("Open StageBio in a standalone browser tab to complete Google Sign-In.");
          return;
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Google Sign-In was cancelled.");
        return;
      }
    }

    const activeUser = auth.currentUser;
    if (!activeUser) return;

    setSaving(true);
    try {
      // Check handle ownership before writing atomic batch
      const handleRef = doc(db, "handles", cleanHandle);
      const handleSnap = await getDoc(handleRef);
      if (handleSnap.exists() && handleSnap.data()?.ownerId !== activeUser.uid) {
        setErrorMsg(`@${cleanHandle} is already claimed by another artist. Choose a different handle.`);
        setSaving(false);
        return;
      }

      const cleanedReleases = draft.releases.map((r) => ({
        id: r.id,
        title: r.title.trim().slice(0, 120),
        subtitle: r.subtitle.trim().slice(0, 140),
        embedUrl: normalizeUrl(r.embedUrl).slice(0, 500),
        platforms: Object.fromEntries(
          Object.entries(r.platforms)
            .map(([k, v]) => [k, normalizeUrl(v || "").slice(0, 500)])
            .filter(([, v]) => Boolean(v))
        ),
      }));

      const cleanedLinks = draft.links
        .map((l) => ({
          id: l.id,
          label: l.label.trim().slice(0, 100),
          sublabel: l.sublabel.trim().slice(0, 140),
          url: normalizeUrl(l.url).slice(0, 500),
        }))
        .filter((l) => l.label && l.url);

      const releasesJson = JSON.stringify(cleanedReleases);
      const linksJson = JSON.stringify(cleanedLinks);
      if (releasesJson.length > 12000 || linksJson.length > 8000) {
        setErrorMsg("Your links list exceeds the size limit. Remove a few entries.");
        setSaving(false);
        return;
      }

      const pageRef = doc(db, "pages", activeUser.uid);
      const existingPageSnap = await getDoc(pageRef);
      const actualExists = existingPageSnap.exists();
      const priorHandle = actualExists ? String(existingPageSnap.data()?.handle ?? "") : savedHandle;

      const batch = writeBatch(db);
      if (priorHandle && priorHandle !== cleanHandle) {
        batch.delete(doc(db, "handles", priorHandle));
      }
      if (!handleSnap.exists()) {
        batch.set(handleRef, {
          handle: cleanHandle,
          ownerId: activeUser.uid,
          createdAt: serverTimestamp(),
        });
      }

      const baseFields = {
        ownerId: activeUser.uid,
        handle: cleanHandle,
        displayName: cleanName,
        tagline: draft.tagline.trim().slice(0, 140),
        bio: draft.bio.trim().slice(0, 500),
        avatarInitials: (draft.avatarInitials.trim() || computeInitials(cleanName)).slice(0, 4),
        avatarUrl: normalizeUrl(draft.avatarUrl).slice(0, 500),
        theme: draft.theme,
        featuredTitle: draft.featuredTitle.trim().slice(0, 120),
        featuredUrl: normalizeUrl(draft.featuredUrl).slice(0, 500),
        releasesJson,
        linksJson,
        isPublished: draft.isPublished,
        updatedAt: serverTimestamp(),
      };

      if (actualExists) {
        batch.update(pageRef, baseFields);
      } else {
        batch.set(pageRef, {
          ...baseFields,
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setSavedHandle(cleanHandle);
      setHasExistingDoc(true);
      setNotice(
        draft.isPublished
          ? `Live at ${window.location.origin}/@${cleanHandle}`
          : "Saved as private draft."
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `pages/${activeUser.uid}`);
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : "Failed to publish page.");
      }
    } finally {
      setSaving(false);
    }
  }

  function addRelease() {
    setDraft((prev) => ({
      ...prev,
      releases: [
        ...prev.releases,
        {
          id: `rel-${Date.now()}`,
          title: "New Single",
          subtitle: "Stream on your preferred app",
          embedUrl: "",
          platforms: {},
        },
      ],
    }));
  }

  function updateRelease(id: string, patch: Partial<SmartRelease>) {
    setDraft((prev) => ({
      ...prev,
      releases: prev.releases.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  }

  function updateReleasePlatform(id: string, key: PlatformKey, value: string) {
    setDraft((prev) => ({
      ...prev,
      releases: prev.releases.map((r) =>
        r.id === id ? { ...r, platforms: { ...r.platforms, [key]: value } } : r
      ),
    }));
  }

  function removeRelease(id: string) {
    setDraft((prev) => ({
      ...prev,
      releases: prev.releases.filter((r) => r.id !== id),
    }));
  }

  function addCustomLink() {
    setDraft((prev) => ({
      ...prev,
      links: [
        ...prev.links,
        { id: `lnk-${Date.now()}`, label: "", sublabel: "", url: "" },
      ],
    }));
  }

  function updateCustomLink(id: string, patch: Partial<CustomLink>) {
    setDraft((prev) => ({
      ...prev,
      links: prev.links.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    }));
  }

  function removeCustomLink(id: string) {
    setDraft((prev) => ({
      ...prev,
      links: prev.links.filter((l) => l.id !== id),
    }));
  }

  const publicUrl = savedHandle ? `${window.location.origin}/@${savedHandle}` : "";

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="/" className="brand-mark">
            <span className="brand-name">StageBio</span>
            <span className="brand-sub">Music Smart-Links</span>
          </a>

          <div className="topbar-actions">
            {savedHandle && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(publicUrl);
                    setCopiedUrl(true);
                    setTimeout(() => setCopiedUrl(false), 2000);
                  }}
                >
                  {copiedUrl ? "Copied URL!" : `Copy /@${savedHandle}`}
                </button>
                <a
                  href={`/@${savedHandle}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-small"
                >
                  Open /@{savedHandle} ↗
                </a>
              </>
            )}

            {user ? (
              <button
                type="button"
                onClick={signOutCreator}
                className="btn btn-secondary btn-small"
              >
                Sign out ({user.displayName || user.email})
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  const res = await signInCreatorWithGoogle();
                  if (res.needsBrowserOpen) setBrowserOpenUrl(res.needsBrowserOpen);
                }}
                className="btn btn-secondary btn-small"
                id="header-google-signin"
              >
                Sign in with Google
              </button>
            )}

            {browserOpenUrl && (
              <a
                href={browserOpenUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-small"
              >
                Open in Browser to Sign In
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="studio-wrap">
        <div className="studio-hero">
          <h1>One bio link for every stream, video and stage.</h1>
          <p>
            Build your artist sleeve below, paste any Spotify or YouTube link for an instant player, and add
            multi-platform Smart-Links so fans can play your music in their favorite app.
          </p>
        </div>

        {notice && (
          <div role="status" className="alert-banner alert-ok">
            {notice}
          </div>
        )}
        {errorMsg && (
          <div role="alert" className="alert-banner alert-err">
            {errorMsg}
          </div>
        )}

        <div className="studio-grid">
          <form onSubmit={handlePublishSave}>
            {/* 1. Handle & Artist Identity */}
            <section className="panel" aria-labelledby="sec-identity">
              <div className="panel-head">
                <h2 id="sec-identity" className="panel-title">
                  1. Handle & artist profile
                </h2>
              </div>

              <div className="field-grid">
                <div>
                  <label htmlFor="f-handle" className="label">
                    Your public handle
                  </label>
                  <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                    <div className="handle-box" style={{ flex: 1, minWidth: "220px" }}>
                      <span className="handle-prefix">/@</span>
                      <input
                        id="f-handle"
                        className="input"
                        value={draft.handle}
                        onChange={(e) => {
                          setHandleStatus(null);
                          setDraft((p) => ({ ...p, handle: sanitizeHandle(e.target.value) }));
                        }}
                        maxLength={30}
                        placeholder="mayankmanan"
                        required
                      />
                    </div>
                    <button
                      type="button"
                      onClick={checkHandleAvailability}
                      className="btn btn-secondary btn-small"
                    >
                      Check availability
                    </button>
                  </div>
                  {handleStatus && <p className="hint">{handleStatus}</p>}
                </div>

                <div className="field-row-2">
                  <div>
                    <label htmlFor="f-name" className="label">
                      Artist / creator name
                    </label>
                    <input
                      id="f-name"
                      className="input"
                      value={draft.displayName}
                      onChange={(e) => setDraft((p) => ({ ...p, displayName: e.target.value }))}
                      maxLength={80}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="f-tagline" className="label">
                      Role or genre tagline
                    </label>
                    <input
                      id="f-tagline"
                      className="input"
                      value={draft.tagline}
                      onChange={(e) => setDraft((p) => ({ ...p, tagline: e.target.value }))}
                      maxLength={140}
                      placeholder="Music Producer · Indie / Lofi"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="f-bio" className="label">
                    Short bio
                  </label>
                  <textarea
                    id="f-bio"
                    className="textarea"
                    value={draft.bio}
                    onChange={(e) => setDraft((p) => ({ ...p, bio: e.target.value }))}
                    maxLength={500}
                  />
                </div>

                <div className="field-row-2">
                  <div>
                    <label htmlFor="f-avatar" className="label">
                      Profile photo URL (optional)
                    </label>
                    <input
                      id="f-avatar"
                      type="url"
                      className="input"
                      value={draft.avatarUrl}
                      onChange={(e) => setDraft((p) => ({ ...p, avatarUrl: e.target.value }))}
                      placeholder="https://..."
                    />
                  </div>
                  <div>
                    <label htmlFor="f-initials" className="label">
                      Monogram initials
                    </label>
                    <input
                      id="f-initials"
                      className="input"
                      value={draft.avatarInitials}
                      onChange={(e) => setDraft((p) => ({ ...p, avatarInitials: e.target.value.slice(0, 4) }))}
                      maxLength={4}
                    />
                  </div>
                </div>

                <div>
                  <span className="label">Record sleeve theme</span>
                  <div className="theme-grid">
                    {THEMES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className="theme-swatch"
                        aria-pressed={draft.theme === t.id}
                        onClick={() => setDraft((p) => ({ ...p, theme: t.id }))}
                      >
                        <span className="swatch-dots">
                          {t.colors.map((c) => (
                            <span key={c} className="swatch-dot" style={{ background: c }} />
                          ))}
                        </span>
                        <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>{t.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 2. Featured Spotify / YouTube Embed */}
            <section className="panel" aria-labelledby="sec-embed">
              <div className="panel-head">
                <h2 id="sec-embed" className="panel-title">
                  2. Featured Spotify or YouTube player
                </h2>
              </div>
              <div className="field-grid">
                <div className="field-row-2">
                  <div>
                    <label htmlFor="f-ftitle" className="label">
                      Section heading
                    </label>
                    <input
                      id="f-ftitle"
                      className="input"
                      value={draft.featuredTitle}
                      onChange={(e) => setDraft((p) => ({ ...p, featuredTitle: e.target.value }))}
                      maxLength={120}
                      placeholder="Out now on Spotify"
                    />
                  </div>
                  <div>
                    <label htmlFor="f-furl" className="label">
                      Spotify track/album/artist or YouTube URL
                    </label>
                    <input
                      id="f-furl"
                      className="input"
                      value={draft.featuredUrl}
                      onChange={(e) => setDraft((p) => ({ ...p, featuredUrl: e.target.value }))}
                      placeholder="https://open.spotify.com/track/... or https://youtu.be/..."
                    />
                  </div>
                </div>
                <p className="hint" style={{ margin: 0 }}>
                  Paste any normal Spotify or YouTube link—StageBio converts it into an embedded player automatically.
                </p>
              </div>
            </section>

            {/* 3. Multi-Platform Music Smart-Links */}
            <section className="panel" aria-labelledby="sec-smartlinks">
              <div className="panel-head">
                <h2 id="sec-smartlinks" className="panel-title">
                  3. Music Smart-Links
                </h2>
                <button type="button" onClick={addRelease} className="btn btn-secondary btn-small">
                  + Add song / release
                </button>
              </div>

              {draft.releases.map((rel, idx) => (
                <div key={rel.id} className="item-card">
                  <div className="item-card-header">
                    <strong style={{ fontSize: "0.95rem" }}>Release #{idx + 1}</strong>
                    <button
                      type="button"
                      onClick={() => removeRelease(rel.id)}
                      className="btn btn-secondary btn-small"
                    >
                      Remove
                    </button>
                  </div>

                  <div className="field-row-2">
                    <div>
                      <label className="label">Song or album title</label>
                      <input
                        className="input"
                        value={rel.title}
                        onChange={(e) => updateRelease(rel.id, { title: e.target.value })}
                        maxLength={120}
                        placeholder="Missing You"
                      />
                    </div>
                    <div>
                      <label className="label">Subtitle</label>
                      <input
                        className="input"
                        value={rel.subtitle}
                        onChange={(e) => updateRelease(rel.id, { subtitle: e.target.value })}
                        maxLength={140}
                        placeholder="New Single · Stream everywhere"
                      />
                    </div>
                  </div>

                  <div style={{ marginTop: "0.75rem" }}>
                    <label className="label">Optional Spotify / YouTube embed inside this card</label>
                    <input
                      className="input"
                      value={rel.embedUrl}
                      onChange={(e) => updateRelease(rel.id, { embedUrl: e.target.value })}
                      placeholder="https://open.spotify.com/track/... or leave blank"
                    />
                  </div>

                  <div className="platform-inputs">
                    {STREAMING_PLATFORMS.map((plat) => (
                      <div key={plat.key}>
                        <label className="label">{plat.label} URL</label>
                        <input
                          className="input"
                          value={rel.platforms[plat.key] ?? ""}
                          onChange={(e) => updateReleasePlatform(rel.id, plat.key, e.target.value)}
                          placeholder={plat.placeholder}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </section>

            {/* 4. Custom Bio Links */}
            <section className="panel" aria-labelledby="sec-links">
              <div className="panel-head">
                <h2 id="sec-links" className="panel-title">
                  4. Custom links
                </h2>
                <button type="button" onClick={addCustomLink} className="btn btn-secondary btn-small">
                  + Add link
                </button>
              </div>

              {draft.links.map((lnk, idx) => (
                <div key={lnk.id} className="item-card">
                  <div className="item-card-header">
                    <strong style={{ fontSize: "0.95rem" }}>Link #{idx + 1}</strong>
                    <button
                      type="button"
                      onClick={() => removeCustomLink(lnk.id)}
                      className="btn btn-secondary btn-small"
                    >
                      Remove
                    </button>
                  </div>
                  <div className="field-row-2">
                    <div>
                      <label className="label">Button title</label>
                      <input
                        className="input"
                        value={lnk.label}
                        onChange={(e) => updateCustomLink(lnk.id, { label: e.target.value })}
                        maxLength={100}
                        placeholder="Book Studio Mixing & Production"
                      />
                    </div>
                    <div>
                      <label className="label">Destination URL</label>
                      <input
                        className="input"
                        value={lnk.url}
                        onChange={(e) => updateCustomLink(lnk.id, { url: e.target.value })}
                        placeholder="https://..."
                      />
                    </div>
                  </div>
                  <div style={{ marginTop: "0.7rem" }}>
                    <label className="label">Optional subtitle</label>
                    <input
                      className="input"
                      value={lnk.sublabel}
                      onChange={(e) => updateCustomLink(lnk.id, { sublabel: e.target.value })}
                      maxLength={140}
                      placeholder="Direct inquiries & project quotes"
                    />
                  </div>
                </div>
              ))}
            </section>

            {/* Publish Bar */}
            <div className="panel" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.55rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={draft.isPublished}
                  onChange={(e) => setDraft((p) => ({ ...p, isPublished: e.target.checked }))}
                />
                <span>Publicly visible at /@{sanitizeHandle(draft.handle) || "handle"}</span>
              </label>

              <button type="submit" disabled={saving} className="btn btn-primary" id="publish-page-btn">
                {saving
                  ? "Publishing…"
                  : user
                  ? `Save & Publish /@${sanitizeHandle(draft.handle) || "handle"}`
                  : `Sign in with Google & Publish /@${sanitizeHandle(draft.handle) || "handle"}`}
              </button>
            </div>
          </form>

          {/* Live Mobile Sleeve Preview */}
          <aside className="preview-sticky" aria-label="Live artist page preview">
            <div className="preview-bar">
              <span>Live preview · /@{sanitizeHandle(draft.handle) || "handle"}</span>
              <span>{THEMES.find((t) => t.id === draft.theme)?.name}</span>
            </div>
            <div className="phone-frame">
              <ArtistSleeve page={draft} isPreview />
            </div>
          </aside>
        </div>
      </main>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Root Router: /@handle vs /u/:handle vs Studio Builder (/)          */
/* ------------------------------------------------------------------ */
function App() {
  const path = window.location.pathname;
  const atMatch = path.match(/^\/@([a-zA-Z0-9_-]+)\/?$/);
  const uMatch = path.match(/^\/u\/([a-zA-Z0-9_-]+)\/?$/);
  const publicHandle = (atMatch?.[1] || uMatch?.[1] || "").toLowerCase();

  if (publicHandle) {
    return <PublicProfileRoute handle={publicHandle} />;
  }
  return <StudioEditor />;
}

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(<App />);
}
