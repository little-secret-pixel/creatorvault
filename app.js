const API = "/api/v1";
const COOMER_ORIGIN = "https://coomer.st";

const $ = (id) => document.getElementById(id);

let creators = [];
let posts = [];
let selectedCreator = null;
let postOffset = 0;
let isLoadingPosts = false;
let hasMorePosts = true;
let creatorRequestId = 0;
let postRequestId = 0;
let viewerReturnFocus = null;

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

function toArray(value) {
  if (Array.isArray(value)) return value;
  return value?.results || value?.data || [];
}

function getCreatorName(creator) {
  return creator.name || creator.username || creator.id || "Unknown creator";
}

function getCreatorService(creator) {
  return creator.service || creator.site || "unknown";
}

function getCreatorId(creator) {
  return creator.id || creator.user || creator.username;
}

function isHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function getFileUrl(file) {
  const rawPath = typeof file === "string"
    ? file
    : file && typeof file === "object"
      ? [file.path, file.url, file.name].find((value) => typeof value === "string" && value.trim())
      : "";

  if (typeof rawPath !== "string") return "";
  const path = rawPath.trim().replace(/\\/g, "/");
  if (!path) return "";
  if (isHttpUrl(path)) return path;

  let normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (/^\/(?:data\/)+/i.test(normalizedPath)) {
    normalizedPath = normalizedPath.replace(/^\/(?:data\/)+/i, "/data/");
  } else if (!/^\/(?:thumbnail|data)\//i.test(normalizedPath)) {
    normalizedPath = `/data/${normalizedPath.replace(/^\/+/, "")}`;
  }

  return COOMER_ORIGIN + normalizedPath;
}

function getPostFiles(post) {
  return [...(post.attachments || []), ...(post.file ? [post.file] : [])].filter(Boolean);
}

function getPostThumbnail(post) {
  const firstFile = getPostFiles(post)[0];
  return firstFile?.thumb ? getFileUrl(firstFile.thumb) : getFileUrl(firstFile);
}

function isVideoUrl(url) {
  return /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);
}

async function apiGet(path) {
  const response = await fetch(API + path, {
    headers: { Accept: "application/json, text/plain" },
  });

  if (!response.ok) {
    throw new Error(`API returned ${response.status}`);
  }

  const responseText = await response.text();

  try {
    return JSON.parse(responseText);
  } catch {
    return responseText;
  }
}

function parseCsvLine(line) {
  const fields = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];

    if (character === '"' && inQuotes && line[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (character === '"') {
      inQuotes = !inQuotes;
    } else if (character === "," && !inQuotes) {
      fields.push(field.trim());
      field = "";
    } else {
      field += character;
    }
  }

  fields.push(field.trim());
  return fields;
}

function normalizeCreators(data) {
  if (Array.isArray(data)) return data;

  if (typeof data === "string") {
    return data.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const [service, id, ...nameParts] = parseCsvLine(line);
      return { service, id, name: nameParts.join(",") };
    });
  }

  return toArray(data);
}

async function loadCreators() {
  setStatus("Loading creator directory…");

  try {
    let data;

    try {
      data = await apiGet("/creators.txt");
    } catch {
      data = await apiGet("/creators");
    }

    creators = normalizeCreators(data);

    const services = [...new Set(creators.map(getCreatorService))].sort();
    $("service").innerHTML = [
      '<option value="">All platforms</option>',
      ...services.map((service) => `<option>${escapeHtml(service)}</option>`),
    ].join("");

    renderCreators();
    setStatus(`Loaded ${creators.length.toLocaleString()} creators.`);
  } catch (error) {
    setStatus(`Could not load creators: ${error.message}. The API may be unavailable or block requests.`);
    $("creatorGrid").innerHTML = "";
  }
}

