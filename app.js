const COOMER_ORIGIN = "https://coomer.st";
const COOMER_IMG_ORIGIN = "https://img.coomer.st";
const CREATORS_PAGE_SIZE = 60;
const POSTS_PAGE_SIZE = 50;

const THEME_STORAGE_KEY = "creatorvault.theme";
const BOOKMARKS_STORAGE_KEY = "creatorvault.bookmarks.v1";
const API_BASE_STORAGE_KEY = "creatorvault.apiBase";

const $ = (id) => document.getElementById(id);

const ICONS = {
  video: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`,
  image: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
  file: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`,
  bookmark: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>`,
  bookmarkFilled: `<svg class="icon icon-filled" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>`,
  link: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`,
};

// Navigation & view state
let activeTab = "directory";
let returnTab = "directory";
let mediaTypeFilter = "all";
let bookmarksSubTab = "creators";

// URL hash routing & browser history state
let isApplyingHash = false;
let lastSyncedHash = "";
let lightboxPushedHistory = false;
let routeRequestId = 0;

// API base state (supports local Express, Netlify, Vercel, and GitHub Pages + proxy URL)
let apiBase = "/api/v1";
let metaFallbackAttempted = false;
let directFallbackAttempted = false;

// Creators directory state
let creators = [];
let creatorOffset = 0;
let creatorTotal = 0;
let creatorDirectoryTotal = 0;
let hasMoreCreators = false;
let isLoadingCreators = false;
let creatorsRequestId = 0;
let clientSideCreatorsFallback = null;
let knownServices = [];

// Recent media state
let recentPosts = [];
let recentOffset = 0;
let hasMoreRecent = true;
let isLoadingRecent = false;
let recentRequestId = 0;

// Creator detail & posts state
let selectedCreator = null;
let selectedProfileData = null;
let selectedProfilePostCount = null;
let posts = [];
let chronologicalPosts = [];
let loadedPostOffsets = new Set();
let remainingRandomOffsets = [];
let isCreatorPostsShuffled = false;
let isRandomizingPosts = false;
let postOffset = 0;
let isLoadingPosts = false;
let hasMorePosts = true;
let creatorRequestId = 0;
let postRequestId = 0;

// Bookmarks state
let bookmarks = { creators: [], posts: [] };

// Rich lightbox state
const MIN_VIEWER_ZOOM = 1;
const MAX_VIEWER_ZOOM = 5;
let viewerReturnFocus = null;
let viewerRequestId = 0;
let viewerSlideToken = 0;
let viewerPostList = [];
let viewerPostIndex = -1;
let viewerAllowOpenCreator = false;
let viewerFiles = [];
let viewerSlideIndex = 0;
let viewerZoomed = false;
let viewerZoomScale = 1;
let viewerPanX = 0;
let viewerPanY = 0;
let viewerLastGestureAt = 0;
let viewerActivePost = null;

// Timers & saved search
let searchDebounceTimer = null;
let toastTimer = null;
let savedListSearch = "";

/* ==========================================================================
   Theme Management
   ========================================================================== */

function getTheme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function applyTheme(theme, persist = true) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = next;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", next === "light" ? "#f7f7fa" : "#0b0b0f");
  }

  const isDark = next === "dark";
  $("themeIconSun").classList.toggle("hidden", !isDark);
  $("themeIconMoon").classList.toggle("hidden", isDark);
  $("themeToggleLabel").textContent = isDark ? "Light" : "Dark";
  $("themeToggle").setAttribute(
    "aria-label",
    isDark ? "Switch to light mode" : "Switch to dark mode",
  );

  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
  }
}

/* ==========================================================================
   API Base Resolution (Netlify, Vercel, Local Express & GitHub Pages)
   ========================================================================== */

function normalizeApiBaseInput(rawValue) {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return "";

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const isLocalHost =
    parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalHost)) {
    return null;
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath.endsWith("/api/v1")) {
    return `${parsed.origin}${cleanPath}`;
  }
  return `${parsed.origin}${cleanPath}/api/v1`;
}

function isStaticGithubPagesHost() {
  return (
    /\.github\.io$/i.test(window.location.hostname) ||
    window.location.protocol === "file:"
  );
}

function getConfiguredFallbackApiBase() {
  const metaApi = document
    .querySelector('meta[name="creatorvault-api"]')
    ?.getAttribute("content");
  return metaApi ? normalizeApiBaseInput(metaApi) : null;
}

function initApiBase() {
  // 1. Query param ?api=https://your-site.netlify.app
  try {
    const params = new URLSearchParams(window.location.search);
    const paramApi = params.get("api");
    if (paramApi) {
      const normalized = normalizeApiBaseInput(paramApi);
      if (normalized) {
        apiBase = normalized;
        try {
          localStorage.setItem(API_BASE_STORAGE_KEY, normalized);
        } catch {}
        return;
      }
    }
  } catch {}

  // 2. Saved proxy URL in localStorage
  try {
    const saved = localStorage.getItem(API_BASE_STORAGE_KEY);
    if (saved) {
      const normalized = normalizeApiBaseInput(saved);
      if (normalized) {
        apiBase = normalized;
        return;
      }
    }
  } catch {}

  // 3. Static hosts like GitHub Pages have no /api/v1 route — use configured Netlify/Vercel proxy immediately.
  if (isStaticGithubPagesHost()) {
    const fallbackApi = getConfiguredFallbackApiBase();
    if (fallbackApi) {
      apiBase = fallbackApi;
      return;
    }
  }

  // 4. Default: same-origin /api/v1 (works out of the box on Netlify, Vercel, and local Node;
  // automatically falls back to <meta name="creatorvault-api"> if same-origin /api/v1 is unavailable)
  apiBase = "/api/v1";
}

function showApiConfigCard(hintText = "") {
  const card = $("apiConfigCard");
  if (hintText) {
    $("apiConfigHint").textContent = hintText;
  }
  $("apiConfigError").classList.add("hidden");
  $("apiBaseInput").value = apiBase.startsWith("http")
    ? apiBase.replace(/\/api\/v1$/, "")
    : "";
  card.classList.remove("hidden");
}

function hideApiConfigCard() {
  $("apiConfigCard").classList.add("hidden");
  $("apiConfigError").classList.add("hidden");
}

/* ==========================================================================
   Toast & Utilities
   ========================================================================== */

function setStatus(message) {
  $("status").textContent = message;
}

function showToast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add("hidden");
  }, 2400);
}

async function copyShareableUrl(url, successMessage = "Link copied to clipboard") {
  const text = String(url || window.location.href);
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      showToast(successMessage);
      return true;
    }
  } catch {}

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (ok) {
      showToast(successMessage);
      return true;
    }
  } catch {}

  showToast("Copy the link from your browser's address bar");
  return false;
}

/* ==========================================================================
   URL Hash Routing & Browser History
   ========================================================================== */

const DEFAULT_DOCUMENT_TITLE = "CreatorVault — Creator & Media Explorer";

function updateDocumentTitle(prefix = "") {
  document.title = prefix ? `${prefix} — CreatorVault` : DEFAULT_DOCUMENT_TITLE;
}

function encodePostParamForCurrentView(post) {
  if (!post?.id) return "";
  if (
    !$("detail").classList.contains("hidden") &&
    selectedCreator &&
    String(post.service || "").toLowerCase() === String(selectedCreator.service || "").toLowerCase() &&
    String(post.user || "") === String(selectedCreator.id || "")
  ) {
    return String(post.id);
  }
  if (post.service && post.user && post.id) {
    return `${post.service}:${post.user}:${post.id}`;
  }
  return String(post.id);
}

function buildHashForCurrentState({ includePost = true } = {}) {
  const params = new URLSearchParams();
  const isDetail = !$("detail").classList.contains("hidden") && selectedCreator;
  const postOpen = includePost && !$("viewer").classList.contains("hidden") && viewerActivePost;

  let base = "#creators";
  if (isDetail) {
    base = `#creator/${encodeURIComponent(selectedCreator.service)}/${encodeURIComponent(selectedCreator.id)}`;
    const q = $("search").value.trim();
    if (q) params.set("q", q);
    if (mediaTypeFilter !== "all") params.set("type", mediaTypeFilter);
  } else if (activeTab === "recent") {
    base = "#recent";
    const q = $("search").value.trim();
    const service = $("service").value.trim();
    if (q) params.set("q", q);
    if (service) params.set("service", service);
    if (mediaTypeFilter !== "all") params.set("type", mediaTypeFilter);
  } else if (activeTab === "bookmarks") {
    base = "#bookmarks";
    if (bookmarksSubTab === "posts") params.set("tab", "posts");
  } else {
    base = "#creators";
    const q = $("search").value.trim();
    const service = $("service").value.trim();
    const sort = $("sort").value;
    if (q) params.set("q", q);
    if (service) params.set("service", service);
    if (sort && sort !== "popular") params.set("sort", sort);
  }

  if (postOpen) {
    const postParam = encodePostParamForCurrentView(viewerActivePost);
    if (postParam) params.set("post", postParam);
  }

  const queryStr = params.toString();
  return queryStr ? `${base}?${queryStr}` : base;
}

function syncUrlHash({ replace = false, includePost = true } = {}) {
  if (isApplyingHash) return;
  const nextHash = buildHashForCurrentState({ includePost });
  if (window.location.hash === nextHash) {
    lastSyncedHash = nextHash;
    return;
  }
  lastSyncedHash = nextHash;
  try {
    if (replace) {
      window.history.replaceState(null, "", nextHash);
    } else {
      window.history.pushState(null, "", nextHash);
    }
  } catch {
    window.location.hash = nextHash;
  }
}

