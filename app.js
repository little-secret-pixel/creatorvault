const API = "/api/v1";
const COOMER_ORIGIN = "https://coomer.st";
const COOMER_IMG_ORIGIN = "https://img.coomer.st";
const CREATORS_PAGE_SIZE = 60;
const POSTS_PAGE_SIZE = 50;

const $ = (id) => document.getElementById(id);

const ICONS = {
  video: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`,
  image: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
  file: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`,
  heart: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>`,
};

let activeTab = "directory";
let returnTab = "directory";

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
let selectedProfilePostCount = null;
let posts = [];
let postOffset = 0;
let isLoadingPosts = false;
let hasMorePosts = true;
let creatorRequestId = 0;
let postRequestId = 0;

// Modal viewer state
let viewerReturnFocus = null;
let viewerRequestId = 0;
let viewerPostCreator = null;
let searchDebounceTimer = null;
let savedListSearch = "";

function syncToolbarForView(view, creatorName = "") {
  const searchInput = $("search");
  if (view === "detail") {
    const label = creatorName ? `Search posts by ${creatorName}…` : "Search creator's posts…";
    searchInput.placeholder = label;
    searchInput.setAttribute("aria-label", label);
    $("service").classList.add("hidden");
    $("sort").classList.add("hidden");
  } else if (view === "recent") {
    searchInput.placeholder = "Search recent posts…";
    searchInput.setAttribute("aria-label", "Search recent posts");
    $("service").classList.remove("hidden");
    $("sort").classList.add("hidden");
  } else {
    searchInput.placeholder = "Search creators…";
    searchInput.setAttribute("aria-label", "Search creators");
    $("service").classList.remove("hidden");
    $("sort").classList.remove("hidden");
  }
}

function setStatus(message) {
  $("status").textContent = message;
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
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString(undefined, {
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

function getCreatorIconUrl(service, id) {
  if (!service || !id) return "";
  return `${COOMER_IMG_ORIGIN}/icons/${encodeURIComponent(service)}/${encodeURIComponent(id)}`;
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

function getPostFiles(post) {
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
    result.push({
      file,
      url,
      isVideo: isVideoUrl(url),
      isImage: isImageUrl(url),
      thumbUrl: !isVideoUrl(url) ? getThumbnailUrl(file) : "",
    });
  }

  return result;
}

function getPostPreviewInfo(post) {
  const files = getPostFiles(post);
  const firstImage = files.find((item) => !item.isVideo);
  const hasVideo = files.some((item) => item.isVideo);

  return {
    files,
    count: files.length,
    hasVideo,
    thumbUrl: firstImage ? firstImage.thumbUrl || firstImage.url : "",
    fallbackUrl: firstImage ? firstImage.url : "",
  };
}

async function apiGet(path) {
  const response = await fetch(API + path, {
    headers: { Accept: "application/json, text/plain" },
  });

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
    throw error;
  }

  return parsed;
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
  element.addEventListener("click", onActivate);
  element.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate();
    }
  });
}

function renderCreatorCards(append = false) {
  const grid = $("creatorGrid");
  const startIndex = append ? grid.children.length : 0;
  const slice = append ? creators.slice(startIndex) : creators;

  const html = slice
    .map((creator) => {
      const name = getCreatorName(creator);
      const service = getCreatorService(creator);
      const id = getCreatorId(creator);
      const iconUrl = getCreatorIconUrl(service, id);
      const initial = name.slice(0, 1).toUpperCase() || "?";
      const favCount = Number(creator?.favorited) || 0;

      const avatarMarkup = iconUrl
        ? `<img loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(iconUrl)}" data-fallback="${escapeHtml(initial)}" alt="">`
        : escapeHtml(initial);

      const favMarkup =
        favCount > 0
          ? `<span class="creator-stat">${ICONS.heart}<span>${favCount.toLocaleString()}</span></span>`
          : "";

      return `
        <article class="card creator" role="button" tabindex="0" data-service="${escapeHtml(service)}" data-id="${escapeHtml(id)}">
          <div class="avatar">${avatarMarkup}</div>
          <div class="creator-body">
            <h3>${escapeHtml(name)}</h3>
            <div class="creator-meta">
              <span class="pill">${escapeHtml(service)}</span>
              ${favMarkup}
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  if (append) {
    grid.insertAdjacentHTML("beforeend", html);
  } else {
    grid.innerHTML = html;
  }

  bindAvatarFallbacks(grid);

  const newCards = [...grid.querySelectorAll(".creator")].slice(startIndex);
  newCards.forEach((element) => {
    bindCardActivation(element, () => {
      openCreator(element.dataset.service, element.dataset.id, "directory");
    });
  });

  $("creatorCount").textContent =
    creatorTotal > creators.length
      ? `${creators.length.toLocaleString()} of ${creatorTotal.toLocaleString()} creators`
      : `${creators.length.toLocaleString()} shown`;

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
      $("creatorEmpty").classList.remove("hidden");
      $("moreCreators").classList.add("hidden");
    }
  }
}

function buildPostCardHtml(post, index, { showService = false } = {}) {
  const preview = getPostPreviewInfo(post);
  const cleanTitle = truncateText(
    stripHtmlToText(post.title) || stripHtmlToText(post.substring || post.content) || `Post ${index + 1}`,
    120,
  );

  let mediaMarkup;
  if (preview.thumbUrl) {
    mediaMarkup = `<img class="thumb" loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(preview.thumbUrl)}" data-fallback="${escapeHtml(preview.fallbackUrl)}" alt="">`;
  } else if (preview.hasVideo) {
    mediaMarkup = `<div class="thumb-placeholder">${ICONS.video}<span>Video attachment</span></div>`;
  } else if (preview.count > 0) {
    mediaMarkup = `<div class="thumb-placeholder">${ICONS.file}<span>Attached file</span></div>`;
  } else {
    mediaMarkup = `<div class="thumb-placeholder">${ICONS.file}<span>Text post</span></div>`;
  }

  let badgeMarkup = "";
  if (preview.count > 0) {
    const icon = preview.hasVideo ? ICONS.video : ICONS.image;
    const label = preview.count > 1 ? `${preview.count} files` : preview.hasVideo ? "Video" : "Image";
    badgeMarkup = `<span class="media-badge">${icon}<span>${escapeHtml(label)}</span></span>`;
  }

  const subLeft = showService
    ? `<span class="pill">${escapeHtml(post.service || "unknown")}</span>`
    : `<small>${escapeHtml(formatDate(post.published || post.added))}</small>`;
  const subRight = showService
    ? `<small>${escapeHtml(formatDate(post.published || post.added))}</small>`
    : "";

  return `
    <article class="card media" role="button" tabindex="0" data-index="${index}">
      <div class="thumb-wrap">
        ${mediaMarkup}
        ${badgeMarkup}
      </div>
      <div class="meta">
        <strong>${escapeHtml(cleanTitle)}</strong>
        <div class="meta-sub">
          ${subLeft}
          ${subRight}
        </div>
      </div>
    </article>
  `;
}