function renderCreators() {
  const query = $("search").value.toLowerCase();
  const selectedService = $("service").value;

  const filteredCreators = creators
    .filter((creator) => {
      const matchesService = !selectedService || getCreatorService(creator) === selectedService;
      const searchableText = [
        getCreatorName(creator),
        getCreatorId(creator),
        getCreatorService(creator),
      ].join(" ").toLowerCase();

      return matchesService && searchableText.includes(query);
    })
    .slice(0, 500);

  $("creatorCount").textContent = `${filteredCreators.length.toLocaleString()} shown`;
  $("creatorGrid").innerHTML = filteredCreators.map((creator) => {
    const name = getCreatorName(creator);
    const service = getCreatorService(creator);
    const id = getCreatorId(creator);

    return `
      <article class="card creator" data-service="${escapeHtml(service)}" data-id="${escapeHtml(id)}">
        <div class="avatar">${escapeHtml(name.slice(0, 1).toUpperCase())}</div>
        <h3>${escapeHtml(name)}</h3>
        <span class="pill">${escapeHtml(service)}</span>
      </article>
    `;
  }).join("");

  $("creatorEmpty").classList.toggle("hidden", filteredCreators.length > 0);

  $("creatorGrid").querySelectorAll(".creator").forEach((element) => {
    element.addEventListener("click", () => {
      openCreator(element.dataset.service, element.dataset.id);
    });
  });
}

async function openCreator(service, id) {
  const requestId = ++creatorRequestId;
  postRequestId += 1;
  isLoadingPosts = false;
  hasMorePosts = true;
  selectedCreator = { service, id };
  postOffset = 0;
  posts = [];
  $("postGrid").innerHTML = "";
  $("postCount").textContent = "";
  $("more").textContent = "Load more posts";
  $("more").disabled = true;

  $("directory").classList.add("hidden");
  $("recent").classList.add("hidden");
  $("detail").classList.remove("hidden");
  $("profile").innerHTML = '<div class="avatar">…</div><div>Loading profile…</div>';
  setStatus("Loading creator profile…");

  try {
    const profile = await apiGet(
      `/${encodeURIComponent(service)}/user/${encodeURIComponent(id)}/profile`,
    );
    if (requestId !== creatorRequestId) return;

    $("profile").innerHTML = `
      <div class="avatar">${escapeHtml((profile.name || id).slice(0, 1).toUpperCase())}</div>
      <div>
        <h2>${escapeHtml(profile.name || id)}</h2>
        <span class="pill">${escapeHtml(service)}</span>
        <div class="muted">${escapeHtml(profile.description || "")}</div>
      </div>
    `;

    await loadPosts(true, requestId);
  } catch (error) {
    if (requestId !== creatorRequestId) return;
    $("profile").innerHTML = `<div>Creator profile unavailable: ${escapeHtml(error.message)}</div>`;
    setStatus("Could not load profile.");
  }
}

async function loadPosts(reset = false, expectedCreatorRequest = creatorRequestId) {
  if (!selectedCreator || isLoadingPosts || !hasMorePosts) return;
  if (expectedCreatorRequest !== creatorRequestId) return;

  const requestId = ++postRequestId;
  const creator = { ...selectedCreator };
  if (reset) {
    postOffset = 0;
    posts = [];
    hasMorePosts = true;
  }

  isLoadingPosts = true;
  $("more").disabled = true;

  try {
    const data = await apiGet(
      `/${encodeURIComponent(creator.service)}/user/${encodeURIComponent(creator.id)}/posts?o=${postOffset}`,
    );
    if (requestId !== postRequestId || expectedCreatorRequest !== creatorRequestId) return;

    const batch = toArray(data);
    posts = reset ? batch : posts.concat(batch);
    postOffset += batch.length;
    hasMorePosts = batch.length > 0;

    renderPosts();
    $("postCount").textContent = `${posts.length} posts`;
    $("more").textContent = hasMorePosts ? "Load more posts" : "No more posts";
    setStatus(`Loaded ${posts.length} posts.`);
  } catch (error) {
    if (requestId !== postRequestId || expectedCreatorRequest !== creatorRequestId) return;
    setStatus(`Could not load posts: ${error.message}`);
  } finally {
    if (requestId === postRequestId && expectedCreatorRequest === creatorRequestId) {
      isLoadingPosts = false;
      $("more").disabled = !hasMorePosts;
    }
  }
}

function renderPosts() {
  $("postGrid").innerHTML = posts.map((post, index) => {
    const thumbnailUrl = getPostThumbnail(post);
    const thumbnail = thumbnailUrl
      ? `<img class="thumb" loading="lazy" src="${escapeHtml(thumbnailUrl)}" alt="" onerror="this.style.display='none'">`
      : '<div class="thumb"></div>';

    return `
      <article class="card media" data-index="${index}">
        ${thumbnail}
        <div class="meta">
          <strong>${escapeHtml(post.title || post.content || `Post ${index + 1}`).slice(0, 100)}</strong>
          <small>${escapeHtml(post.published || post.added || "")}</small>
        </div>
      </article>
    `;
  }).join("");

  $("postGrid").querySelectorAll(".media").forEach((element) => {
    element.addEventListener("click", () => showPost(posts[Number(element.dataset.index)]));
  });
}