function parseRouteHash(rawHash = window.location.hash) {
  const cleaned = String(rawHash || "").replace(/^#/, "");
  const queryIndex = cleaned.indexOf("?");
  const pathPart = (queryIndex >= 0 ? cleaned.slice(0, queryIndex) : cleaned).replace(/^\/+/, "");
  const params = new URLSearchParams(queryIndex >= 0 ? cleaned.slice(queryIndex + 1) : "");
  const segments = pathPart.split("/").filter(Boolean);

  const safeDecode = (val) => {
    try {
      return decodeURIComponent(val);
    } catch {
      return val;
    }
  };

  if (segments[0] === "creator" && segments[1] && segments[2]) {
    return {
      view: "detail",
      service: safeDecode(segments[1]),
      id: safeDecode(segments[2]),
      q: params.get("q") || "",
      type: ["all", "images", "videos"].includes(params.get("type")) ? params.get("type") : "all",
      post: params.get("post") || "",
    };
  }

  if (segments[0] === "recent") {
    return {
      view: "recent",
      q: params.get("q") || "",
      service: params.get("service") || "",
      type: ["all", "images", "videos"].includes(params.get("type")) ? params.get("type") : "all",
      post: params.get("post") || "",
    };
  }

  if (segments[0] === "bookmarks") {
    return {
      view: "bookmarks",
      tab: params.get("tab") === "posts" ? "posts" : "creators",
      post: params.get("post") || "",
    };
  }

  const sortParam = params.get("sort");
  return {
    view: "directory",
    q: params.get("q") || "",
    service: params.get("service") || "",
    sort: ["popular", "updated", "name"].includes(sortParam) ? sortParam : "popular",
    post: params.get("post") || "",
  };
}

function ensureServiceOption(serviceValue) {
  const value = String(serviceValue || "").trim();
  if (!value) return;
  const select = $("service");
  const exists = [...select.options].some((opt) => opt.value === value);
  if (!exists) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = value;
    select.appendChild(opt);
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function stripHtmlToText(value) {
  if (!value) return "";
  const raw = String(value);
  if (!raw.includes("<") && !raw.includes("&")) {
    return raw.trim();
  }
  const parsed = new DOMParser().parseFromString(raw, "text/html");
  return (parsed.body?.textContent || "").replace(/\s+/g, " ").trim();
}

function truncateText(value, maxLength) {
  const text = String(value ?? "").trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

function formatDate(value) {
  if (value === null || value === undefined || value === "") return "";
  // Coomer creators list uses unix seconds; profiles & posts use ISO timestamps.
  const date =
    typeof value === "number"
      ? new Date(value < 1e12 ? value * 1000 : value)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function toArray(value) {
  if (Array.isArray(value)) return value;
  return value?.posts || value?.items || value?.results || value?.data || [];
}

function getCreatorName(creator) {
  return String(creator?.name || creator?.username || creator?.id || "Unknown creator");
}

function getCreatorService(creator) {
  return String(creator?.service || creator?.site || "unknown");
}

function getCreatorId(creator) {
  return String(creator?.id || creator?.user || creator?.username || "");
}

function getCreatorKey(service, id) {
  return `${String(service || "").toLowerCase()}:${String(id || "")}`;
}

function getPostKey(post) {
  return `${String(post?.service || "").toLowerCase()}:${String(post?.user || "")}:${String(post?.id || "")}`;
}

function getCreatorIconUrl(service, id) {
  if (!service || !id) return "";
  return `${COOMER_IMG_ORIGIN}/icons/${encodeURIComponent(service)}/${encodeURIComponent(id)}`;
}

function getCreatorBannerUrl(service, id) {
  if (!service || !id) return "";
  return `${COOMER_IMG_ORIGIN}/banners/${encodeURIComponent(service)}/${encodeURIComponent(id)}`;
}

function isSafeHttpUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function extractRawFilePath(file) {
  if (typeof file === "string") return file.trim();
  if (!file || typeof file !== "object") return "";
  const candidate = [file.path, file.url].find(
    (value) => typeof value === "string" && value.trim().length > 0,
  );
  return candidate ? candidate.trim() : "";
}

function normalizeDataPath(rawPath) {
  const path = rawPath.replace(/\\/g, "/").trim();
  if (!path) return "";
  let normalized = path.startsWith("/") ? path : `/${path}`;
  if (/^\/(?:data\/)+/i.test(normalized)) {
    normalized = normalized.replace(/^\/(?:data\/)+/i, "/data/");
  } else if (!/^\/(?:thumbnail|data)\//i.test(normalized)) {
    normalized = `/data/${normalized.replace(/^\/+/, "")}`;
  }
  return normalized;
}

function getFileUrl(file, serverOverride = "") {
  const rawPath = extractRawFilePath(file);
  if (!rawPath) return "";

  if (/^https?:\/\//i.test(rawPath)) {
    return isSafeHttpUrl(rawPath) ? rawPath : "";
  }

  const normalizedPath = normalizeDataPath(rawPath);
  if (!normalizedPath) return "";

  const origin =
    serverOverride && isSafeHttpUrl(serverOverride)
      ? serverOverride.replace(/\/+$/, "")
      : file?.server && isSafeHttpUrl(file.server)
        ? file.server.replace(/\/+$/, "")
        : COOMER_ORIGIN;

  return origin + normalizedPath;
}

function getThumbnailUrl(file) {
  const rawPath = extractRawFilePath(file);
  if (!rawPath) return "";

  if (/^https?:\/\//i.test(rawPath)) {
    return isSafeHttpUrl(rawPath) ? rawPath : "";
  }

  const normalizedPath = normalizeDataPath(rawPath);
  if (!normalizedPath) return "";

  if (normalizedPath.startsWith("/thumbnail/")) {
    return COOMER_IMG_ORIGIN + normalizedPath;
  }
  return `${COOMER_IMG_ORIGIN}/thumbnail${normalizedPath}`;
}

function isVideoUrl(url) {
  return /\.(mp4|webm|mov|m4v|mkv|ogv)(\?|$)/i.test(url);
}

function isImageUrl(url) {
  return /\.(jpe?g|png|gif|webp|avif|bmp)(\?|$)/i.test(url);
}

function shuffleArray(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function extractBasePostFiles(post) {
  const candidates = [
    ...(post?.file && typeof post.file === "object" ? [post.file] : []),
    ...(Array.isArray(post?.attachments) ? post.attachments : []),
  ];

  const seen = new Set();
  const result = [];

  for (const file of candidates) {
    const url = getFileUrl(file);
    if (!url) continue;
    const rawPath = extractRawFilePath(file);
    const dedupeKey = rawPath || url;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const video = isVideoUrl(url);
    result.push({
      file,
      url,
      isVideo: video,
      isImage: !video && isImageUrl(url),
      thumbUrl: !video ? getThumbnailUrl(file) : "",
    });
  }

  return result;
}

function getPostFiles(post) {
  if (Array.isArray(post?._shuffledFiles) && post._shuffledFiles.length > 0) {
    return post._shuffledFiles;
  }
  return extractBasePostFiles(post);
}

function shufflePostMediaOrder(post) {
  const baseFiles = extractBasePostFiles(post);
  if (baseFiles.length > 1) {
    post._shuffledFiles = shuffleArray(baseFiles);
  } else {
    delete post._shuffledFiles;
  }
}

function getPostPreviewInfo(post) {
  const files = getPostFiles(post);
  const firstImage = files.find((item) => !item.isVideo);
  const hasVideo = files.some((item) => item.isVideo);
  const hasImage = files.some((item) => item.isImage || !item.isVideo);

  return {
    files,
    count: files.length,
    hasVideo,
    hasImage,
    thumbUrl: firstImage ? firstImage.thumbUrl || firstImage.url : "",
    fallbackUrl: firstImage ? firstImage.url : "",
  };
}

function matchesMediaTypeFilter(post, filter = mediaTypeFilter) {
  if (filter === "all") return true;
  const info = getPostPreviewInfo(post);
  if (filter === "images") return info.hasImage;
  if (filter === "videos") return info.hasVideo;
  return true;
}

/* ==========================================================================
   Local Bookmarks Store (localStorage)
   ========================================================================== */

function loadBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const savedCreators = Array.isArray(parsed?.creators)
      ? parsed.creators.filter((item) => item && item.service && item.id)
      : [];
    const savedPosts = Array.isArray(parsed?.posts)
      ? parsed.posts.filter((item) => item && item.service && item.user && item.id)
      : [];
    bookmarks = { creators: savedCreators, posts: savedPosts };
  } catch {
    bookmarks = { creators: [], posts: [] };
  }
}

function saveBookmarks() {
  try {
    localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
  } catch {}
  updateBookmarkCounters();
}

function isCreatorBookmarked(service, id) {
  const key = getCreatorKey(service, id);
  return bookmarks.creators.some((item) => getCreatorKey(item.service, item.id) === key);
}

function isPostBookmarked(post) {
  if (!post?.id) return false;
  const key = getPostKey(post);
  return bookmarks.posts.some((item) => getPostKey(item) === key);
}

function toggleCreatorBookmark(creator) {
  const service = getCreatorService(creator);
  const id = getCreatorId(creator);
  if (!service || !id) return false;

  const key = getCreatorKey(service, id);
  const existingIndex = bookmarks.creators.findIndex(
    (item) => getCreatorKey(item.service, item.id) === key,
  );

  let saved;
  if (existingIndex >= 0) {
    bookmarks.creators.splice(existingIndex, 1);
    saved = false;
    showToast("Removed creator from bookmarks");
  } else {
    bookmarks.creators.unshift({
      service,
      id,
      name: getCreatorName(creator),
      favorited: Number(creator?.favorited) || 0,
      savedAt: Date.now(),
    });
    saved = true;
    showToast(`Saved ${getCreatorName(creator)} to bookmarks`);
  }

  saveBookmarks();
  syncBookmarkButtonsInDom();
  if (activeTab === "bookmarks" && $("detail").classList.contains("hidden")) {
    renderBookmarksView();
  }
  return saved;
}

function sanitizePostSnapshot(post) {
  return {
    id: String(post.id || ""),
    user: String(post.user || ""),
    service: String(post.service || ""),
    title: String(post.title || ""),
    substring: String(post.substring || ""),
    content: String(post.content || "").slice(0, 1200),
    published: post.published || post.added || "",
    file: post.file && typeof post.file === "object" ? post.file : {},
    attachments: Array.isArray(post.attachments) ? post.attachments.slice(0, 40) : [],
    savedAt: Date.now(),
  };
}

function togglePostBookmark(post) {
  if (!post?.id || !post?.service || !post?.user) return false;

  const key = getPostKey(post);
  const existingIndex = bookmarks.posts.findIndex((item) => getPostKey(item) === key);

  let saved;
  if (existingIndex >= 0) {
    bookmarks.posts.splice(existingIndex, 1);
    saved = false;
    showToast("Removed post from bookmarks");
  } else {
    bookmarks.posts.unshift(sanitizePostSnapshot(post));
    saved = true;
    showToast("Saved post to bookmarks");
  }

  saveBookmarks();
  syncBookmarkButtonsInDom();
  syncViewerBookmarkButton();
  if (activeTab === "bookmarks" && $("detail").classList.contains("hidden")) {
    renderBookmarksView();
  }
  return saved;
}

function updateBookmarkCounters() {
  const total = bookmarks.creators.length + bookmarks.posts.length;
  const navCount = $("bookmarksNavCount");
  navCount.textContent = total > 0 ? String(total) : "";
  navCount.classList.toggle("hidden", total === 0);

  $("bookmarkedCreatorsCount").textContent = String(bookmarks.creators.length);
  $("bookmarkedPostsCount").textContent = String(bookmarks.posts.length);
}

function syncBookmarkButtonsInDom() {
  document.querySelectorAll("[data-bookmark-creator]").forEach((btn) => {
    const saved = isCreatorBookmarked(btn.dataset.service, btn.dataset.id);
    btn.classList.toggle("bookmarked", saved);
    btn.setAttribute("aria-pressed", String(saved));
    btn.setAttribute("aria-label", saved ? "Remove creator bookmark" : "Bookmark creator");
    btn.innerHTML = saved
      ? `${ICONS.bookmarkFilled}${btn.dataset.withLabel ? "<span>Saved</span>" : ""}`
      : `${ICONS.bookmark}${btn.dataset.withLabel ? "<span>Save creator</span>" : ""}`;
  });

  document.querySelectorAll("[data-bookmark-post]").forEach((btn) => {
    const key = btn.dataset.bookmarkPost;
    const saved = bookmarks.posts.some((item) => getPostKey(item) === key);
    btn.classList.toggle("bookmarked", saved);
    btn.setAttribute("aria-pressed", String(saved));
    btn.setAttribute("aria-label", saved ? "Remove post bookmark" : "Bookmark post");
    btn.innerHTML = saved ? ICONS.bookmarkFilled : ICONS.bookmark;
  });
}

/* ==========================================================================
   API Client with GitHub Pages Static Fallback Support
   ========================================================================== */

async function fetchJsonFromBase(base, path, useCssAccept = false) {
  const headers = useCssAccept
    ? { Accept: "text/css" }
    : { Accept: "application/json, text/plain" };

  const response = await fetch(base + path, { headers });
  const responseText = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    parsed = responseText;
  }

  if (!response.ok) {
    const detail =
      parsed && typeof parsed === "object"
        ? parsed.error || parsed.detail || `API returned ${response.status}`
        : `API returned ${response.status}`;
    const error = new Error(detail);
    error.status = response.status;
    error.isHtml = typeof parsed === "string" && /<!doctype|<html/i.test(parsed);
    throw error;
  }

  // Static hosts (e.g. GitHub Pages) can return HTML 200/404 pages for missing /api/v1/* routes.
  if (typeof parsed === "string" && /<!doctype|<html/i.test(parsed)) {
    const error = new Error("API proxy not available on this host");
    error.status = 404;
    error.isHtml = true;
    throw error;
  }

  return parsed;
}

async function apiGet(path) {
  try {
    return await fetchJsonFromBase(apiBase, path, false);
  } catch (error) {
    // If same-origin /api/v1 is missing (e.g. static host / GitHub Pages custom domain),
    // first try the configured fallback proxy (<meta name="creatorvault-api">), then direct Coomer,
    // and finally prompt the user to link their Netlify/Vercel proxy if needed.
    const missingSameOriginProxy =
      apiBase === "/api/v1" &&
      (error.isHtml || error.status === 404 || isStaticGithubPagesHost());

    if (missingSameOriginProxy && !metaFallbackAttempted) {
      metaFallbackAttempted = true;
      const fallbackApi = getConfiguredFallbackApiBase();
      if (fallbackApi && !fallbackApi.startsWith(`${window.location.origin}/`)) {
        try {
          const fallbackData = await fetchJsonFromBase(fallbackApi, path, false);
          apiBase = fallbackApi;
          return fallbackData;
        } catch {
          // Continue to direct fallback / manual proxy prompt below.
        }
      }
    }

    if (missingSameOriginProxy && !directFallbackAttempted) {
      directFallbackAttempted = true;
      try {
        const directPath = path.startsWith("/creators?") ? "/creators" : path;
        const directData = await fetchJsonFromBase(
          `${COOMER_ORIGIN}/api/v1`,
          directPath,
          true,
        );
        apiBase = `${COOMER_ORIGIN}/api/v1`;
        return directData;
      } catch {
        showApiConfigCard(
          "Same-origin /api/v1 proxy is unavailable on this static host and the browser blocked direct Coomer requests. Paste your deployed Netlify or Vercel CreatorVault URL below to connect.",
        );
        const proxyError = new Error(
          "No API proxy detected on this static host. Connect your Netlify or Vercel proxy URL above.",
        );
        proxyError.status = 0;
        throw proxyError;
      }
    }

    if (missingSameOriginProxy) {
      showApiConfigCard();
    }

    throw error;
  }
}

/* ==========================================================================
   Toolbar & Skeleton Helpers
   ========================================================================== */

function syncSearchClearButton() {
  $("clearSearch").classList.toggle("hidden", $("search").value.length === 0);
}

function syncToolbarForView(view, creatorName = "") {
  const searchInput = $("search");
  const isBookmarks = view === "bookmarks";

  $("workspaceToolbar").classList.toggle("hidden", isBookmarks);
  $("heroSection").classList.toggle("hidden", view !== "directory");

  if (view === "detail") {
    const label = creatorName ? `Search posts by ${creatorName}…` : "Search creator's posts…";
    searchInput.placeholder = label;
    searchInput.setAttribute("aria-label", label);
    $("service").classList.add("hidden");
    $("sort").classList.add("hidden");
    $("mediaFilterBar").classList.remove("hidden");
  } else if (view === "recent") {
    searchInput.placeholder = "Search recent posts…";
    searchInput.setAttribute("aria-label", "Search recent posts");
    $("service").classList.remove("hidden");
    $("sort").classList.add("hidden");
    $("mediaFilterBar").classList.remove("hidden");
  } else if (view === "directory") {
    searchInput.placeholder = "Search creators…";
    searchInput.setAttribute("aria-label", "Search creators");
    $("service").classList.remove("hidden");
    $("sort").classList.remove("hidden");
    $("mediaFilterBar").classList.add("hidden");
  }

  syncSearchClearButton();
}

function syncNavTabs(tab) {
  const map = {
    directory: "creatorsTab",
    recent: "mediaTab",
    bookmarks: "bookmarksTab",
  };
  for (const [key, id] of Object.entries(map)) {
    const active = key === tab;
    $(id).classList.toggle("active", active);
    if (active) {
      $(id).setAttribute("aria-current", "page");
    } else {
      $(id).removeAttribute("aria-current");
    }
  }
}

function syncMediaTypeButtons() {
  $("mediaTypeControl")
    .querySelectorAll("[data-media-type]")
    .forEach((btn) => {
      const active = btn.dataset.mediaType === mediaTypeFilter;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
}

function renderCreatorSkeletons(count = 6) {
  $("creatorGrid").innerHTML = Array.from({ length: count })
    .map(
      () => `
        <div class="skeleton-card skeleton-creator" aria-hidden="true">
          <div class="skeleton skeleton-avatar"></div>
          <div class="skeleton-lines">
            <div class="skeleton skeleton-line med"></div>
            <div class="skeleton skeleton-line short"></div>
          </div>
        </div>
      `,
    )
    .join("");
}

function renderPostSkeletons(containerId, count = 3) {
  $(containerId).innerHTML = Array.from({ length: count })
    .map(
      () => `
        <div class="skeleton-card" aria-hidden="true">
          <div class="skeleton skeleton-thumb"></div>
          <div class="skeleton-post-meta">
            <div class="skeleton skeleton-line med"></div>
            <div class="skeleton skeleton-line short"></div>
          </div>
        </div>
      `,
    )
    .join("");
}

function renderProfileSkeleton() {
  $("profile").innerHTML = `
    <div class="skeleton skeleton-banner" aria-hidden="true"></div>
    <div class="profile-body" aria-hidden="true">
      <div class="profile-top-row">
        <div class="skeleton profile-avatar"></div>
      </div>
      <div class="skeleton skeleton-line med skeleton-gap"></div>
      <div class="skeleton skeleton-line short"></div>
    </div>
  `;
}

function updateServiceOptions(services) {
  if (!Array.isArray(services) || !services.length) return;
  const normalized = [...new Set(services.filter(Boolean).map(String))].sort();
  if (
    normalized.length === knownServices.length &&
    normalized.every((value, idx) => value === knownServices[idx])
  ) {
    return;
  }
  knownServices = normalized;
  const previousValue = $("service").value;
  $("service").innerHTML = [
    '<option value="">All platforms</option>',
    ...knownServices.map(
      (service) => `<option value="${escapeHtml(service)}">${escapeHtml(service)}</option>`,
    ),
  ].join("");
  if (knownServices.includes(previousValue)) {
    $("service").value = previousValue;
  }
}

function bindAvatarFallbacks(container) {
  container.querySelectorAll(".avatar img").forEach((img) => {
    img.addEventListener(
      "error",
      () => {
        const parent = img.parentElement;
        if (parent) {
          parent.textContent = img.dataset.fallback || "?";
        }
      },
      { once: true },
    );
  });
}

function bindThumbFallbacks(container) {
  container.querySelectorAll("img.thumb").forEach((img) => {
    img.addEventListener("error", () => {
      const fallback = img.dataset.fallback;
      if (fallback && img.src !== fallback) {
        img.dataset.fallback = "";
        img.src = fallback;
        return;
      }
      const placeholder = document.createElement("div");
      placeholder.className = "thumb-placeholder";
      placeholder.innerHTML = `${ICONS.image}<span>Preview unavailable</span>`;
      img.replaceWith(placeholder);
    });
  });
}

function bindCardActivation(element, onActivate) {
  element.addEventListener("click", (event) => {
    if (event.target.closest("button, a")) return;
    onActivate();
  });
  element.addEventListener("keydown", (event) => {
    if (event.target.closest("button, a")) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate();
    }
  });
}

/* ==========================================================================
   Creators Directory
   ========================================================================== */

function buildCreatorCardHtml(creator) {
  const name = getCreatorName(creator);
  const service = getCreatorService(creator);
  const id = getCreatorId(creator);
  const iconUrl = getCreatorIconUrl(service, id);
  const initial = name.slice(0, 1).toUpperCase() || "?";
  const favCount = Number(creator?.favorited) || 0;
  const updatedText = creator?.updated ? formatDate(creator.updated) : "";
  const saved = isCreatorBookmarked(service, id);

  const avatarMarkup = iconUrl
    ? `<img loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(iconUrl)}" data-fallback="${escapeHtml(initial)}" alt="">`
    : escapeHtml(initial);

  const metaParts = [`<span class="meta-service">${escapeHtml(service)}</span>`];
  if (favCount > 0) {
    metaParts.push(`<span class="tabular">${favCount.toLocaleString()} favorites</span>`);
  }
  if (updatedText) {
    metaParts.push(`<span>Updated ${escapeHtml(updatedText)}</span>`);
  }

  return `
    <article class="card creator" role="button" tabindex="0" data-service="${escapeHtml(service)}" data-id="${escapeHtml(id)}">
      <div class="avatar">${avatarMarkup}</div>
      <div class="creator-body">
        <h3>${escapeHtml(name)}</h3>
        <div class="meta-row">
          ${metaParts.join('<span class="meta-sep" aria-hidden="true">·</span>')}
        </div>
      </div>
      <button
        type="button"
        class="bookmark-btn ${saved ? "bookmarked" : ""}"
        data-bookmark-creator="1"
        data-service="${escapeHtml(service)}"
        data-id="${escapeHtml(id)}"
        aria-pressed="${String(saved)}"
        aria-label="${saved ? "Remove creator bookmark" : "Bookmark creator"}"
        title="${saved ? "Remove bookmark" : "Save creator"}"
      >
        ${saved ? ICONS.bookmarkFilled : ICONS.bookmark}
      </button>
    </article>
  `;
}

function renderCreatorCards(append = false) {
  const grid = $("creatorGrid");
  const startIndex = append ? grid.children.length : 0;
  const slice = append ? creators.slice(startIndex) : creators;

  const html = slice.map(buildCreatorCardHtml).join("");

  if (append) {
    grid.insertAdjacentHTML("beforeend", html);
  } else {
    grid.innerHTML = html;
  }

  bindAvatarFallbacks(grid);

  const newCards = [...grid.querySelectorAll(".creator")].slice(startIndex);
  newCards.forEach((element, idx) => {
    const creator = slice[idx];
    bindCardActivation(element, () => {
      openCreator(element.dataset.service, element.dataset.id, "directory", creator);
    });
    const bmBtn = element.querySelector("[data-bookmark-creator]");
    if (bmBtn && creator) {
      bmBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleCreatorBookmark(creator);
      });
    }
  });

  $("creatorCount").textContent =
    creatorTotal > creators.length
      ? `${creators.length.toLocaleString()} of ${creatorTotal.toLocaleString()}`
      : `${creators.length.toLocaleString()} shown`;

  if (creators.length === 0) {
    $("creatorEmpty").textContent = "No creators match your search.";
  }
  $("creatorEmpty").classList.toggle("hidden", creators.length > 0);
  $("moreCreators").classList.toggle("hidden", !hasMoreCreators);
  $("moreCreators").disabled = isLoadingCreators || !hasMoreCreators;
}

function applyClientFallbackCreators(reset) {
  const query = $("search").value.trim().toLowerCase();
  const selectedService = $("service").value.toLowerCase();
  const sort = $("sort").value;

  let filtered = clientSideCreatorsFallback.filter((creator) => {
    const matchesService =
      !selectedService || getCreatorService(creator).toLowerCase() === selectedService;
    if (!matchesService) return false;
    if (!query) return true;
    const text = [getCreatorName(creator), getCreatorId(creator), getCreatorService(creator)]
      .join(" ")
      .toLowerCase();
    return text.includes(query);
  });

  if (sort === "updated") {
    filtered = [...filtered].sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0));
  } else if (sort === "name") {
    filtered = [...filtered].sort((a, b) => getCreatorName(a).localeCompare(getCreatorName(b)));
  } else {
    filtered = [...filtered].sort((a, b) => (Number(b.favorited) || 0) - (Number(a.favorited) || 0));
  }

  const nextOffset = reset ? 0 : creatorOffset;
  const batch = filtered.slice(nextOffset, nextOffset + CREATORS_PAGE_SIZE);
  creators = reset ? batch : creators.concat(batch);
  creatorOffset = creators.length;
  creatorTotal = filtered.length;
  hasMoreCreators = creatorOffset < creatorTotal;

  renderCreatorCards(!reset);
  setStatus(
    `Loaded ${creatorDirectoryTotal.toLocaleString()} creators (${creatorTotal.toLocaleString()} matching).`,
  );
}