async function openCreator(service, id, fromTab = activeTab) {
  if (!service || !id) return;

  if ($("detail").classList.contains("hidden")) {
    savedListSearch = $("search").value;
  }
  clearTimeout(searchDebounceTimer);
  $("search").value = "";

  returnTab = fromTab === "recent" ? "recent" : "directory";
  $("backLabel").textContent =
    returnTab === "recent" ? "Back to recent media" : "Back to creators";

  const requestId = ++creatorRequestId;
  postRequestId += 1;
  isLoadingPosts = false;
  hasMorePosts = true;
  selectedCreator = { service, id };
  selectedProfilePostCount = null;
  postOffset = 0;
  posts = [];

  $("postGrid").innerHTML = "";
  $("postCount").textContent = "";
  $("postEmpty").classList.add("hidden");
  $("more").textContent = "Load more posts";
  $("more").disabled = true;

  $("directory").classList.add("hidden");
  $("recent").classList.add("hidden");
  $("detail").classList.remove("hidden");
  syncToolbarForView("detail");

  $("profile").innerHTML = '<div class="avatar">…</div><div>Loading profile…</div>';
  setStatus("Loading creator profile…");

  try {
    const profile = await apiGet(
      `/${encodeURIComponent(service)}/user/${encodeURIComponent(id)}/profile`,
    );
    if (requestId !== creatorRequestId) return;

    const displayName = profile?.name || id;
    syncToolbarForView("detail", displayName);
    const initial = String(displayName).slice(0, 1).toUpperCase() || "?";
    const iconUrl = getCreatorIconUrl(service, id);
    const postCount = Number(profile?.post_count);
    selectedProfilePostCount = Number.isFinite(postCount) && postCount >= 0 ? postCount : null;

    const countText =
      selectedProfilePostCount !== null
        ? `<span class="muted">${selectedProfilePostCount.toLocaleString()} total posts</span>`
        : "";
    const description = stripHtmlToText(profile?.description || "");

    $("profile").innerHTML = `
      <div class="avatar">
        <img loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(iconUrl)}" data-fallback="${escapeHtml(initial)}" alt="">
      </div>
      <div>
        <h2>${escapeHtml(displayName)}</h2>
        <div class="profile-meta">
          <span class="pill">${escapeHtml(service)}</span>
          ${countText}
        </div>
        ${description ? `<div class="muted">${escapeHtml(description)}</div>` : ""}
      </div>
    `;
    bindAvatarFallbacks($("profile"));

    await loadPosts(true, requestId);
  } catch (error) {
    if (requestId !== creatorRequestId) return;
    $("profile").innerHTML = `<div>Creator profile unavailable: ${escapeHtml(error.message)}</div>`;
    setStatus(`Could not load profile: ${error.message}`);
  }
}