function showPost(post) {
  if (!post) return;
  viewerReturnFocus = document.activeElement;
  const files = getPostFiles(post);

  $("viewerTitle").textContent = post.title || "Post media";
  $("viewerInfo").textContent = (post.content || "").slice(0, 500);

  $("viewerContent").innerHTML = files.length
    ? files.map((file) => {
      const url = getFileUrl(file);

      return isVideoUrl(url)
        ? `<video controls playsinline src="${escapeHtml(url)}"></video>`
        : `<img loading="lazy" src="${escapeHtml(url)}" alt="">`;
    }).join("")
    : "<p>No attached media found for this post.</p>";

  $("viewer").classList.remove("hidden");
  $("closeViewer").focus();
}

async function loadRecentMedia() {
  $("directory").classList.add("hidden");
  $("detail").classList.add("hidden");
  $("recent").classList.remove("hidden");
  setStatus("Loading recent posts…");

  try {
    const data = await apiGet("/posts");
    const recentPosts = toArray(data);

    $("mediaGrid").innerHTML = recentPosts.map((post, index) => {
      const thumbnailUrl = getPostThumbnail(post);
      const thumbnail = thumbnailUrl
        ? `<img class="thumb" loading="lazy" src="${escapeHtml(thumbnailUrl)}" alt="">`
        : '<div class="thumb"></div>';

      return `
        <article class="card media" data-index="${index}">
          ${thumbnail}
          <div class="meta">
            <strong>${escapeHtml(post.title || post.user || "Post")}</strong>
            <small>${escapeHtml(post.service || "")}</small>
          </div>
        </article>
      `;
    }).join("");

    $("mediaCount").textContent = `${recentPosts.length} posts`;
    $("mediaEmpty").classList.toggle("hidden", recentPosts.length > 0);

    $("mediaGrid").querySelectorAll(".media").forEach((element) => {
      element.addEventListener("click", () => showPost(recentPosts[Number(element.dataset.index)]));
    });

    setStatus("Loaded recent posts.");
  } catch (error) {
    setStatus(`Could not load recent posts: ${error.message}`);
  }
}

function showCreatorsView() {
  $("directory").classList.remove("hidden");
  $("recent").classList.add("hidden");
  $("detail").classList.add("hidden");
  $("creatorsTab").classList.add("primary");
  $("mediaTab").classList.remove("primary");
  renderCreators();
}

function showRecentView() {
  $("creatorsTab").classList.remove("primary");
  $("mediaTab").classList.add("primary");
  loadRecentMedia();
}

function closeViewer() {
  $("viewer").classList.add("hidden");
  if (viewerReturnFocus && typeof viewerReturnFocus.focus === "function") {
    viewerReturnFocus.focus();
  }
  viewerReturnFocus = null;
}

function bindEvents() {
  $("search").addEventListener("input", () => {
    if (!$("directory").classList.contains("hidden")) {
      renderCreators();
      return;
    }

    if (!$("recent").classList.contains("hidden")) {
      const query = $("search").value.toLowerCase();

      $("mediaGrid").querySelectorAll(".media").forEach((element) => {
        element.classList.toggle("hidden", !element.textContent.toLowerCase().includes(query));
      });
    }
  });

  $("service").addEventListener("change", renderCreators);
  $("refresh").addEventListener("click", loadCreators);
  $("creatorsTab").addEventListener("click", showCreatorsView);
  $("mediaTab").addEventListener("click", showRecentView);

  $("back").addEventListener("click", () => {
    creatorRequestId += 1;
    postRequestId += 1;
    isLoadingPosts = false;
    selectedCreator = null;
    $("detail").classList.add("hidden");
    $("directory").classList.remove("hidden");
  });

  $("more").addEventListener("click", () => loadPosts());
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
      const focusable = [...$("viewer").querySelectorAll(
        'button:not([disabled]), a[href], video[controls], [tabindex]:not([tabindex="-1"])',
      )].filter((element) => element.getClientRects().length > 0);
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

bindEvents();
loadCreators();