async function loadCreators({ reset = true } = {}) {
  if (!reset && (isLoadingCreators || !hasMoreCreators)) return;

  if (clientSideCreatorsFallback) {
    applyClientFallbackCreators(reset);
    return;
  }

  const requestId = ++creatorsRequestId;
  if (reset) {
    creatorOffset = 0;
    creators = [];
    hasMoreCreators = false;
    $("creatorEmpty").classList.add("hidden");
    $("moreCreators").classList.add("hidden");
    renderCreatorSkeletons(6);
  }

  isLoadingCreators = true;
  $("moreCreators").disabled = true;
  setStatus(reset ? "Loading creator directory…" : "Loading more creators…");

  const params = new URLSearchParams({
    paginated: "1",
    offset: String(creatorOffset),
    limit: String(CREATORS_PAGE_SIZE),
    sort: $("sort").value || "popular",
  });

  const q = $("search").value.trim();
  const service = $("service").value.trim();
  if (q) params.set("q", q);
  if (service) params.set("service", service);

  try {
    const data = await apiGet(`/creators?${params.toString()}`);
    if (requestId !== creatorsRequestId) return;

    if (Array.isArray(data)) {
      clientSideCreatorsFallback = data;
      creatorDirectoryTotal = data.length;
      updateServiceOptions(data.map(getCreatorService));
      isLoadingCreators = false;
      applyClientFallbackCreators(true);
      return;
    }

    const batch = Array.isArray(data?.items) ? data.items : toArray(data);
    updateServiceOptions(data?.services || batch.map(getCreatorService));

    creators = reset ? batch : creators.concat(batch);
    creatorOffset = creators.length;
    creatorTotal = Number(data?.total ?? creators.length);
    creatorDirectoryTotal = Number(data?.totalCreators ?? creatorTotal);
    hasMoreCreators = Boolean(data?.hasMore ?? creatorOffset < creatorTotal);

    isLoadingCreators = false;
    renderCreatorCards(!reset);
    setStatus(
      q || service
        ? `Found ${creatorTotal.toLocaleString()} matching creators out of ${creatorDirectoryTotal.toLocaleString()}.`
        : `Loaded ${creatorDirectoryTotal.toLocaleString()} creators.`,
    );
  } catch (error) {
    if (requestId !== creatorsRequestId) return;
    isLoadingCreators = false;
    $("moreCreators").disabled = false;
    setStatus(`Could not load creators: ${error.message}`);
    if (reset) {
      $("creatorGrid").innerHTML = "";
      const emptyEl = $("creatorEmpty");
      emptyEl.innerHTML = `
        <span>Could not load creators: ${escapeHtml(error.message)}</span>
        <div class="empty-actions">
          <button type="button" class="primary" data-retry-creators="1">Retry</button>
          <button type="button" data-open-proxy-config="1">API proxy settings</button>
        </div>
      `;
      emptyEl.querySelector("[data-retry-creators]")?.addEventListener("click", () => {
        directFallbackAttempted = false;
        loadCreators({ reset: true });
      });
      emptyEl.querySelector("[data-open-proxy-config]")?.addEventListener("click", () => {
        showApiConfigCard();
      });
      emptyEl.classList.remove("hidden");
      $("moreCreators").classList.add("hidden");
    }
  }
}

/* ==========================================================================
   Post Card Rendering (Shared across Creator Posts, Recent Media, Bookmarks)
   ========================================================================== */

function buildPostCardHtml(post, index, { showService = false } = {}) {
  const preview = getPostPreviewInfo(post);
  const isTextOnly = preview.count === 0;
  const rawTitle = stripHtmlToText(post.title);
  const rawBody = stripHtmlToText(post.content || post.substring || "");
  const saved = isPostBookmarked(post);
  const postKey = getPostKey(post);

  let thumbSection = "";
  if (!isTextOnly) {
    let mediaMarkup;
    if (preview.thumbUrl) {
      mediaMarkup = `<img class="thumb" loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(preview.thumbUrl)}" data-fallback="${escapeHtml(preview.fallbackUrl)}" alt="">`;
    } else if (preview.hasVideo) {
      mediaMarkup = `<div class="thumb-placeholder">${ICONS.video}<span>Video attachment</span></div>`;
    } else {
      mediaMarkup = `<div class="thumb-placeholder">${ICONS.file}<span>Attached file</span></div>`;
    }

    const icon = preview.hasVideo ? ICONS.video : ICONS.image;
    const label =
      preview.count > 1
        ? `${preview.count} files`
        : preview.hasVideo
          ? "Video"
          : "Image";
    const overlayMarkup = `<span class="media-overlay-indicator">${icon}<span>${escapeHtml(label)}</span></span>`;

    thumbSection = `
      <div class="thumb-wrap">
        ${mediaMarkup}
        ${overlayMarkup}
      </div>
    `;
  }

  let contentMarkup;
  if (isTextOnly) {
    const cleanTitle = rawTitle ? truncateText(rawTitle, 140) : "";
    const normalizedTitlePrefix = rawTitle.replace(/\.{2,}$|…$/, "").trim().toLowerCase();
    const bodyDuplicatesTitle =
      !rawBody ||
      (normalizedTitlePrefix.length > 0 &&
        rawBody.toLowerCase() === normalizedTitlePrefix);
    const bodyStartsWithTitle =
      rawTitle &&
      rawBody &&
      normalizedTitlePrefix.length > 0 &&
      rawBody.toLowerCase().startsWith(normalizedTitlePrefix) &&
      rawBody.length > rawTitle.length;

    if (bodyStartsWithTitle) {
      contentMarkup = `<p class="text-post-body">${escapeHtml(truncateText(rawBody, 600))}</p>`;
    } else if (cleanTitle && !bodyDuplicatesTitle) {
      contentMarkup = `
        <strong>${escapeHtml(cleanTitle)}</strong>
        <p class="text-post-body">${escapeHtml(truncateText(rawBody, 500))}</p>
      `;
    } else if (rawBody) {
      contentMarkup = `<p class="text-post-body">${escapeHtml(truncateText(rawBody, 600))}</p>`;
    } else {
      contentMarkup = `<strong>${escapeHtml(cleanTitle || `Post ${index + 1}`)}</strong>`;
    }
  } else {
    const cleanTitle = truncateText(rawTitle || rawBody || `Post ${index + 1}`, 130);
    contentMarkup = `<strong>${escapeHtml(cleanTitle)}</strong>`;
  }

  const metaParts = [];
  if (showService && post.service) {
    metaParts.push(`<span class="meta-service">${escapeHtml(post.service)}</span>`);
  }
  const dateText = formatDate(post.published || post.added);
  if (dateText) {
    metaParts.push(`<span>${escapeHtml(dateText)}</span>`);
  }
  if (preview.count > 0) {
    const fileLabel = preview.count === 1 ? "1 file" : `${preview.count} files`;
    metaParts.push(`<span class="tabular">${fileLabel}</span>`);
  } else {
    metaParts.push("<span>Text post</span>");
  }

  return `
    <article class="card media ${isTextOnly ? "text-post" : ""}" role="button" tabindex="0" data-index="${index}">
      ${thumbSection}
      <div class="media-body">
        <div class="media-text">
          ${contentMarkup}
          <div class="meta-row">
            ${metaParts.join('<span class="meta-sep" aria-hidden="true">·</span>')}
          </div>
        </div>
        <button
          type="button"
          class="bookmark-btn ${saved ? "bookmarked" : ""}"
          data-bookmark-post="${escapeHtml(postKey)}"
          aria-pressed="${String(saved)}"
          aria-label="${saved ? "Remove post bookmark" : "Bookmark post"}"
          title="${saved ? "Remove bookmark" : "Save post"}"
        >
          ${saved ? ICONS.bookmarkFilled : ICONS.bookmark}
        </button>
      </div>
    </article>
  `;
}