async function loadPosts(reset = false, expectedCreatorRequest = creatorRequestId) {
  if (!selectedCreator) return;
  if (!reset && (isLoadingPosts || !hasMorePosts)) return;
  if (expectedCreatorRequest !== creatorRequestId) return;

  const requestId = ++postRequestId;
  const creator = { ...selectedCreator };
  const query = $("search").value.trim();

  if (reset) {
    postOffset = 0;
    posts = [];
    hasMorePosts = true;
  }

  isLoadingPosts = true;
  $("more").disabled = true;
  setStatus(
    query
      ? reset
        ? `Searching posts for "${query}"…`
        : `Loading more matching posts…`
      : reset
        ? "Loading posts…"
        : "Loading more posts…",
  );

  const params = new URLSearchParams({ o: String(postOffset) });
  if (query) params.set("q", query);

  try {
    const data = await apiGet(
      `/${encodeURIComponent(creator.service)}/user/${encodeURIComponent(creator.id)}/posts?${params.toString()}`,
    );
    if (requestId !== postRequestId || expectedCreatorRequest !== creatorRequestId) return;

    const batch = toArray(data);
    posts = reset ? batch : posts.concat(batch);
    // Coomer requires offset to be a multiple of 50; fewer than 50 items means we reached the end.
    postOffset += POSTS_PAGE_SIZE;
    hasMorePosts =
      batch.length === POSTS_PAGE_SIZE &&
      (query.length > 0 ||
        selectedProfilePostCount === null ||
        posts.length < selectedProfilePostCount);

    renderPosts();
    $("postCount").textContent =
      !query && selectedProfilePostCount !== null
        ? `${posts.length.toLocaleString()} of ${selectedProfilePostCount.toLocaleString()} posts`
        : `${posts.length.toLocaleString()} ${query ? "matching " : ""}posts`;
    $("postEmpty").textContent = query
      ? `No posts match "${query}".`
      : "No posts found for this creator.";
    $("postEmpty").classList.toggle("hidden", posts.length > 0);
    $("more").textContent = hasMorePosts ? "Load more posts" : "No more posts";
    setStatus(
      query
        ? `Loaded ${posts.length.toLocaleString()} posts matching "${query}".`
        : `Loaded ${posts.length.toLocaleString()} posts.`,
    );
  } catch (error) {
    if (requestId !== postRequestId || expectedCreatorRequest !== creatorRequestId) return;

    // Coomer returns 400 when offset equals/exceeds exact multiple-of-50 post counts.
    if (error.status === 400 && /bigger than total count/i.test(error.message)) {
      hasMorePosts = false;
      $("more").textContent = "No more posts";
      setStatus(`Loaded all ${posts.length.toLocaleString()} posts.`);
    } else {
      setStatus(`Could not load posts: ${error.message}`);
    }
  } finally {
    if (requestId === postRequestId && expectedCreatorRequest === creatorRequestId) {
      isLoadingPosts = false;
      $("more").disabled = !hasMorePosts;
    }
  }
}

