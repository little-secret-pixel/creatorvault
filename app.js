const API = "/api/v1";
const COOMER_ORIGIN = "https://coomer.st";

const $ = (id) => document.getElementById(id);

let creators = [];
let posts = [];
let selectedCreator = null;
let postOffset = 0;
let isLoadingPosts = false;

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
  return value.startsWith("http://") || value.startsWith("https://");
}

function getFileUrl(file) {
  if (!file) return "";

  if (typeof file === "string") {
    const path = file.trim();
    if (!path) return "";
    if (isHttpUrl(path)) return path;

    const normalizedPath = path.startsWith("/data/") || path.startsWith("/thumbnail/")
      ? path
      : path.startsWith("/")
        ? `/data${path}`
        : `/data/${path}`;

    return COOMER_ORIGIN + normalizedPath;
  }

  const path = file.path || file.url || file.name || "";
  if (!path) return "";
  if (isHttpUrl(path)) return path;
  if (path.startsWith("/data/") || path.startsWith("/thumbnail/")) {
    return COOMER_ORIGIN + path;
  }

  return COOMER_ORIGIN + (path.startsWith("/") ? `/data${path}` : `/data/${path}`);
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

function normalizeCreators(data) {
  if (Array.isArray(data)) return data;

  if (typeof data === "string") {
    return data.split("\n").filter(Boolean).map((line) => {
      const [service, id, ...nameParts] = line.split(",");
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
  selectedCreator = { service, id };
  postOffset = 0;
  posts = [];

  $("directory").classList.add("hidden");
  $("recent").classList.add("hidden");
  $("detail").classList.remove("hidden");
  $("profile").innerHTML = '<div class="avatar">…</div><div>Loading profile…</div>';
  setStatus("Loading creator profile…");

  try {
    const profile = await apiGet(
      `/${encodeURIComponent(service)}/user/${encodeURIComponent(id)}/profile`,
    );

    $("profile").innerHTML = `
      <div class="avatar">${escapeHtml((profile.name || id).slice(0, 1).toUpperCase())}</div>
      <div>
        <h2>${escapeHtml(profile.name || id)}</h2>
        <span class="pill">${escapeHtml(service)}</span>
        <div class="muted">${escapeHtml(profile.description || "")}</div>
      </div>
    `;

    await loadPosts(true);
  } catch (error) {
    $("profile").innerHTML = `<div>Creator profile unavailable: ${escapeHtml(error.message)}</div>`;
    setStatus("Could not load profile.");
  }
}

async function loadPosts(reset = false) {
  if (!selectedCreator || isLoadingPosts) return;

  isLoadingPosts = true;
  $("more").disabled = true;

  try {
    const { service, id } = selectedCreator;
    const data = await apiGet(
      `/${encodeURIComponent(service)}/user/${encodeURIComponent(id)}/posts?o=${postOffset}`,
    );
    const batch = toArray(data);

    posts = reset ? batch : posts.concat(batch);
    postOffset += batch.length;

    renderPosts();
    $("postCount").textContent = `${posts.length} posts`;
    $("more").textContent = batch.length ? "Load more posts" : "No more posts";
    setStatus(`Loaded ${posts.length} posts.`);
  } catch (error) {
    setStatus(`Could not load posts: ${error.message}`);
  } finally {
    isLoadingPosts = false;
    $("more").disabled = false;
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
    $("detail").classList.add("hidden");
    $("directory").classList.remove("hidden");
    selectedCreator = null;
  });

  $("more").addEventListener("click", () => loadPosts());
  $("closeViewer").addEventListener("click", closeViewer);

  $("viewer").addEventListener("click", (event) => {
    if (event.target === $("viewer")) closeViewer();
  });
}

bindEvents();
loadCreators();