function wirePostGrid(gridElement, visiblePosts, allowOpenCreator) {
  bindThumbFallbacks(gridElement);

  gridElement.querySelectorAll(".media").forEach((element, idx) => {
    const post = visiblePosts[idx];
    if (!post) return;

    bindCardActivation(element, () => {
      openLightbox(visiblePosts, idx, allowOpenCreator);
    });

    const bmBtn = element.querySelector("[data-bookmark-post]");
    if (bmBtn) {
      bmBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        togglePostBookmark(post);
      });
    }
  });
}

/* ==========================================================================
   Creator Profile & Posts View
   ========================================================================== */

async function openCreator(
  service,
  id,
  fromTab = activeTab,
  creatorHint = null,
  { initialQuery = "", skipHistory = false, replaceHistory = false } = {},
) {
  if (!service || !id) return;

  if ($("detail").classList.contains("hidden")) {
    savedListSearch = $("search").value;
  }
  clearTimeout(searchDebounceTimer);
  $("search").value = initialQuery;

  returnTab = fromTab === "recent" ? "recent" : fromTab === "bookmarks" ? "bookmarks" : "directory";
  $("backLabel").textContent =
    returnTab === "recent"
      ? "Back to recent media"
      : returnTab === "bookmarks"
        ? "Back to bookmarks"
        : "Back to creators";

  const requestId = ++creatorRequestId;
  postRequestId += 1;
  isLoadingPosts = false;
  hasMorePosts = true;
  selectedCreator = {
    service,
    id,
    name: creatorHint?.name || id,
    favorited: Number(creatorHint?.favorited) || 0,
  };
  selectedProfileData = null;
  selectedProfilePostCount = null;
  postOffset = 0;
  posts = [];
  chronologicalPosts = [];
  loadedPostOffsets = new Set();
  remainingRandomOffsets = [];
  isCreatorPostsShuffled = false;
  isRandomizingPosts = false;

  $("postCount").textContent = "";
  $("postEmpty").classList.add("hidden");
  $("more").textContent = "Load more posts";
  $("more").disabled = true;
  syncShuffleControls();

  $("directory").classList.add("hidden");
  $("recent").classList.add("hidden");
  $("bookmarks").classList.add("hidden");
  $("detail").classList.remove("hidden");
  syncToolbarForView("detail", creatorHint?.name || "");
  updateDocumentTitle(creatorHint?.name || id);
  if (!skipHistory) {
    syncUrlHash({ replace: replaceHistory, includePost: false });
  }
  renderProfileSkeleton();
  renderPostSkeletons("postGrid", 3);
  setStatus("Loading creator profile…");
  window.scrollTo({ top: 0, behavior: "instant" });

  try {
    const profile = await apiGet(
      `/${encodeURIComponent(service)}/user/${encodeURIComponent(id)}/profile`,
    );
    if (requestId !== creatorRequestId) return;

    selectedProfileData = profile;
    const displayName = profile?.name || creatorHint?.name || id;
    selectedCreator = {
      service,
      id,
      name: displayName,
      favorited: Number(creatorHint?.favorited || profile?.favorited) || 0,
    };

    syncToolbarForView("detail", displayName);
    updateDocumentTitle(displayName);

    const initial = String(displayName).slice(0, 1).toUpperCase() || "?";
    const iconUrl = getCreatorIconUrl(service, id);
    const bannerUrl = getCreatorBannerUrl(service, id);
    const postCount = Number(profile?.post_count);
    selectedProfilePostCount = Number.isFinite(postCount) && postCount >= 0 ? postCount : null;

    const saved = isCreatorBookmarked(service, id);
    const statsParts = [`<span class="meta-service">${escapeHtml(service)}</span>`];
    if (selectedProfilePostCount !== null) {
      statsParts.push(
        `<span class="tabular">${selectedProfilePostCount.toLocaleString()} posts</span>`,
      );
    }
    if (selectedCreator.favorited > 0) {
      statsParts.push(
        `<span class="tabular">${selectedCreator.favorited.toLocaleString()} favorites</span>`,
      );
    }
    const updatedDate = formatDate(profile?.updated || profile?.indexed);
    if (updatedDate) {
      statsParts.push(`<span>Updated ${escapeHtml(updatedDate)}</span>`);
    }

    const description = stripHtmlToText(profile?.description || "");

    $("profile").innerHTML = `
      <div class="profile-banner">
        <img loading="eager" referrerpolicy="no-referrer" src="${escapeHtml(bannerUrl)}" alt="">
      </div>
      <div class="profile-body">
        <div class="profile-top-row">
          <div class="avatar profile-avatar">
            <img loading="eager" referrerpolicy="no-referrer" src="${escapeHtml(iconUrl)}" data-fallback="${escapeHtml(initial)}" alt="">
          </div>
          <div class="profile-actions">
            <button
              id="profileShareBtn"
              type="button"
              class="icon-btn"
              title="Copy shareable creator link"
            >
              ${ICONS.link}
              <span>Share</span>
            </button>
            <button
              id="profileBookmarkBtn"
              type="button"
              class="icon-btn ${saved ? "bookmarked" : ""}"
              data-bookmark-creator="1"
              data-with-label="1"
              data-service="${escapeHtml(service)}"
              data-id="${escapeHtml(id)}"
              aria-pressed="${String(saved)}"
            >
              ${saved ? ICONS.bookmarkFilled : ICONS.bookmark}
              <span>${saved ? "Saved" : "Save creator"}</span>
            </button>
          </div>
        </div>
        <h2>${escapeHtml(displayName)}</h2>
        <div class="meta-row">
          ${statsParts.join('<span class="meta-sep" aria-hidden="true">·</span>')}
        </div>
        ${description ? `<p class="profile-desc">${escapeHtml(description)}</p>` : ""}
      </div>
    `;

    const bannerImg = $("profile").querySelector(".profile-banner img");
    if (bannerImg) {
      bannerImg.addEventListener("error", () => bannerImg.remove(), { once: true });
    }
    bindAvatarFallbacks($("profile"));
    $("profileShareBtn")?.addEventListener("click", () => {
      const shareUrl = `${window.location.origin}${window.location.pathname}${window.location.search}${buildHashForCurrentState({ includePost: false })}`;
      copyShareableUrl(shareUrl, "Creator link copied");
    });
    $("profileBookmarkBtn").addEventListener("click", () => {
      toggleCreatorBookmark(selectedCreator);
    });

    await loadPosts(true, requestId);
  } catch (error) {
    if (requestId !== creatorRequestId) return;
    $("profile").innerHTML = `
      <div class="profile-body profile-error">
        <strong>Creator profile unavailable</strong>
        <p class="muted">${escapeHtml(error.message)}</p>
      </div>
    `;
    $("postGrid").innerHTML = "";
    setStatus(`Could not load profile: ${error.message}`);
  }
}

function syncShuffleControls() {
  const btn = $("randomizePostsBtn");
  const label = $("randomizePostsLabel");
  const resetBtn = $("resetOrderBtn");
  if (!btn || !label || !resetBtn) return;

  btn.disabled = isLoadingPosts || isRandomizingPosts || posts.length === 0;
  btn.classList.toggle("active-toggle", isCreatorPostsShuffled);
  btn.setAttribute("aria-pressed", String(isCreatorPostsShuffled));
  label.textContent = isRandomizingPosts
    ? "Shuffling…"
    : isCreatorPostsShuffled
      ? "Shuffle again"
      : "Randomize";
  resetBtn.classList.toggle("hidden", !isCreatorPostsShuffled);
  resetBtn.disabled = isLoadingPosts || isRandomizingPosts;
}

function buildRemainingRandomOffsets() {
  if (
    selectedProfilePostCount === null ||
    selectedProfilePostCount <= POSTS_PAGE_SIZE
  ) {
    return [];
  }
  const available = [];
  for (let offset = 0; offset < selectedProfilePostCount; offset += POSTS_PAGE_SIZE) {
    if (!loadedPostOffsets.has(offset)) {
      available.push(offset);
    }
  }
  return shuffleArray(available);
}

function mergeUniquePosts(target, incoming) {
  const seen = new Set(target.map(getPostKey));
  const added = [];
  for (const post of incoming) {
    const key = getPostKey(post);
    if (seen.has(key)) continue;
    seen.add(key);
    target.push(post);
    added.push(post);
  }
  return added;
}

async function randomizeCreatorPosts() {
  if (!selectedCreator || isLoadingPosts || isRandomizingPosts || posts.length === 0) return;

  const expectedCreator = creatorRequestId;
  const requestId = ++postRequestId;
  const creator = { ...selectedCreator };
  const query = $("search").value.trim();

  isRandomizingPosts = true;
  isCreatorPostsShuffled = true;
  $("more").disabled = true;
  syncShuffleControls();

  try {
    if (!query && selectedProfilePostCount !== null && selectedProfilePostCount > POSTS_PAGE_SIZE) {
      if (remainingRandomOffsets.length === 0) {
        remainingRandomOffsets = buildRemainingRandomOffsets();
      }

      const offsetsToFetch = remainingRandomOffsets.splice(0, 2);
      if (offsetsToFetch.length > 0) {
        setStatus("Pulling random posts across this creator's archive…");
        const results = await Promise.allSettled(
          offsetsToFetch.map(async (offset) => {
            const data = await apiGet(
              `/${encodeURIComponent(creator.service)}/user/${encodeURIComponent(creator.id)}/posts?o=${offset}`,
            );
            return { offset, batch: toArray(data) };
          }),
        );
        if (requestId !== postRequestId || expectedCreator !== creatorRequestId) return;

        for (const outcome of results) {
          if (outcome.status === "fulfilled") {
            loadedPostOffsets.add(outcome.value.offset);
            mergeUniquePosts(posts, outcome.value.batch);
          }
        }
      }
    }

    if (requestId !== postRequestId || expectedCreator !== creatorRequestId) return;

    posts = shuffleArray(posts);
    for (const post of posts) {
      shufflePostMediaOrder(post);
    }

    if (!query && selectedProfilePostCount !== null && selectedProfilePostCount > POSTS_PAGE_SIZE) {
      hasMorePosts = remainingRandomOffsets.length > 0;
    }

    isRandomizingPosts = false;
    $("more").textContent = hasMorePosts ? "Load more random posts" : "No more posts";
    $("more").disabled = !hasMorePosts;
    syncShuffleControls();
    renderPosts();
    setStatus(`Randomized ${posts.length.toLocaleString()} posts and pictures.`);
    showToast("Randomized posts & pictures");
  } catch (error) {
    if (requestId !== postRequestId || expectedCreator !== creatorRequestId) return;
    isRandomizingPosts = false;
    syncShuffleControls();
    $("more").disabled = !hasMorePosts;
    setStatus(`Could not randomize posts: ${error.message}`);
  }
}

function resetCreatorPostOrder() {
  if (!selectedCreator || isLoadingPosts || isRandomizingPosts) return;

  isCreatorPostsShuffled = false;
  for (const post of posts) {
    delete post._shuffledFiles;
  }
  for (const post of chronologicalPosts) {
    delete post._shuffledFiles;
  }

  posts = [...chronologicalPosts];
  const query = $("search").value.trim();
  hasMorePosts =
    chronologicalPosts.length > 0 &&
    chronologicalPosts.length % POSTS_PAGE_SIZE === 0 &&
    (query.length > 0 ||
      selectedProfilePostCount === null ||
      chronologicalPosts.length < selectedProfilePostCount);

  $("more").textContent = hasMorePosts ? "Load more posts" : "No more posts";
  $("more").disabled = !hasMorePosts;
  syncShuffleControls();
  renderPosts();
  setStatus(`Showing ${posts.length.toLocaleString()} posts in original order.`);
  showToast("Restored original order");
}