function renderPosts() {
  $("postGrid").innerHTML = posts
    .map((post, index) => buildPostCardHtml(post, index))
    .join("");

  bindThumbFallbacks($("postGrid"));

  $("postGrid").querySelectorAll(".media").forEach((element) => {
    bindCardActivation(element, () => showPost(posts[Number(element.dataset.index)], false));
  });
}

function renderViewerMedia(files) {
  if (!files.length) {
    $("viewerContent").innerHTML = "<p class=\"muted\">No attached media found for this post.</p>";
    return;
  }

  $("viewerContent").innerHTML = files
    .map((item) => {
      if (item.isVideo) {
        return `<video controls playsinline preload="metadata" referrerpolicy="no-referrer" src="${escapeHtml(item.url)}"></video>`;
      }
      return `<img loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(item.url)}" alt="">`;
    })
    .join("");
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
    files.push({
      file,
      url,
      isVideo: isVideoUrl(url),
    });
  }

  return files;
}

async function showPost(post, allowOpenCreator = false) {
  if (!post) return;

  const requestId = ++viewerRequestId;
  viewerReturnFocus = document.activeElement;
  viewerPostCreator =
    allowOpenCreator && post.service && post.user
      ? { service: String(post.service), id: String(post.user) }
      : null;

  $("viewerCreatorBtn").classList.toggle("hidden", !viewerPostCreator);

  const initialFiles = getPostFiles(post);
  const titleText = stripHtmlToText(post.title) || "Post media";
  const initialBody = stripHtmlToText(post.content || post.substring || "");

  $("viewerTitle").textContent = truncateText(titleText, 120);
  $("viewerInfo").textContent = initialBody;
  renderViewerMedia(initialFiles);

  $("viewer").classList.remove("hidden");
  $("closeViewer").focus();

  // Enrich with full post content and exact media CDN servers when available.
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
      }

      const detailedFiles = mergeDetailedPostFiles(post, detail);
      if (detailedFiles.length && detailedFiles.length !== initialFiles.length) {
        renderViewerMedia(detailedFiles);
      }
    } catch {
      // Keep the already rendered preview media if single-post enrichment fails.
    }
  }
}

function renderRecentMedia() {
  const selectedService = $("service").value.toLowerCase();
  const visibleEntries = recentPosts
    .map((post, index) => ({ post, index }))
    .filter(
      ({ post }) =>
        !selectedService || String(post.service || "").toLowerCase() === selectedService,
    );

  $("mediaGrid").innerHTML = visibleEntries
    .map(({ post, index }) => buildPostCardHtml(post, index, { showService: true }))
    .join("");

  bindThumbFallbacks($("mediaGrid"));

  $("mediaCount").textContent = `${visibleEntries.length.toLocaleString()} posts`;
  $("mediaEmpty").classList.toggle("hidden", visibleEntries.length > 0);
  $("moreRecent").classList.toggle("hidden", !hasMoreRecent);
  $("moreRecent").disabled = isLoadingRecent || !hasMoreRecent;

  $("mediaGrid").querySelectorAll(".media").forEach((element) => {
    bindCardActivation(element, () => showPost(recentPosts[Number(element.dataset.index)], true));
  });
}

async function loadRecentMedia({ reset = true } = {}) {
  if (!reset && (isLoadingRecent || !hasMoreRecent)) return;

  const requestId = ++recentRequestId;
  if (reset) {
    recentOffset = 0;
    recentPosts = [];
    hasMoreRecent = true;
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
      setStatus(`Could not load recent posts: ${error.message}`);
    }
  }
}

