export type EmbedDescriptor =
  | { kind: "spotify"; embedUrl: string; height: number }
  | { kind: "youtube"; embedUrl: string; height: number }
  | null;

export function parseMusicEmbed(rawUrl: string): EmbedDescriptor {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;

  const host = parsed.hostname.toLowerCase();

  // Spotify track / album / artist / playlist URLs (handles /intl-xx/ prefix too)
  if (host === "open.spotify.com") {
    const cleanPath = parsed.pathname.replace(/^\/intl-[a-z-]+\//i, "/").replace(/^\/embed\//, "/");
    const match = cleanPath.match(/^\/(track|album|artist|playlist)\/([a-zA-Z0-9]+)/);
    if (match) {
      const [, kind, id] = match;
      const height = kind === "track" ? 152 : 352;
      return {
        kind: "spotify",
        embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
        height,
      };
    }
  }

  // YouTube watch, youtu.be, shorts, and embed URLs
  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtu.be"
  ) {
    let videoId: string | null = null;
    if (host === "youtu.be") {
      videoId = parsed.pathname.slice(1).split("/")[0] || null;
    } else if (parsed.pathname === "/watch") {
      videoId = parsed.searchParams.get("v");
    } else {
      const m = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
      if (m) videoId = m[1];
    }
    if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return {
        kind: "youtube",
        embedUrl: `https://www.youtube.com/embed/${videoId}?rel=0`,
        height: 220,
      };
    }
  }

  return null;
}

export const STREAMING_PLATFORMS = [
  { key: "spotify", label: "Spotify", cta: "Play", placeholder: "https://open.spotify.com/track/..." },
  { key: "appleMusic", label: "Apple Music", cta: "Listen", placeholder: "https://music.apple.com/..." },
  { key: "youtubeMusic", label: "YouTube Music", cta: "Play", placeholder: "https://music.youtube.com/..." },
  { key: "jiosaavn", label: "JioSaavn", cta: "Listen", placeholder: "https://www.jiosaavn.com/..." },
  { key: "amazonMusic", label: "Amazon Music", cta: "Stream", placeholder: "https://music.amazon.in/..." },
  { key: "youtube", label: "YouTube Video", cta: "Watch", placeholder: "https://www.youtube.com/watch?v=..." },
  { key: "instagram", label: "Instagram Audio", cta: "Use sound", placeholder: "https://www.instagram.com/reels/audio/..." },
] as const;

export type PlatformKey = (typeof STREAMING_PLATFORMS)[number]["key"];

export interface SmartRelease {
  id: string;
  title: string;
  subtitle: string;
  embedUrl: string;
  platforms: Partial<Record<PlatformKey, string>>;
}

export interface CustomLink {
  id: string;
  label: string;
  sublabel: string;
  url: string;
}

export type SleeveTheme = "obsidian" | "crimson" | "emerald" | "paper";

export interface ArtistPageData {
  handle: string;
  displayName: string;
  tagline: string;
  bio: string;
  avatarInitials: string;
  avatarUrl: string;
  theme: SleeveTheme;
  featuredTitle: string;
  featuredUrl: string;
  releases: SmartRelease[];
  links: CustomLink[];
  isPublished: boolean;
}