async function loadPosts(reset = false, expectedCreatorRequest = creatorRequestId) {
  if (!selectedCreator) return;
  if (!reset && (isLoadingPosts || isRandomizingPosts || !hasMorePosts)) return;
  if (expectedCreatorRequest !== creatorRequestId) return;

  const requestId = ++postRequestId;
  const creator = { ...selectedCreator };
  const query = $("search").value.trim();

  if (reset) {
    postOffset = 0;
    posts = [];
    chronologicalPosts = [];
    loadedPostOffsets = new Set();
    remainingRandomOffsets = [];
    isCreatorPostsShuffled = false;
    isRandomizingPosts = false;
    hasMorePosts = true;
    $("postEmpty").classList.add("hidden");
    renderPostSkeletons("postGrid", 3);
  }

  const useRandomNextPage = !reset && isCreatorPostsShuffled && !query && remainingRandomOffsets.length > 0;
  const offsetToFetch = useRandomNextPage ? remainingRandomOffsets.shift() : postOffset;

  isLoadingPosts = true;
  $("more").disabled = true;
  syncShuffleControls();
  setStatus(
    query
      ? reset
        ? `Searching posts for "${query}"…`
        : "Loading more matching posts…"
      : useRandomNextPage
        ? "Loading more random posts…"
        : reset
          ? "Loading posts…"
          : "Loading more posts…",
  );

  const params = new URLSearchParams({ o: String(offsetToFetch) });
  if (query) params.set("q", query);

  try {
    const data = await apiGet(
      `/${encodeURIComponent(creator.service)}/user/${encodeURIComponent(creator.id)}/posts?${params.toString()}`,
    );
    if (requestId !== postRequestId || expectedCreatorRequest !== creatorRequestId) return;

    const batch = toArray(data);
    loadedPostOffsets.add(offsetToFetch);

    if (useRandomNextPage) {
      const shuffledBatch = shuffleArray(batch);
      for (const post of shuffledBatch) {
        shufflePostMediaOrder(post);
      }
      mergeUniquePosts(posts, shuffledBatch);
      hasMorePosts = remainingRandomOffsets.length > 0;
    } else if (isCreatorPostsShuffled) {
      const shuffledBatch = shuffleArray(batch);
      for (const post of shuffledBatch) {
        shufflePostMediaOrder(post);
      }
      mergeUniquePosts(posts, shuffledBatch);
      mergeUniquePosts(chronologicalPosts, batch);
      postOffset += POSTS_PAGE_SIZE;
      hasMorePosts =
        batch.length === POSTS_PAGE_SIZE &&
        (query.length > 0 ||
          selectedProfilePostCount === null ||
          chronologicalPosts.length < selectedProfilePostCount);
    } else {
      posts = reset ? batch : posts.concat(batch);
      chronologicalPosts = reset ? [...batch] : chronologicalPosts.concat(batch);
      // Coomer requires offset to be a multiple of 50; fewer than 50 items means we reached the end.
      postOffset += POSTS_PAGE_SIZE;
      hasMorePosts =
        batch.length === POSTS_PAGE_SIZE &&
        (query.length > 0 ||
          selectedProfilePostCount === null ||
          chronologicalPosts.length < selectedProfilePostCount);
    }

    renderPosts();
    $("more").textContent = hasMorePosts
      ? isCreatorPostsShuffled
        ? "Load more random posts"
        : "Load more posts"
      : "No more posts";
    setStatus(
      query
        ? `Loaded ${posts.length.toLocaleString()} posts matching "${query}".`
        : isCreatorPostsShuffled
          ? `Showing ${posts.length.toLocaleString()} randomized posts.`
          : `Loaded ${posts.length.toLocaleString()} posts.`,
    );
  } catch (error) {
    if (requestId !== postRequestId || expectedCreatorRequest !== creatorRequestId) return;

    if (error.status === 400 && /bigger than total count/i.test(error.message)) {
      hasMorePosts = false;
      $("more").textContent = "No more posts";
      setStatus(`Loaded all ${posts.length.toLocaleString()} posts.`);
    } else {
      if (reset) $("postGrid").innerHTML = "";
      setStatus(`Could not load posts: ${error.message}`);
    }
  } finally {
    if (requestId === postRequestId && expectedCreatorRequest === creatorRequestId) {
      isLoadingPosts = false;
      $("more").disabled = !hasMorePosts;
      syncShuffleControls();
    }
  }
}

function renderPosts() {
  const query = $("search").value.trim();
  const visible = posts.filter((post) => matchesMediaTypeFilter(post));

  $("postGrid").innerHTML = visible
    .map((post, index) => buildPostCardHtml(post, index, { showService: false }))
    .join("");

  wirePostGrid($("postGrid"), visible, false);
  syncShuffleControls();

  if (mediaTypeFilter !== "all") {
    $("postCount").textContent = `${visible.length.toLocaleString()} ${mediaTypeFilter} in ${posts.length.toLocaleString()} loaded`;
    $("mediaFilterSummary").textContent = `${visible.length.toLocaleString()} shown`;
  } else {
    const orderLabel = isCreatorPostsShuffled ? " · shuffled" : "";
    $("postCount").textContent =
      !query && selectedProfilePostCount !== null
        ? `${posts.length.toLocaleString()} of ${selectedProfilePostCount.toLocaleString()} posts${orderLabel}`
        : `${posts.length.toLocaleString()} ${query ? "matching " : ""}posts${orderLabel}`;
    $("mediaFilterSummary").textContent = "";
  }

  const emptyEl = $("postEmpty");
  if (visible.length === 0) {
    emptyEl.classList.remove("hidden");
    if (posts.length > 0 && mediaTypeFilter !== "all") {
      emptyEl.innerHTML = `
        <span>No ${escapeHtml(mediaTypeFilter)} in the ${posts.length.toLocaleString()} loaded posts.</span>
        <div class="empty-actions">
          <button type="button" data-reset-media-filter="1">Show all media</button>
          ${hasMorePosts ? '<button type="button" class="primary" data-load-more-posts="1">Load next 50 posts</button>' : ""}
        </div>
      `;
      emptyEl
        .querySelector("[data-reset-media-filter]")
        ?.addEventListener("click", () => setMediaTypeFilter("all"));
      emptyEl
        .querySelector("[data-load-more-posts]")
        ?.addEventListener("click", () => loadPosts(false));
    } else {
      emptyEl.textContent = query
        ? `No posts match "${query}".`
        : "No posts found for this creator.";
    }
  } else {
    emptyEl.classList.add("hidden");
  }
}

/* ==========================================================================
   Recent Media View
   ========================================================================== */

function renderRecentMedia() {
  const selectedService = $("service").value.toLowerCase();
  const visible = recentPosts.filter((post) => {
    const matchesService =
      !selectedService || String(post.service || "").toLowerCase() === selectedService;
    return matchesService && matchesMediaTypeFilter(post);
  });

  $("mediaGrid").innerHTML = visible
    .map((post, index) => buildPostCardHtml(post, index, { showService: true }))
    .join("");

  wirePostGrid($("mediaGrid"), visible, true);

  $("mediaCount").textContent =
    mediaTypeFilter !== "all" || selectedService
      ? `${visible.length.toLocaleString()} of ${recentPosts.length.toLocaleString()} loaded`
      : `${visible.length.toLocaleString()} posts`;
  $("mediaFilterSummary").textContent =
    mediaTypeFilter !== "all" ? `${visible.length.toLocaleString()} shown` : "";

  const emptyEl = $("mediaEmpty");
  if (visible.length === 0) {
    emptyEl.classList.remove("hidden");
    if (recentPosts.length > 0 && mediaTypeFilter !== "all") {
      emptyEl.innerHTML = `
        <span>No ${escapeHtml(mediaTypeFilter)} in the ${recentPosts.length.toLocaleString()} loaded posts.</span>
        <div class="empty-actions">
          <button type="button" data-reset-media-filter="1">Show all media</button>
          ${hasMoreRecent ? '<button type="button" class="primary" data-load-more-recent="1">Load next 50 posts</button>' : ""}
        </div>
      `;
      emptyEl
        .querySelector("[data-reset-media-filter]")
        ?.addEventListener("click", () => setMediaTypeFilter("all"));
      emptyEl
        .querySelector("[data-load-more-recent]")
        ?.addEventListener("click", () => loadRecentMedia({ reset: false }));
    } else {
      emptyEl.textContent = "No recent media matches your filter.";
    }
  } else {
    emptyEl.classList.add("hidden");
  }

  $("moreRecent").classList.toggle("hidden", !hasMoreRecent);
  $("moreRecent").disabled = isLoadingRecent || !hasMoreRecent;
}

async function loadRecentMedia({ reset = true } = {}) {
  if (!reset && (isLoadingRecent || !hasMoreRecent)) return;

  const requestId = ++recentRequestId;
  if (reset) {
    recentOffset = 0;
    recentPosts = [];
    hasMoreRecent = true;
    $("mediaEmpty").classList.add("hidden");
    $("moreRecent").classList.add("hidden");
    renderPostSkeletons("mediaGrid", 3);
  }

  isLoadingRecent = true;
  $("moreRecent").disabled = true;
  setStatus(reset ? "Loading recent posts…" : "Loading more recent posts…");

  const params = new URLSearchParams({ o: String(recentOffset) });
  const q = $("search").value.trim();
  if (q) params.set("q", q);

  try {
    const data = await apiGet(`/posts?${params.toString()}`);
    if (requestId !== recentRequestId) return;

    const batch = toArray(data);
    recentPosts = reset ? batch : recentPosts.concat(batch);
    recentOffset += POSTS_PAGE_SIZE;

    const totalCount = Number(data?.count);
    hasMoreRecent =
      batch.length === POSTS_PAGE_SIZE &&
      (!Number.isFinite(totalCount) || recentOffset < totalCount);

    isLoadingRecent = false;
    renderRecentMedia();
    setStatus(
      q
        ? `Loaded ${recentPosts.length.toLocaleString()} recent posts matching "${q}".`
        : `Loaded ${recentPosts.length.toLocaleString()} recent posts.`,
    );
  } catch (error) {
    if (requestId !== recentRequestId) return;
    isLoadingRecent = false;
    $("moreRecent").disabled = !hasMoreRecent;
    if (error.status === 400 && /bigger than total count/i.test(error.message)) {
      hasMoreRecent = false;
      $("moreRecent").classList.add("hidden");
      setStatus(`Loaded all ${recentPosts.length.toLocaleString()} recent posts.`);
    } else {
      if (reset) $("mediaGrid").innerHTML = "";
      setStatus(`Could not load recent posts: ${error.message}`);
    }
  }
}

/* ==========================================================================
   Bookmarks View
   ========================================================================== */

function renderBookmarksView() {
  $("bookmarksSubControl")
    .querySelectorAll("[data-bookmark-tab]")
    .forEach((btn) => {
      const active = btn.dataset.bookmarkTab === bookmarksSubTab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

  const grid = $("bookmarksGrid");
  const emptyEl = $("bookmarksEmpty");

  if (bookmarksSubTab === "creators") {
    const list = bookmarks.creators;
    if (!list.length) {
      grid.innerHTML = "";
      emptyEl.classList.remove("hidden");
      emptyEl.innerHTML = `
        <span>No saved creators yet. Click the bookmark icon on any creator to save them here.</span>
        <div class="empty-actions">
          <button type="button" id="goExploreCreators">Browse creators</button>
        </div>
      `;
      $("goExploreCreators")?.addEventListener("click", () => showCreatorsView());
      setStatus("No bookmarked creators yet.");
      return;
    }

    emptyEl.classList.add("hidden");
    grid.innerHTML = list.map(buildCreatorCardHtml).join("");
    bindAvatarFallbacks(grid);

    grid.querySelectorAll(".creator").forEach((element, idx) => {
      const creator = list[idx];
      bindCardActivation(element, () => {
        openCreator(creator.service, creator.id, "bookmarks", creator);
      });
      element.querySelector("[data-bookmark-creator]")?.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleCreatorBookmark(creator);
      });
    });

    setStatus(`Showing ${list.length.toLocaleString()} bookmarked creators.`);
    return;
  }

  // Bookmarked posts sub-tab
  const list = bookmarks.posts;
  if (!list.length) {
    grid.innerHTML = "";
    emptyEl.classList.remove("hidden");
    emptyEl.innerHTML = `
      <span>No saved posts yet. Click the bookmark icon on any post or inside the media viewer.</span>
      <div class="empty-actions">
        <button type="button" id="goExploreRecent">Browse recent media</button>
      </div>
    `;
    $("goExploreRecent")?.addEventListener("click", () => showRecentView());
    setStatus("No bookmarked posts yet.");
    return;
  }

  emptyEl.classList.add("hidden");
  grid.innerHTML = list
    .map((post, index) => buildPostCardHtml(post, index, { showService: true }))
    .join("");
  wirePostGrid(grid, list, true);
  setStatus(`Showing ${list.length.toLocaleString()} bookmarked posts.`);
}

/* ==========================================================================
   Rich Lightbox Viewer (Slides, Filmstrip, Post Prev/Next, Zoom, Keyboard)
   ========================================================================== */

function stopActiveViewerVideos() {
  $("viewerContent").querySelectorAll("video").forEach((video) => {
    video.pause();
    video.removeAttribute("src");
    video.load();
  });
}

function syncViewerBookmarkButton() {
  const btn = $("viewerBookmarkBtn");
  const post = viewerActivePost;
  if (!post?.id) {
    btn.classList.add("hidden");
    return;
  }
  btn.classList.remove("hidden");
  const saved = isPostBookmarked(post);
  btn.classList.toggle("bookmarked", saved);
  btn.setAttribute("aria-pressed", String(saved));
  btn.innerHTML = `${saved ? ICONS.bookmarkFilled : ICONS.bookmark}<span class="action-label">${saved ? "Saved" : "Save"}</span>`;
}

function showViewerFallback(message, originalUrl) {
  const container = $("viewerContent");
  container.classList.remove("is-image", "is-video", "is-zoomed", "is-gesturing", "is-dragging");
  const linkMarkup = isSafeHttpUrl(originalUrl)
    ? `<a class="icon-btn" href="${escapeHtml(originalUrl)}" target="_blank" rel="noopener noreferrer">Open original file</a>`
    : "";
  container.innerHTML = `
    <div class="viewer-fallback">
      ${ICONS.image}
      <span>${escapeHtml(message)}</span>
      ${linkMarkup}
    </div>
  `;
}

function getActiveViewerImage() {
  if ($("viewer").classList.contains("hidden")) return null;
  return $("viewerContent").querySelector("img");
}

function getFittedImageSize(img, stageRect) {
  const nw = img?.naturalWidth || 0;
  const nh = img?.naturalHeight || 0;
  if (!nw || !nh || !stageRect.width || !stageRect.height) {
    return { width: stageRect.width, height: stageRect.height };
  }
  const ratio = Math.min(stageRect.width / nw, stageRect.height / nh);
  return { width: nw * ratio, height: nh * ratio };
}

function clampViewerPan(panX, panY, scale, img, stageRect) {
  if (scale <= 1.01 || !img || !stageRect.width || !stageRect.height) {
    return { x: 0, y: 0 };
  }
  const fitted = getFittedImageSize(img, stageRect);
  const maxX = Math.max(0, (fitted.width * scale - stageRect.width) / 2);
  const maxY = Math.max(0, (fitted.height * scale - stageRect.height) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, panX)),
    y: Math.min(maxY, Math.max(-maxY, panY)),
  };
}