function showCreatorsView() {
  const wasInDetail = !$("detail").classList.contains("hidden");
  activeTab = "directory";
  creatorRequestId += 1;
  postRequestId += 1;
  isLoadingPosts = false;
  selectedCreator = null;
  clearTimeout(searchDebounceTimer);

  if (wasInDetail) {
    $("search").value = returnTab === "directory" ? savedListSearch : "";
  }

  $("directory").classList.remove("hidden");
  $("recent").classList.add("hidden");
  $("detail").classList.add("hidden");
  syncToolbarForView("directory");
  $("creatorsTab").classList.add("primary");
  $("mediaTab").classList.remove("primary");

  if (!creators.length || (wasInDetail && returnTab !== "directory")) {
    loadCreators({ reset: true });
  } else {
    renderCreatorCards(false);
  }
}

function showRecentView() {
  const wasInDetail = !$("detail").classList.contains("hidden");
  activeTab = "recent";
  creatorRequestId += 1;
  postRequestId += 1;
  isLoadingPosts = false;
  selectedCreator = null;
  clearTimeout(searchDebounceTimer);

  if (wasInDetail) {
    $("search").value = returnTab === "recent" ? savedListSearch : "";
  }

  $("directory").classList.add("hidden");
  $("detail").classList.add("hidden");
  $("recent").classList.remove("hidden");
  syncToolbarForView("recent");
  $("creatorsTab").classList.remove("primary");
  $("mediaTab").classList.add("primary");

  loadRecentMedia({ reset: true });
}

function closeViewer() {
  viewerRequestId += 1;
  viewerPostCreator = null;

  // Pause and release any active videos so audio never continues in the background.
  $("viewerContent").querySelectorAll("video").forEach((video) => {
    video.pause();
    video.removeAttribute("src");
    video.load();
  });
  $("viewerContent").innerHTML = "";

  $("viewer").classList.add("hidden");
  if (viewerReturnFocus && typeof viewerReturnFocus.focus === "function") {
    viewerReturnFocus.focus();
  }
  viewerReturnFocus = null;
}

function bindEvents() {
  $("search").addEventListener("input", () => {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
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

  $("service").addEventListener("change", () => {
    if (!$("directory").classList.contains("hidden")) {
      loadCreators({ reset: true });
    } else if (!$("recent").classList.contains("hidden")) {
      renderRecentMedia();
    }
  });

  $("sort").addEventListener("change", () => {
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

  $("creatorsTab").addEventListener("click", showCreatorsView);
  $("mediaTab").addEventListener("click", showRecentView);

  $("back").addEventListener("click", () => {
    creatorRequestId += 1;
    postRequestId += 1;
    isLoadingPosts = false;
    selectedCreator = null;
    clearTimeout(searchDebounceTimer);
    $("detail").classList.add("hidden");
    $("search").value = savedListSearch;

    if (returnTab === "recent") {
      activeTab = "recent";
      $("recent").classList.remove("hidden");
      syncToolbarForView("recent");
      $("creatorsTab").classList.remove("primary");
      $("mediaTab").classList.add("primary");
    } else {
      activeTab = "directory";
      $("directory").classList.remove("hidden");
      syncToolbarForView("directory");
      $("creatorsTab").classList.add("primary");
      $("mediaTab").classList.remove("primary");
    }
  });

  $("moreCreators").addEventListener("click", () => loadCreators({ reset: false }));
  $("moreRecent").addEventListener("click", () => loadRecentMedia({ reset: false }));
  $("more").addEventListener("click", () => loadPosts(false));

  $("viewerCreatorBtn").addEventListener("click", () => {
    const target = viewerPostCreator;
    closeViewer();
    if (target) {
      openCreator(target.service, target.id, activeTab);
    }
  });

  $("closeViewer").addEventListener("click", closeViewer);

  $("viewer").addEventListener("click", (event) => {
    if (event.target === $("viewer")) closeViewer();
  });

  document.addEventListener("keydown", (event) => {
    if ($("viewer").classList.contains("hidden")) return;

    if (event.key === "Escape") {
      event.preventDefault();
      closeViewer();
      return;
    }

    if (event.key === "Tab") {
      const focusable = [
        ...$("viewer").querySelectorAll(
          'button:not([disabled]), a[href], video[controls], [tabindex]:not([tabindex="-1"])',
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

syncToolbarForView("directory");
bindEvents();
loadCreators({ reset: true });
