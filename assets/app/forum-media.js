"use strict";
globalThis.EnduroModules.forumMedia = function createForumMedia({
    DATA, FORUM_TAGS, FORUM_TAGS_STORAGE_KEY, state, saveUserData, esc, renderMotifSvg
  }) {
  const MAX_MEDIA = 4;
  const TAG_RE = /#[A-Za-zА-Яа-яЁё0-9_]{1,32}/g;
  const TAG_KEY = FORUM_TAGS_STORAGE_KEY || "enduro_pulse_forum_tags_v1";

  function svgIcon(name, fallbackPath, size = 15) {
    if (typeof window === "object" && window.EP_ICONS?.render) {
      return window.EP_ICONS.render(name, { size });
    }
    return `<svg class="ep-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${fallbackPath}</svg>`;
  }

  function extractForumTags(text) {
    const raw = String(text || "");
    const seen = new Set();
    const out = [];
    for (const m of raw.matchAll(TAG_RE)) {
      const tag = m[0].toLowerCase();
      if (!seen.has(tag)) { seen.add(tag); out.push(tag); }
    }
    return out;
  }

  function collectAllForumTags() {
    const base = Array.isArray(FORUM_TAGS) ? FORUM_TAGS : [];
    const seen = new Set();
    const out = [];
    const add = (raw) => {
      const tag = String(raw || "").trim();
      if (!/^#[A-Za-zА-Яа-яЁё0-9_]{1,32}$/.test(tag)) return;
      const key = tag.toLowerCase();
      if (!seen.has(key)) { seen.add(key); out.push(key); }
    };
    base.forEach(add);
    (Array.isArray(state.customForumTags) ? state.customForumTags : []).forEach(add);
    (Array.isArray(DATA.forumPosts) ? DATA.forumPosts : []).forEach((fp) => {
      if (Array.isArray(fp?.tags)) fp.tags.forEach(add);
      if (fp?.tag) add(fp.tag);
      extractForumTags(fp?.text).forEach(add);
    });
    return out;
  }

  function rememberForumTags(tags) {
    const baseSet = new Set((Array.isArray(FORUM_TAGS) ? FORUM_TAGS : []).map((t) => t.toLowerCase()));
    const current = Array.isArray(state.customForumTags) ? state.customForumTags.slice() : [];
    const seen = new Set(current.map((t) => t.toLowerCase()));
    let changed = false;
    for (const raw of Array.isArray(tags) ? tags : []) {
      const tag = String(raw || "").trim().toLowerCase();
      if (!/^#[a-zа-яё0-9_]{1,32}$/i.test(tag) || baseSet.has(tag) || seen.has(tag)) continue;
      seen.add(tag);
      current.push(tag);
      changed = true;
    }
    if (!changed) return;
    state.customForumTags = current.slice(-60);
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(TAG_KEY, JSON.stringify(state.customForumTags));
    } catch {}
    saveUserData?.();
  }

  function isSafeMediaUrl(url) {
    const s = String(url || "").trim();
    if (!s) return false;
    if (/^(?:https?:\/\/|\.\.?\/|\/|blob:)/i.test(s)) return true;
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return true;
    if (/^data:video\/(?:mp4|webm|ogg|quicktime);base64,[A-Za-z0-9+/=]+$/i.test(s)) return true;
    return false;
  }

  function isDirectVideoUrl(url) {
    const s = String(url || "").trim();
    return /^data:video\//i.test(s) || /^blob:/i.test(s) || /\.(?:mp4|webm|ogg|mov|m4v)(?:[?#]|$)/i.test(s);
  }

  function detectUrlMediaType(url) {
    const s = String(url || "").trim();
    if (isDirectVideoUrl(s) || /(?:youtube\.com|youtu\.be|rutube\.ru|vkvideo\.ru|vk\.com\/video|vimeo\.com)/i.test(s)) {
      return "video";
    }
    return "image";
  }

  function buildForumUrlAttachment(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      const type = detectUrlMediaType(parsed.href);
      const name = parsed.pathname.split("/").filter(Boolean).pop() || parsed.hostname;
      return {
        id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type,
        url: parsed.href,
        poster: "",
        name: decodeURIComponent(name).slice(0, 80),
        source: "url",
        status: "pending"
      };
    } catch {
      return null;
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read_error"));
      reader.readAsDataURL(file);
    });
  }

  function compressImageDataUrl(dataUrl) {
    if (typeof Image === "undefined" || typeof document === "undefined") return Promise.resolve(dataUrl);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 1280;
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(dataUrl);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        } catch { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function captureVideoPoster(srcUrl) {
    if (typeof document === "undefined") return Promise.resolve("");
    return new Promise((resolve) => {
      try {
        const video = document.createElement("video");
        let done = false;
        const finish = (val) => { if (!done) { done = true; resolve(val); } };
        const timer = setTimeout(() => finish(""), 2200);
        video.muted = true;
        video.playsInline = true;
        video.preload = "metadata";
        video.onloadeddata = () => {
          try {
            clearTimeout(timer);
            const canvas = document.createElement("canvas");
            const w = Math.min(640, video.videoWidth || 480);
            const h = Math.max(1, Math.round(w * ((video.videoHeight || 270) / (video.videoWidth || 480))));
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (ctx) { ctx.drawImage(video, 0, 0, w, h); finish(canvas.toDataURL("image/jpeg", 0.75)); return; }
          } catch {}
          finish("");
        };
        video.onerror = () => { clearTimeout(timer); finish(""); };
        video.src = srcUrl;
      } catch { resolve(""); }
    });
  }

  async function readForumMediaFiles(fileList, currentCount = 0) {
    const files = Array.from(fileList || []).slice(0, Math.max(0, MAX_MEDIA - currentCount));
    const out = [];
    for (const file of files) {
      const mime = String(file?.type || "").toLowerCase();
      const isImg = mime.startsWith("image/") && mime !== "image/svg+xml";
      const isVid = mime.startsWith("video/");
      if (!isImg && !isVid) continue;
      const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const name = String(file.name || (isVid ? "video" : "photo")).slice(0, 80);
      if (isImg) {
        const raw = await readFileAsDataUrl(file).catch(() => "");
        if (!raw) continue;
        const url = await compressImageDataUrl(raw);
        if (!isSafeMediaUrl(url)) continue;
        out.push({ id, type: "image", url, poster: "", name, source: "file", status: "pending" });
      } else {
        const url = file.size <= 1500000
          ? await readFileAsDataUrl(file).catch(() => "")
          : (typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(file) : "");
        if (!url || !isSafeMediaUrl(url)) continue;
        const poster = await captureVideoPoster(url);
        out.push({ id, type: "video", url, poster, name, source: "file", status: "pending" });
      }
    }
    return out;
  }

  function renderForumDraftMedia(draftAtts) {
    if (!Array.isArray(draftAtts) || !draftAtts.length) return "";
    return `<div class="forum-draft-media" aria-label="Прикреплённые файлы">${draftAtts.map((att, idx) => `
      <div class="forum-draft-chip">
        ${att.type === "video"
          ? (att.poster && isSafeMediaUrl(att.poster)
            ? `<img src="${esc(att.poster)}" alt="${esc(att.name || "Видео")}">`
            : `<span class="forum-draft-video-badge">${svgIcon("video", '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3Z"/>', 18)}</span>`)
          : `<img src="${esc(att.url)}" alt="${esc(att.name || "Фото")}">`}
        <span class="forum-draft-name" title="${esc(att.name || "")}">${esc(att.name || (att.type === "video" ? "Видео" : "Фото"))}</span>
        <button type="button" class="forum-draft-remove" data-forum-remove-att="${idx}" aria-label="Удалить вложение">${svgIcon("close", '<path d="M6 6l12 12M18 6 6 18"/>', 13)}</button>
      </div>`).join("")}</div>`;
  }

  function renderForumPostMedia(fp) {
    const atts = Array.isArray(fp.attachments) ? fp.attachments.filter((a) => a && isSafeMediaUrl(a.url)) : [];
    if (!atts.length) return fp.motif ? `<div class="forum-media">${renderMotifSvg(fp.motif, fp.accent)}</div>` : "";
    const hiddenHtml = `<div class="forum-media-hidden">${svgIcon("eye-off", '<path d="M3 3l18 18"/><path d="M10.6 5.6A10.6 10.6 0 0 1 12 5.5c6.2 0 10 6.5 10 6.5"/>', 14)}<span>Медиавложение скрыто модератором</span></div>`;
    if (fp.mediaHidden) return hiddenHtml;
    const visible = atts.filter((a) => a.status !== "hidden");
    if (!visible.length) return hiddenHtml;
    return `<div class="forum-attachments ${visible.length > 1 ? "is-multi" : ""}">${visible.map((att) => {
      if (att.type === "video") {
        if (isDirectVideoUrl(att.url)) {
          return `<div class="forum-att-card"><video class="forum-att-video" src="${esc(att.url)}" ${att.poster && isSafeMediaUrl(att.poster) ? `poster="${esc(att.poster)}"` : ""} controls playsinline preload="metadata"></video></div>`;
        }
        return `<a class="forum-att-link-card" href="${esc(att.url)}" target="_blank" rel="noopener noreferrer">${svgIcon("video", '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3Z"/>', 18)}<span><strong>Видео по ссылке</strong><small>${esc(att.name || att.url)}</small></span>${svgIcon("external", '<path d="M14 5h5v5"/><path d="M10 14 19 5"/>', 14)}</a>`;
      }
      return `<div class="forum-att-card"><button type="button" class="forum-att-img-btn" data-lightbox-src="${esc(att.url)}" data-lightbox-caption="${esc(att.name || fp.author || "Фото")}"><img src="${esc(att.url)}" alt="${esc(att.name || "Фото")}" loading="lazy"></button></div>`;
    }).join("")}</div>`;
  }

  function submitForumMediaModeration({ store, createdPostId, user, text, attachments }) {
    if (!attachments?.length || !store?.addReport || !createdPostId) return;
    const photos = attachments.filter((a) => a.type === "image").length;
    const videos = attachments.filter((a) => a.type === "video").length;
    const parts = [...(photos ? [`фото: ${photos}`] : []), ...(videos ? [`видео: ${videos}`] : [])];
    const details = `Новое медиавложение в посте форума (${parts.join(", ")})`;
    store.addReport({
      target: `forum-media:${createdPostId}`,
      reasonCode: "media",
      reason: "Проверка медиавложений",
      details,
      text: details,
      author: user.nick,
      context: {
        kind: "forum_media",
        id: createdPostId,
        target: createdPostId,
        author: user.nick,
        text: text || details,
        attachments: attachments.map((a) => ({ ...a }))
      }
    }, DATA);
    if (typeof window === "object") window.EnduroAppBridge?.updateAdminBadge?.();
  }

  function bindForumComposerControls({ viewRoot, showToast, renderActiveView }) {
    viewRoot.addEventListener("input", (e) => {
      if (e.target.id !== "forumPostText") return;
      state.forumPostDraftText = e.target.value;
      const box = document.getElementById("forumDetectedTags");
      if (!box) return;
      const tags = extractForumTags(e.target.value);
      box.classList.toggle("hidden", !tags.length);
      box.innerHTML = tags.map((t) => `<span class="pill pill-accent">${esc(t)}</span>`).join("");
    });
    viewRoot.addEventListener("click", (e) => {
      if (e.target.closest("[data-forum-pick-media]")) {
        document.getElementById("forumMediaFiles")?.click();
        return;
      }
      const urlToggle = e.target.closest("[data-forum-toggle-url]");
      if (urlToggle) {
        const textEl = document.getElementById("forumPostText");
        if (textEl) state.forumPostDraftText = textEl.value;
        state.forumUrlInputOpen = urlToggle.dataset.forumToggleUrl === "toggle" ? !state.forumUrlInputOpen : false;
        renderActiveView();
        if (state.forumUrlInputOpen) document.getElementById("forumMediaUrlInput")?.focus();
        return;
      }
      if (e.target.closest("[data-forum-add-url]")) {
        const inp = document.getElementById("forumMediaUrlInput");
        const textEl = document.getElementById("forumPostText");
        if (textEl) state.forumPostDraftText = textEl.value;
        const att = buildForumUrlAttachment(inp?.value || "");
        if (!att) return showToast("Вставь корректную ссылку https:// на фото или видео");
        state.forumDraftAttachments = [...(state.forumDraftAttachments || []), att].slice(0, MAX_MEDIA);
        state.forumUrlInputOpen = false;
        renderActiveView();
        return;
      }
      const removeAtt = e.target.closest("[data-forum-remove-att]");
      if (removeAtt) {
        const textEl = document.getElementById("forumPostText");
        if (textEl) state.forumPostDraftText = textEl.value;
        const idx = Number(removeAtt.dataset.forumRemoveAtt);
        if (Array.isArray(state.forumDraftAttachments) && idx >= 0) {
          state.forumDraftAttachments.splice(idx, 1);
          renderActiveView();
        }
      }
    });
    viewRoot.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.id === "forumMediaUrlInput") {
        e.preventDefault();
        viewRoot.querySelector("[data-forum-add-url]")?.click();
      }
    });
    viewRoot.addEventListener("change", async (e) => {
      if (e.target.id !== "forumMediaFiles") return;
      const textEl = document.getElementById("forumPostText");
      if (textEl) state.forumPostDraftText = textEl.value;
      const current = Array.isArray(state.forumDraftAttachments) ? state.forumDraftAttachments : [];
      const added = await readForumMediaFiles(e.target.files, current.length);
      e.target.value = "";
      if (!added.length) return showToast("Выбери фото (JPG/PNG/WebP/GIF) или видео (MP4/WebM)");
      state.forumDraftAttachments = [...current, ...added].slice(0, MAX_MEDIA);
      renderActiveView();
    });
  }

  return {
    FORUM_MAX_MEDIA: MAX_MEDIA,
    forumSvgIcon: svgIcon,
    extractForumTags,
    collectAllForumTags,
    rememberForumTags,
    isSafeMediaUrl,
    buildForumUrlAttachment,
    readForumMediaFiles,
    renderForumDraftMedia,
    renderForumPostMedia,
    submitForumMediaModeration,
    bindForumComposerControls
  };
};