function syncViewerZoomButton() {
  const btn = $("viewerZoomBtn");
  if (!btn) return;
  const label = btn.querySelector(".action-label");
  const zoomed = viewerZoomScale > 1.02;
  btn.setAttribute("aria-pressed", String(zoomed));
  btn.classList.toggle("active-toggle", zoomed);
  if (label) {
    label.textContent = zoomed ? `${viewerZoomScale.toFixed(1)}×` : "Zoom";
  }
}

function applyViewerTransform({ animate = false } = {}) {
  const container = $("viewerContent");
  const img = getActiveViewerImage();
  const isZoomed = viewerZoomScale > 1.02;
  viewerZoomed = isZoomed;

  container.classList.toggle("is-zoomed", isZoomed);
  container.classList.toggle("is-gesturing", !animate);

  if (img) {
    if (!isZoomed) {
      img.style.transform = "translate3d(0px, 0px, 0) scale(1)";
    } else {
      img.style.transform = `translate3d(${viewerPanX.toFixed(2)}px, ${viewerPanY.toFixed(2)}px, 0) scale(${viewerZoomScale.toFixed(4)})`;
    }
  }

  syncViewerZoomButton();
}

function resetViewerZoom({ animate = false } = {}) {
  viewerZoomScale = 1;
  viewerPanX = 0;
  viewerPanY = 0;
  viewerZoomed = false;
  $("viewerContent").classList.remove("is-dragging");
  applyViewerTransform({ animate });
}

function setViewerZoomAtPoint(nextScale, clientX, clientY, { animate = true } = {}) {
  const img = getActiveViewerImage();
  if (!img) return;
  const clampedScale = Math.min(MAX_VIEWER_ZOOM, Math.max(MIN_VIEWER_ZOOM, nextScale));
  if (clampedScale <= 1.03) {
    resetViewerZoom({ animate });
    return;
  }

  const container = $("viewerContent");
  const rect = container.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const ox = (Number.isFinite(clientX) ? clientX : cx) - cx;
  const oy = (Number.isFinite(clientY) ? clientY : cy) - cy;
  const ix = (ox - viewerPanX) / viewerZoomScale;
  const iy = (oy - viewerPanY) / viewerZoomScale;
  const clamped = clampViewerPan(
    ox - ix * clampedScale,
    oy - iy * clampedScale,
    clampedScale,
    img,
    rect,
  );

  viewerZoomScale = clampedScale;
  viewerPanX = clamped.x;
  viewerPanY = clamped.y;
  applyViewerTransform({ animate });
}

function tryUpgradeViewerImage(currentImg, fullUrl, slideToken) {
  if (!currentImg || !fullUrl || !isSafeHttpUrl(fullUrl)) return;
  if (currentImg.dataset.upgradedSrc === fullUrl || currentImg.src === fullUrl) return;

  const hiRes = document.createElement("img");
  hiRes.referrerPolicy = "no-referrer";
  hiRes.alt = "";
  hiRes.dataset.upgradedSrc = fullUrl;

  const commitSwap = () => {
    if (
      slideToken !== viewerSlideToken ||
      $("viewer").classList.contains("hidden") ||
      !currentImg.isConnected ||
      hiRes.naturalWidth === 0 ||
      hiRes.naturalHeight === 0
    ) {
      return;
    }
    currentImg.replaceWith(hiRes);
    applyViewerTransform({ animate: false });
  };

  hiRes.onload = () => {
    if (typeof hiRes.decode === "function") {
      hiRes.decode().then(commitSwap, commitSwap);
    } else {
      commitSwap();
    }
  };
  hiRes.src = fullUrl;
}

function renderActiveViewerSlide() {
  stopActiveViewerVideos();
  const container = $("viewerContent");
  container.classList.remove("is-image", "is-video", "is-zoomed", "is-gesturing", "is-dragging");
  resetViewerZoom({ animate: false });
  const slideToken = ++viewerSlideToken;

  const totalSlides = viewerFiles.length;
  const current = viewerFiles[viewerSlideIndex];

  $("viewerCounter").textContent =
    totalSlides > 1 ? `${viewerSlideIndex + 1} / ${totalSlides}` : "";

  $("prevSlideBtn").classList.toggle("hidden", totalSlides <= 1);
  $("nextSlideBtn").classList.toggle("hidden", totalSlides <= 1);
  $("prevSlideBtn").disabled = viewerSlideIndex <= 0;
  $("nextSlideBtn").disabled = viewerSlideIndex >= totalSlides - 1;

  const stage = $("viewer").querySelector(".viewer-stage");
  const viewerBox = $("viewer").querySelector(".viewerbox");

  if (!current) {
    stage?.classList.add("hidden");
    viewerBox?.classList.add("is-text-only");
    container.innerHTML = "";
    $("viewerZoomBtn").classList.add("hidden");
    $("viewerDownloadLink").classList.add("hidden");
    $("viewerInfo").classList.add("text-only");
    if (!$("viewerInfo").textContent.trim()) {
      $("viewerInfo").textContent = "No text or media content available for this post.";
    }
    $("viewerInfo").classList.remove("hidden");
    return;
  }

  stage?.classList.remove("hidden");
  viewerBox?.classList.remove("is-text-only");
  $("viewerInfo").classList.remove("text-only");
  $("viewerInfo").classList.toggle("hidden", !$("viewerInfo").textContent.trim());

  if (isSafeHttpUrl(current.url)) {
    $("viewerDownloadLink").href = current.url;
    $("viewerDownloadLink").classList.remove("hidden");
  } else {
    $("viewerDownloadLink").classList.add("hidden");
  }

  if (current.isVideo) {
    container.classList.add("is-video");
    $("viewerZoomBtn").classList.add("hidden");
    container.innerHTML = `<video controls playsinline preload="metadata" referrerpolicy="no-referrer" src="${escapeHtml(current.url)}"></video>`;
    const video = container.querySelector("video");
    if (video) {
      video.addEventListener(
        "error",
        () => {
          if (slideToken !== viewerSlideToken) return;
          showViewerFallback("Video server did not respond. Try opening the original file.", current.url);
        },
        { once: true },
      );
    }
  } else {
    container.classList.add("is-image");
    $("viewerZoomBtn").classList.remove("hidden");
    // Render the fast img.coomer.st thumbnail immediately so the popup is never blank
    // while Coomer's n*.coomer.st full-res servers load or time out.
    const initialSrc = current.thumbUrl || current.url;
    const fullSrc = current.url;
    container.innerHTML = `<img referrerpolicy="no-referrer" src="${escapeHtml(initialSrc)}" alt="">`;
    const img = container.querySelector("img");
    if (img) {
      img.addEventListener("error", () => {
        if (slideToken !== viewerSlideToken) return;
        if (fullSrc && img.src !== fullSrc && !img.dataset.triedFull) {
          img.dataset.triedFull = "1";
          img.src = fullSrc;
          return;
        }
        if (current.thumbUrl && img.src !== current.thumbUrl && !img.dataset.triedThumb) {
          img.dataset.triedThumb = "1";
          img.src = current.thumbUrl;
          return;
        }
        $("viewerZoomBtn").classList.add("hidden");
        showViewerFallback("Image preview could not be loaded.", fullSrc);
      });

      if (fullSrc && fullSrc !== initialSrc) {
        tryUpgradeViewerImage(img, fullSrc, slideToken);
      }
    }
  }

  // Highlight active thumbnail in filmstrip
  $("viewerFilmstrip")
    .querySelectorAll(".film-thumb")
    .forEach((btn, idx) => {
      const active = idx === viewerSlideIndex;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-current", active ? "true" : "false");
      if (active) {
        btn.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });
}

function renderViewerFilmstrip() {
  const strip = $("viewerFilmstrip");
  if (viewerFiles.length <= 1) {
    strip.classList.add("hidden");
    strip.innerHTML = "";
    return;
  }

  strip.classList.remove("hidden");
  strip.innerHTML = viewerFiles
    .map((item, idx) => {
      const thumbContent = item.isVideo
        ? ICONS.video
        : `<img loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(item.thumbUrl || item.url)}" alt="">`;
      return `
        <button type="button" class="film-thumb ${idx === viewerSlideIndex ? "active" : ""}" data-slide-index="${idx}" aria-label="View file ${idx + 1} of ${viewerFiles.length}">
          ${thumbContent}
        </button>
      `;
    })
    .join("");

  strip.querySelectorAll(".film-thumb").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.slideIndex);
      if (Number.isInteger(idx) && idx >= 0 && idx < viewerFiles.length) {
        viewerSlideIndex = idx;
        renderActiveViewerSlide();
      }
    });
  });
}

function toggleViewerZoom(clientX, clientY) {
  if (!getActiveViewerImage()) return;
  if (viewerZoomScale > 1.05) {
    resetViewerZoom({ animate: true });
  } else {
    setViewerZoomAtPoint(2.5, clientX, clientY, { animate: true });
  }
}

function bindViewerZoomGestures() {
  const container = $("viewerContent");

  let touchMode = "none"; // "none" | "pinch" | "pan" | "swipe"
  let pinchStartDist = 1;
  let pinchStartScale = 1;
  let pinchStartPanX = 0;
  let pinchStartPanY = 0;
  let pinchStartMidX = 0;
  let pinchStartMidY = 0;

  let panStartX = 0;
  let panStartY = 0;
  let panOriginX = 0;
  let panOriginY = 0;
  let swipeStartX = 0;
  let swipeStartY = 0;
  let touchMoved = false;

  let mouseDown = false;
  let mouseDragged = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOriginX = 0;
  let dragOriginY = 0;

  const beginPinch = (t0, t1) => {
    touchMode = "pinch";
    pinchStartDist = Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
    pinchStartMidX = (t0.clientX + t1.clientX) / 2;
    pinchStartMidY = (t0.clientY + t1.clientY) / 2;
    pinchStartScale = viewerZoomScale;
    pinchStartPanX = viewerPanX;
    pinchStartPanY = viewerPanY;
    touchMoved = true;
    viewerLastGestureAt = Date.now();
  };

  container.addEventListener(
    "touchstart",
    (event) => {
      if (!getActiveViewerImage()) return;
      viewerLastGestureAt = Date.now();

      if (event.touches.length === 2) {
        event.preventDefault();
        beginPinch(event.touches[0], event.touches[1]);
      } else if (event.touches.length === 1) {
        const t = event.touches[0];
        touchMode = viewerZoomScale > 1.02 ? "pan" : "swipe";
        panStartX = t.clientX;
        panStartY = t.clientY;
        swipeStartX = t.clientX;
        swipeStartY = t.clientY;
        panOriginX = viewerPanX;
        panOriginY = viewerPanY;
        touchMoved = false;
        if (touchMode === "pan") {
          event.preventDefault();
        }
      }
    },
    { passive: false },
  );

  container.addEventListener(
    "touchmove",
    (event) => {
      const img = getActiveViewerImage();
      if (!img) return;
      viewerLastGestureAt = Date.now();

      if (event.touches.length === 2) {
        event.preventDefault();
        const t0 = event.touches[0];
        const t1 = event.touches[1];
        if (touchMode !== "pinch") {
          beginPinch(t0, t1);
          return;
        }
        const dist = Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        const rect = container.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;

        const nextScale = Math.min(
          MAX_VIEWER_ZOOM,
          Math.max(MIN_VIEWER_ZOOM, pinchStartScale * (dist / pinchStartDist)),
        );
        const ox = pinchStartMidX - cx;
        const oy = pinchStartMidY - cy;
        const ix = (ox - pinchStartPanX) / pinchStartScale;
        const iy = (oy - pinchStartPanY) / pinchStartScale;
        const nx = midX - cx;
        const ny = midY - cy;
        const clamped = clampViewerPan(
          nx - ix * nextScale,
          ny - iy * nextScale,
          nextScale,
          img,
          rect,
        );

        viewerZoomScale = nextScale;
        viewerPanX = clamped.x;
        viewerPanY = clamped.y;
        applyViewerTransform({ animate: false });
      } else if (event.touches.length === 1) {
        const t = event.touches[0];
        const dx = t.clientX - panStartX;
        const dy = t.clientY - panStartY;
        if (Math.hypot(dx, dy) > 6) {
          touchMoved = true;
        }

        if (touchMode === "pan") {
          event.preventDefault();
          const rect = container.getBoundingClientRect();
          const clamped = clampViewerPan(
            panOriginX + dx,
            panOriginY + dy,
            viewerZoomScale,
            img,
            rect,
          );
          viewerPanX = clamped.x;
          viewerPanY = clamped.y;
          applyViewerTransform({ animate: false });
        }
      }
    },
    { passive: false },
  );

  const handleTouchEnd = (event) => {
    const img = getActiveViewerImage();
    if (!img) {
      touchMode = "none";
      return;
    }

    viewerLastGestureAt = Date.now();

    if (event.touches.length === 1 && touchMode === "pinch") {
      const t = event.touches[0];
      touchMode = viewerZoomScale > 1.02 ? "pan" : "none";
      panStartX = t.clientX;
      panStartY = t.clientY;
      panOriginX = viewerPanX;
      panOriginY = viewerPanY;
      return;
    }

    if (event.touches.length === 0) {
      if (touchMode === "pinch") {
        if (viewerZoomScale < 1.06) {
          resetViewerZoom({ animate: true });
        } else {
          applyViewerTransform({ animate: true });
        }
      } else if (touchMode === "pan") {
        if (!touchMoved) {
          resetViewerZoom({ animate: true });
        } else {
          applyViewerTransform({ animate: true });
        }
      } else if (touchMode === "swipe") {
        const changed = event.changedTouches[0];
        if (changed && touchMoved) {
          const dx = changed.clientX - swipeStartX;
          const dy = changed.clientY - swipeStartY;
          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4 && viewerFiles.length > 1) {
            stepViewerSlide(dx < 0 ? 1 : -1);
          }
        } else if (changed && !touchMoved) {
          toggleViewerZoom(changed.clientX, changed.clientY);
        }
      }
      touchMode = "none";
    }
  };

  container.addEventListener("touchend", handleTouchEnd, { passive: true });
  container.addEventListener("touchcancel", handleTouchEnd, { passive: true });

  // Prevent Safari WebKit's native page pinch-zoom inside the image stage
  container.addEventListener(
    "gesturestart",
    (event) => {
      if (getActiveViewerImage()) event.preventDefault();
    },
    { passive: false },
  );
  container.addEventListener(
    "gesturechange",
    (event) => {
      if (getActiveViewerImage()) event.preventDefault();
    },
    { passive: false },
  );

  // Trackpad two-finger pinch (ctrlKey + wheel) & two-finger trackpad pan when zoomed
  container.addEventListener(
    "wheel",
    (event) => {
      const img = getActiveViewerImage();
      if (!img) return;

      if (event.ctrlKey) {
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * 0.01);
        setViewerZoomAtPoint(viewerZoomScale * factor, event.clientX, event.clientY, {
          animate: false,
        });
      } else if (viewerZoomScale > 1.02) {
        event.preventDefault();
        const rect = container.getBoundingClientRect();
        const clamped = clampViewerPan(
          viewerPanX - event.deltaX,
          viewerPanY - event.deltaY,
          viewerZoomScale,
          img,
          rect,
        );
        viewerPanX = clamped.x;
        viewerPanY = clamped.y;
        applyViewerTransform({ animate: false });
      }
    },
    { passive: false },
  );

  // Mouse drag to pan when zoomed
  container.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || !getActiveViewerImage()) return;
    mouseDown = true;
    mouseDragged = false;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragOriginX = viewerPanX;
    dragOriginY = viewerPanY;
    event.preventDefault();
  });

  window.addEventListener("mousemove", (event) => {
    if (!mouseDown) return;
    const img = getActiveViewerImage();
    if (!img) {
      mouseDown = false;
      return;
    }
    const dx = event.clientX - dragStartX;
    const dy = event.clientY - dragStartY;
    if (viewerZoomScale > 1.02 && Math.hypot(dx, dy) > 4) {
      mouseDragged = true;
      container.classList.add("is-dragging");
      const rect = container.getBoundingClientRect();
      const clamped = clampViewerPan(
        dragOriginX + dx,
        dragOriginY + dy,
        viewerZoomScale,
        img,
        rect,
      );
      viewerPanX = clamped.x;
      viewerPanY = clamped.y;
      applyViewerTransform({ animate: false });
    }
  });

  window.addEventListener("mouseup", () => {
    if (!mouseDown) return;
    mouseDown = false;
    container.classList.remove("is-dragging");
    if (mouseDragged) {
      viewerLastGestureAt = Date.now();
    }
  });

  container.addEventListener("click", (event) => {
    if (!getActiveViewerImage()) return;
    if (Date.now() - viewerLastGestureAt < 500) return;
    toggleViewerZoom(event.clientX, event.clientY);
  });
}

function mergeDetailedPostFiles(basePost, detailData) {
  const detailedPost = detailData?.post || basePost;
  const serverMap = new Map();

  for (const collection of [detailData?.previews, detailData?.attachments, detailData?.videos]) {
    if (!Array.isArray(collection)) continue;
    for (const item of collection) {
      if (item?.path && item?.server && isSafeHttpUrl(item.server)) {
        serverMap.set(item.path, item.server);
      }
    }
  }

  const rawFiles = [
    ...(detailedPost?.file && typeof detailedPost.file === "object" ? [detailedPost.file] : []),
    ...(Array.isArray(detailedPost?.attachments) ? detailedPost.attachments : []),
  ];

  const seen = new Set();
  const files = [];
  for (const file of rawFiles) {
    const rawPath = extractRawFilePath(file);
    const server = rawPath ? serverMap.get(rawPath) || "" : "";
    const url = getFileUrl(file, server);
    if (!url) continue;
    const key = rawPath || url;
    if (seen.has(key)) continue;
    seen.add(key);
    const video = isVideoUrl(url);
    files.push({
      file,
      url,
      isVideo: video,
      isImage: !video && isImageUrl(url),
      thumbUrl: !video ? getThumbnailUrl(file) : "",
    });
  }

  return files;
}

async function loadPostIntoLightbox(post) {
  if (!post) return;

  const requestId = ++viewerRequestId;
  viewerActivePost = post;
  viewerFiles = getPostFiles(post);
  if (mediaTypeFilter === "videos") {
    const firstVideoIdx = viewerFiles.findIndex((item) => item.isVideo);
    viewerSlideIndex = firstVideoIdx >= 0 ? firstVideoIdx : 0;
  } else {
    const firstImageIdx = viewerFiles.findIndex((item) => !item.isVideo);
    viewerSlideIndex = firstImageIdx >= 0 ? firstImageIdx : 0;
  }

  const titleText =
    stripHtmlToText(post.title) || (viewerFiles.length ? "Post media" : "Text post");
  const initialBody = stripHtmlToText(post.content || post.substring || "");

  $("viewerTitle").textContent = truncateText(titleText, 120);
  $("viewerInfo").textContent = initialBody;
  $("viewerInfo").classList.toggle("hidden", !initialBody && viewerFiles.length > 0);

  const canOpenCreator = Boolean(viewerAllowOpenCreator && post.service && post.user);
  $("viewerCreatorBtn").classList.toggle("hidden", !canOpenCreator);

  const hasList = viewerPostList.length > 1 && viewerPostIndex >= 0;
  $("prevPostBtn").disabled = !hasList || viewerPostIndex <= 0;
  $("nextPostBtn").disabled = !hasList || viewerPostIndex >= viewerPostList.length - 1;
  $("viewerPostPos").textContent = hasList
    ? `Post ${viewerPostIndex + 1} / ${viewerPostList.length}`
    : "";

  syncViewerBookmarkButton();
  renderViewerFilmstrip();
  renderActiveViewerSlide();

  // Enrich asynchronously with full post content & exact CDN servers.
  if (post.service && post.user && post.id) {
    try {
      const detail = await apiGet(
        `/${encodeURIComponent(post.service)}/user/${encodeURIComponent(post.user)}/post/${encodeURIComponent(post.id)}`,
      );
      if (requestId !== viewerRequestId || $("viewer").classList.contains("hidden")) return;

      const fullPost = detail?.post;
      const fullText = stripHtmlToText(fullPost?.content || "");
      if (fullText) {
        $("viewerInfo").textContent = fullText;
        $("viewerInfo").classList.remove("hidden");
      }

      const detailedFiles = mergeDetailedPostFiles(post, detail);
      if (detailedFiles.length > 0) {
        const detailedByPath = new Map(
          detailedFiles.map((item) => [extractRawFilePath(item.file) || item.url, item]),
        );

        // Update existing slides with exact CDN server URLs without disturbing shuffled order.
        let updatedAnyUrl = false;
        viewerFiles = viewerFiles.map((existing) => {
          const key = extractRawFilePath(existing.file) || existing.url;
          const match = detailedByPath.get(key);
          if (match && match.url !== existing.url) {
            updatedAnyUrl = true;
            return { ...existing, url: match.url };
          }
          return existing;
        });

        // Append any extra attachments returned only by the detail endpoint.
        const existingKeys = new Set(
          viewerFiles.map((item) => extractRawFilePath(item.file) || item.url),
        );
        const extras = detailedFiles.filter(
          (item) => !existingKeys.has(extractRawFilePath(item.file) || item.url),
        );

        if (extras.length > 0) {
          const hadNoFiles = viewerFiles.length === 0;
          viewerFiles = viewerFiles.concat(extras);
          renderViewerFilmstrip();
          if (hadNoFiles) {
            renderActiveViewerSlide();
          } else {
            const totalSlides = viewerFiles.length;
            $("viewerCounter").textContent =
              totalSlides > 1 ? `${viewerSlideIndex + 1} / ${totalSlides}` : "";
            $("prevSlideBtn").classList.toggle("hidden", totalSlides <= 1);
            $("nextSlideBtn").classList.toggle("hidden", totalSlides <= 1);
            $("nextSlideBtn").disabled = viewerSlideIndex >= totalSlides - 1;
          }
        } else if (updatedAnyUrl) {
          const activeSlide = viewerFiles[viewerSlideIndex];
          if (activeSlide && !activeSlide.isVideo) {
            if (isSafeHttpUrl(activeSlide.url)) {
              $("viewerDownloadLink").href = activeSlide.url;
            }
            const img = $("viewerContent").querySelector("img");
            if (img) {
              tryUpgradeViewerImage(img, activeSlide.url, viewerSlideToken);
            }
          }
        }
      }
    } catch {
      // Retain already rendered media if detail enrichment fails.
    }
  }
}

function openLightbox(
  list,
  index,
  allowOpenCreator = false,
  { fromHash = false } = {},
) {
  const safeList = Array.isArray(list) ? list : [];
  const post = safeList[index];
  if (!post) return;

  viewerReturnFocus = document.activeElement;
  viewerPostList = safeList;
  viewerPostIndex = index;
  viewerAllowOpenCreator = allowOpenCreator;

  $("viewer").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  loadPostIntoLightbox(post);

  if (!fromHash) {
    lightboxPushedHistory = true;
    syncUrlHash({ replace: false, includePost: true });
  } else {
    lightboxPushedHistory = false;
  }

  $("closeViewer").focus();
}

function stepViewerSlide(delta) {
  const next = viewerSlideIndex + delta;
  if (next >= 0 && next < viewerFiles.length) {
    viewerSlideIndex = next;
    renderActiveViewerSlide();
    return true;
  }
  return false;
}

function stepViewerPost(delta) {
  const next = viewerPostIndex + delta;
  if (next >= 0 && next < viewerPostList.length) {
    viewerPostIndex = next;
    loadPostIntoLightbox(viewerPostList[next]);
    syncUrlHash({ replace: true, includePost: true });
    return true;
  }
  return false;
}

function closeViewer({ fromHash = false, skipHistory = false } = {}) {
  const wasOpen = !$("viewer").classList.contains("hidden");
  const hadPushed = lightboxPushedHistory;
  lightboxPushedHistory = false;

  viewerRequestId += 1;
  viewerSlideToken += 1;
  stopActiveViewerVideos();
  $("viewerContent").innerHTML = "";
  $("viewerContent").classList.remove("is-image", "is-video", "is-zoomed", "is-gesturing", "is-dragging");
  resetViewerZoom({ animate: false });
  $("viewerFilmstrip").innerHTML = "";
  $("viewer").classList.add("hidden");
  document.body.style.overflow = "";
  viewerActivePost = null;

  if (wasOpen && !fromHash && !skipHistory) {
    const parentHash = buildHashForCurrentState({ includePost: false });
    if (hadPushed) {
      lastSyncedHash = parentHash;
      window.history.back();
    } else {
      syncUrlHash({ replace: true, includePost: false });
    }
  }

  if (viewerReturnFocus && typeof viewerReturnFocus.focus === "function") {
    viewerReturnFocus.focus();
  }
  viewerReturnFocus = null;
}

/* ==========================================================================
   View Switching & Hash Route Hydration
   ========================================================================== */

function setMediaTypeFilter(nextType, { skipHistory = false } = {}) {
  if (!["all", "images", "videos"].includes(nextType)) return;
  mediaTypeFilter = nextType;
  syncMediaTypeButtons();

  if (!$("detail").classList.contains("hidden")) {
    renderPosts();
  } else if (!$("recent").classList.contains("hidden")) {
    renderRecentMedia();
  }

  if (!skipHistory) {
    syncUrlHash({ replace: true, includePost: false });
  }
}

function showCreatorsView({ skipHistory = false, replaceHistory = false, forceReload = false } = {}) {
  const wasInDetail = !$("detail").classList.contains("hidden");
  activeTab = "directory";
  creatorRequestId += 1;
  postRequestId += 1;
  isLoadingPosts = false;
  isRandomizingPosts = false;
  selectedCreator = null;
  clearTimeout(searchDebounceTimer);

  if (wasInDetail && !skipHistory) {
    $("search").value = returnTab === "directory" ? savedListSearch : "";
  }

  $("directory").classList.remove("hidden");
  $("recent").classList.add("hidden");
  $("bookmarks").classList.add("hidden");
  $("detail").classList.add("hidden");
  syncNavTabs("directory");
  syncToolbarForView("directory");
  updateDocumentTitle("");

  if (!skipHistory) {
    syncUrlHash({ replace: replaceHistory, includePost: false });
  }

  if (forceReload || !creators.length || (wasInDetail && returnTab !== "directory")) {
    return loadCreators({ reset: true });
  }
  renderCreatorCards(false);
  setStatus(`Loaded ${creatorDirectoryTotal.toLocaleString()} creators.`);
  return Promise.resolve();
}

function showRecentView({ skipHistory = false, replaceHistory = false } = {}) {
  const wasInDetail = !$("detail").classList.contains("hidden");
  activeTab = "recent";
  creatorRequestId += 1;
  postRequestId += 1;
  isLoadingPosts = false;
  isRandomizingPosts = false;
  selectedCreator = null;
  clearTimeout(searchDebounceTimer);

  if (wasInDetail && !skipHistory) {
    $("search").value = returnTab === "recent" ? savedListSearch : "";
  }

  $("directory").classList.add("hidden");
  $("bookmarks").classList.add("hidden");
  $("detail").classList.add("hidden");
  $("recent").classList.remove("hidden");
  syncNavTabs("recent");
  syncToolbarForView("recent");
  updateDocumentTitle("Recent Media");

  if (!skipHistory) {
    syncUrlHash({ replace: replaceHistory, includePost: false });
  }

  return loadRecentMedia({ reset: true });
}

function showBookmarksView({ skipHistory = false, replaceHistory = false } = {}) {
  activeTab = "bookmarks";
  creatorRequestId += 1;
  postRequestId += 1;
  isLoadingPosts = false;
  isRandomizingPosts = false;
  selectedCreator = null;
  clearTimeout(searchDebounceTimer);

  $("directory").classList.add("hidden");
  $("recent").classList.add("hidden");
  $("detail").classList.add("hidden");
  $("bookmarks").classList.remove("hidden");
  syncNavTabs("bookmarks");
  syncToolbarForView("bookmarks");
  updateDocumentTitle("Bookmarks");
  renderBookmarksView();

  if (!skipHistory) {
    syncUrlHash({ replace: replaceHistory, includePost: false });
  }
}

async function openDeepLinkedPost(route, expectedRouteId) {
  if (!route.post) return;

  let service = "";
  let user = "";
  let postId = "";

  if (route.view === "detail" && !route.post.includes(":")) {
    service = route.service;
    user = route.id;
    postId = route.post;
  } else {
    const parts = route.post.split(":");
    if (parts.length >= 3) {
      service = parts[0];
      user = parts[1];
      postId = parts.slice(2).join(":");
    } else if (route.view === "detail") {
      service = route.service;
      user = route.id;
      postId = route.post;
    }
  }

  if (!postId) return;

  const list =
    route.view === "detail"
      ? posts.filter((item) => matchesMediaTypeFilter(item))
      : route.view === "recent"
        ? recentPosts.filter((item) => {
            const selectedService = $("service").value.toLowerCase();
            const matchesService =
              !selectedService || String(item.service || "").toLowerCase() === selectedService;
            return matchesService && matchesMediaTypeFilter(item);
          })
        : bookmarks.posts;

  const allowOpenCreator = route.view !== "detail";
  const matchIdx = list.findIndex((item) => {
    const idMatch = String(item.id || "") === String(postId);
    if (!idMatch) return false;
    if (!service || !user) return true;
    return (
      String(item.service || "").toLowerCase() === String(service).toLowerCase() &&
      String(item.user || "") === String(user)
    );
  });

  if (matchIdx >= 0) {
    if (expectedRouteId !== routeRequestId) return;
    openLightbox(list, matchIdx, allowOpenCreator, { fromHash: true });
    return;
  }

  if (!service || !user) return;

  try {
    const detail = await apiGet(
      `/${encodeURIComponent(service)}/user/${encodeURIComponent(user)}/post/${encodeURIComponent(postId)}`,
    );
    if (expectedRouteId !== routeRequestId) return;
    const postObj = detail?.post || detail;
    if (postObj && postObj.id) {
      openLightbox([postObj], 0, allowOpenCreator, { fromHash: true });
    }
  } catch {
    // Post no longer available or unreachable; keep underlying view open.
  }
}

async function applyRouteFromHash({ isInitial = false } = {}) {
  const currentHash = window.location.hash;
  if (!isInitial && currentHash === lastSyncedHash) return;

  const expectedRouteId = ++routeRequestId;
  const route = parseRouteHash(currentHash);
  isApplyingHash = true;

  try {
    // Close any open lightbox if the target route has no ?post=
    if (!route.post && !$("viewer").classList.contains("hidden")) {
      closeViewer({ fromHash: true });
    }

    if (route.view === "detail") {
      mediaTypeFilter = route.type;
      syncMediaTypeButtons();

      const sameCreatorOpen =
        !isInitial &&
        !$("detail").classList.contains("hidden") &&
        selectedCreator &&
        String(selectedCreator.service).toLowerCase() === String(route.service).toLowerCase() &&
        String(selectedCreator.id) === String(route.id) &&
        $("search").value.trim() === route.q;

      if (sameCreatorOpen) {
        renderPosts();
        if (route.post) {
          await openDeepLinkedPost(route, expectedRouteId);
        }
      } else {
        await openCreator(route.service, route.id, activeTab, null, {
          initialQuery: route.q,
          skipHistory: true,
        });
        if (expectedRouteId === routeRequestId && route.post) {
          await openDeepLinkedPost(route, expectedRouteId);
        }
      }
    } else if (route.view === "recent") {
      $("search").value = route.q;
      ensureServiceOption(route.service);
      $("service").value = route.service;
      mediaTypeFilter = route.type;
      syncMediaTypeButtons();
      await showRecentView({ skipHistory: true });
      if (expectedRouteId === routeRequestId && route.post) {
        await openDeepLinkedPost(route, expectedRouteId);
      }
    } else if (route.view === "bookmarks") {
      bookmarksSubTab = route.tab;
      showBookmarksView({ skipHistory: true });
      if (expectedRouteId === routeRequestId && route.post) {
        await openDeepLinkedPost(route, expectedRouteId);
      }
    } else {
      $("search").value = route.q;
      ensureServiceOption(route.service);
      $("service").value = route.service;
      $("sort").value = route.sort;
      await showCreatorsView({ skipHistory: true, forceReload: true });
    }
  } finally {
    isApplyingHash = false;
    const normalizedHash = buildHashForCurrentState({ includePost: Boolean(route.post) });
    lastSyncedHash = normalizedHash;
    if (isInitial && !window.location.hash) {
      try {
        window.history.replaceState(null, "", normalizedHash);
      } catch {}
    } else {
      lastSyncedHash = window.location.hash || normalizedHash;
    }
  }
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */

function bindEvents() {
  $("brandHome").addEventListener("click", (event) => {
    event.preventDefault();
    showCreatorsView();
  });

  $("themeToggle").addEventListener("click", () => {
    const next = getTheme() === "dark" ? "light" : "dark";
    applyTheme(next, true);
    showToast(`Switched to ${next} theme`);
  });

  $("creatorsTab").addEventListener("click", () => showCreatorsView());
  $("mediaTab").addEventListener("click", () => showRecentView());
  $("bookmarksTab").addEventListener("click", () => showBookmarksView());

  $("bookmarksSubControl")
    .querySelectorAll("[data-bookmark-tab]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        bookmarksSubTab = btn.dataset.bookmarkTab;
        renderBookmarksView();
        syncUrlHash({ replace: true, includePost: false });
      });
    });

  $("mediaTypeControl")
    .querySelectorAll("[data-media-type]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        setMediaTypeFilter(btn.dataset.mediaType);
      });
    });

  $("search").addEventListener("input", () => {
    syncSearchClearButton();
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      syncUrlHash({ replace: true, includePost: false });
      if (!$("detail").classList.contains("hidden")) {
        loadPosts(true);
        return;
      }
      if (!$("directory").classList.contains("hidden")) {
        loadCreators({ reset: true });
        return;
      }
      if (!$("recent").classList.contains("hidden")) {
        loadRecentMedia({ reset: true });
      }
    }, 220);
  });

  $("clearSearch").addEventListener("click", () => {
    $("search").value = "";
    syncSearchClearButton();
    $("search").focus();
    clearTimeout(searchDebounceTimer);
    syncUrlHash({ replace: true, includePost: false });
    if (!$("detail").classList.contains("hidden")) {
      loadPosts(true);
    } else if (!$("directory").classList.contains("hidden")) {
      loadCreators({ reset: true });
    } else if (!$("recent").classList.contains("hidden")) {
      loadRecentMedia({ reset: true });
    }
  });

  $("service").addEventListener("change", () => {
    syncUrlHash({ replace: true, includePost: false });
    if (!$("directory").classList.contains("hidden")) {
      loadCreators({ reset: true });
    } else if (!$("recent").classList.contains("hidden")) {
      renderRecentMedia();
    }
  });

  $("sort").addEventListener("change", () => {
    syncUrlHash({ replace: true, includePost: false });
    if (!$("directory").classList.contains("hidden")) {
      loadCreators({ reset: true });
    }
  });

  $("refresh").addEventListener("click", () => {
    if (!$("detail").classList.contains("hidden") && selectedCreator) {
      loadPosts(true);
    } else if (!$("recent").classList.contains("hidden")) {
      loadRecentMedia({ reset: true });
    } else {
      clientSideCreatorsFallback = null;
      loadCreators({ reset: true });
    }
  });

  $("back").addEventListener("click", () => {
    creatorRequestId += 1;
    postRequestId += 1;
    isLoadingPosts = false;
    isRandomizingPosts = false;
    selectedCreator = null;
    clearTimeout(searchDebounceTimer);
    $("detail").classList.add("hidden");
    $("search").value = savedListSearch;

    if (returnTab === "recent") {
      activeTab = "recent";
      $("recent").classList.remove("hidden");
      syncNavTabs("recent");
      syncToolbarForView("recent");
      updateDocumentTitle("Recent Media");
      syncUrlHash({ replace: false, includePost: false });
      if (recentPosts.length) {
        renderRecentMedia();
      } else {
        loadRecentMedia({ reset: true });
      }
    } else if (returnTab === "bookmarks") {
      activeTab = "bookmarks";
      $("bookmarks").classList.remove("hidden");
      syncNavTabs("bookmarks");
      syncToolbarForView("bookmarks");
      updateDocumentTitle("Bookmarks");
      syncUrlHash({ replace: false, includePost: false });
      renderBookmarksView();
    } else {
      activeTab = "directory";
      $("directory").classList.remove("hidden");
      syncNavTabs("directory");
      syncToolbarForView("directory");
      updateDocumentTitle("");
      syncUrlHash({ replace: false, includePost: false });
      if (creators.length) {
        renderCreatorCards(false);
      } else {
        loadCreators({ reset: true });
      }
    }
  });

  $("moreCreators").addEventListener("click", () => loadCreators({ reset: false }));
  $("moreRecent").addEventListener("click", () => loadRecentMedia({ reset: false }));
  $("more").addEventListener("click", () => loadPosts(false));
  $("randomizePostsBtn").addEventListener("click", randomizeCreatorPosts);
  $("resetOrderBtn").addEventListener("click", resetCreatorPostOrder);

  // API Proxy Settings (for GitHub Pages / custom Netlify proxy)
  $("openApiConfig").addEventListener("click", () => showApiConfigCard());
  $("closeApiConfig").addEventListener("click", hideApiConfigCard);

  $("apiConfigForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const raw = $("apiBaseInput").value;
    const normalized = normalizeApiBaseInput(raw);
    if (!normalized) {
      $("apiConfigError").textContent =
        "Please enter a valid https:// URL (for example https://your-site.netlify.app).";
      $("apiConfigError").classList.remove("hidden");
      return;
    }

    apiBase = normalized;
    metaFallbackAttempted = false;
    directFallbackAttempted = false;
    clientSideCreatorsFallback = null;
    try {
      localStorage.setItem(API_BASE_STORAGE_KEY, normalized);
    } catch {}
    hideApiConfigCard();
    showToast("Connected to API proxy");
    if (activeTab === "recent") {
      loadRecentMedia({ reset: true });
    } else {
      showCreatorsView();
      loadCreators({ reset: true });
    }
  });

  $("apiBaseReset").addEventListener("click", () => {
    try {
      localStorage.removeItem(API_BASE_STORAGE_KEY);
    } catch {}
    metaFallbackAttempted = false;
    directFallbackAttempted = false;
    clientSideCreatorsFallback = null;
    initApiBase();
    $("apiBaseInput").value = "";
    hideApiConfigCard();
    showToast("Reset to default API settings");
    if (activeTab === "recent") {
      loadRecentMedia({ reset: true });
    } else {
      showCreatorsView();
      loadCreators({ reset: true });
    }
  });

  // Lightbox controls & multi-touch pinch zoom
  bindViewerZoomGestures();
  $("viewerBookmarkBtn").addEventListener("click", () => {
    if (viewerActivePost) togglePostBookmark(viewerActivePost);
  });
  $("viewerShareBtn").addEventListener("click", () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}${window.location.search}${buildHashForCurrentState({ includePost: true })}`;
    copyShareableUrl(shareUrl, "Post link copied");
  });
  $("viewerZoomBtn").addEventListener("click", () => toggleViewerZoom());
  $("viewerCreatorBtn").addEventListener("click", () => {
    const post = viewerActivePost;
    const replaceLightboxEntry = lightboxPushedHistory;
    closeViewer({ skipHistory: true });
    if (post?.service && post?.user) {
      openCreator(String(post.service), String(post.user), activeTab, null, {
        replaceHistory: replaceLightboxEntry,
      });
    }
  });
  $("prevSlideBtn").addEventListener("click", () => stepViewerSlide(-1));
  $("nextSlideBtn").addEventListener("click", () => stepViewerSlide(1));
  $("prevPostBtn").addEventListener("click", () => stepViewerPost(-1));
  $("nextPostBtn").addEventListener("click", () => stepViewerPost(1));
  $("closeViewer").addEventListener("click", () => closeViewer());

  $("viewer").addEventListener("click", (event) => {
    if (event.target === $("viewer")) closeViewer();
  });

  window.addEventListener("popstate", () => {
    applyRouteFromHash({ isInitial: false });
  });
  window.addEventListener("hashchange", () => {
    applyRouteFromHash({ isInitial: false });
  });

  document.addEventListener("keydown", (event) => {
    if ($("viewer").classList.contains("hidden")) return;

    if (event.key === "Escape") {
      event.preventDefault();
      closeViewer();
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (event.shiftKey || viewerFiles.length <= 1) {
        stepViewerPost(-1);
      } else if (!stepViewerSlide(-1)) {
        stepViewerPost(-1);
      }
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (event.shiftKey || viewerFiles.length <= 1) {
        stepViewerPost(1);
      } else if (!stepViewerSlide(1)) {
        stepViewerPost(1);
      }
      return;
    }

    if (event.key.toLowerCase() === "z" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      toggleViewerZoom();
      return;
    }

    if ((event.key === "+" || event.key === "=") && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      setViewerZoomAtPoint(viewerZoomScale + 0.5, undefined, undefined, { animate: true });
      return;
    }

    if (event.key === "-" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      setViewerZoomAtPoint(viewerZoomScale - 0.5, undefined, undefined, { animate: true });
      return;
    }

    if (event.key === "0" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      resetViewerZoom({ animate: true });
      return;
    }

    if (event.key.toLowerCase() === "b" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (viewerActivePost) togglePostBookmark(viewerActivePost);
      return;
    }

    if (event.key === "Tab") {
      const focusable = [
        ...$("viewer").querySelectorAll(
          'button:not([disabled]), a[href]:not(.hidden), video[controls], [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        $("closeViewer").focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */

initApiBase();
applyTheme(getTheme(), false);
loadBookmarks();
updateBookmarkCounters();
syncNavTabs("directory");
syncToolbarForView("directory");
syncMediaTypeButtons();
bindEvents();
applyRouteFromHash({ isInitial: true });
