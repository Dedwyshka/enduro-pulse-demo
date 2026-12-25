/* Local profile photo framing. The original framing is reversible after saving. */
(function (root) {
  "use strict";

  function normalize(value) {
    const bound = (n, min, max, fallback) =>
      Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * (min === 0 ? 100 : 1)) / (min === 0 ? 100 : 1))) : fallback;
    return {
      x: bound(value?.x, 0, 100, 50),
      y: bound(value?.y, 0, 100, 50),
      zoom: bound(value?.zoom, 100, 300, 100)
    };
  }

  // The same anchor for object-fit and scale keeps the selected edge flush at
  // any zoom and across differently sized profile, menu and author portraits.
  function style(value) {
    const {x, y, zoom} = normalize(value);
    const anchor = x + "% " + y + "%";
    return "object-position:" + anchor + ";transform-origin:" + anchor + ";transform:scale(" + zoom / 100 + ");";
  }

  function cropAfterDrag(start, dx, dy, box) {
    const crop = normalize(start);
    const {width, height, imageWidth, imageHeight} = box;
    if (![width, height, imageWidth, imageHeight].every(n => Number.isFinite(n) && n > 0)) return crop;
    const scale = Math.max(width / imageWidth, height / imageHeight) * crop.zoom / 100;
    const overflowX = imageWidth * scale - width;
    const overflowY = imageHeight * scale - height;
    return normalize({
      ...crop,
      x: overflowX > 0.5 ? crop.x - dx / overflowX * 100 : crop.x,
      y: overflowY > 0.5 ? crop.y - dy / overflowY * 100 : crop.y
    });
  }

  async function supportedPhoto(file) {
    if (file.type) return /^image\/(?:png|jpeg|webp|avif|gif|heic|heif|bmp)$/i.test(file.type);
    // В WebKit File.type бывает пустым. Расширение файла не подтверждает формат.
    const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
    return /^(?:\xff\xd8\xff|\x89PNG\r\n\x1a\n|GIF8[79]a|BM|RIFF[\s\S]{4}WEBP|[\s\S]{4}ftyp(?:avif|avis|heic|heix|hevc|hevx|mif1|msf1))/.test(head);
  }

  async function prepare(file, kind) {
    if (!file.size || file.size > 24 * 1024 * 1024) throw new Error("Выберите непустое фото до 24 МБ.");
    if (!await supportedPhoto(file)) throw new Error("Выберите фотографию в формате JPG, PNG или WebP.");
    const src = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = src;
      await image.decode();
      const w = image.naturalWidth, h = image.naturalHeight;
      if (!w || !h || w * h > 50e6) {
        const sizeErr = new Error("Недопустимый размер фото");
        sizeErr.userFacing = true;
        throw sizeErr;
      }
      const canvas = document.createElement("canvas");
      const factor = Math.min(1, (kind === "banner" ? 1920 : 1200) / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * factor));
      canvas.height = Math.max(1, Math.round(h * factor));
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      // A bounded local copy, not a second base64 copy on each adjustment.
      const limit = kind === "banner" ? 1200000 : 750000;
      let webpSupported = true;
      for (const q of [0.91, 0.78, 0.62]) {
        const url = canvas.toDataURL("image/webp", q);
        if (!/^data:image\/webp;base64,/.test(url)) {
          webpSupported = false;
          if (/^data:image\/png;base64,.+/.test(url) && url.length < limit) return url;
          break;
        }
        if (/^data:image\/webp;base64,.+/.test(url) && url.length < limit) return url;
      }
      if (!webpSupported) {
        for (const q of [0.9, 0.78, 0.64]) {
          const jpg = canvas.toDataURL("image/jpeg", q);
          if (/^data:image\/jpeg;base64,.+/.test(jpg) && jpg.length < limit) return jpg;
        }
      }
    } catch (err) {
      if (err?.userFacing) throw err;
      throw new Error("Не удалось открыть фото. Попробуйте другое изображение JPG, PNG или WebP.");
    } finally {
      URL.revokeObjectURL(src);
    }
    throw new Error("Фото занимает слишком много места. Выберите снимок меньшего размера.");
  }

  const pending = new WeakMap();
  function cancel(input) {
    if (!input) return;
    pending.delete(input);
    input.removeAttribute("data-photo-pending");
    input.value = "";
  }

  async function upload(input, kind, accept, report, decode = prepare) {
    const file = input.files?.[0];
    if (!file) return;
    const token = {};
    pending.set(input, token);
    input.setAttribute("data-photo-pending", "");
    input.value = ""; // Permit selecting the same file again.
    const current = () => input.isConnected && pending.get(input) === token;
    try {
      const url = await decode(file, kind);
      if (current()) accept(url);
    } catch (error) {
      if (current()) report(error.message || "Не удалось открыть фото.");
    } finally {
      if (pending.get(input) === token) cancel(input);
    }
  }

  function cropAfterPinch(start, from, to, ratio, box) {
    const crop = normalize(start);
    const {width, height, imageWidth, imageHeight} = box;
    if (![width, height, imageWidth, imageHeight].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isFinite(ratio) || ratio < 0) return crop;
    const zoom = normalize({...crop, zoom: crop.zoom * ratio}).zoom;
    const cover = Math.max(width / imageWidth, height / imageHeight);
    const oldScale = cover * crop.zoom / 100;
    const newScale = cover * zoom / 100;
    const axis = (length, natural, startPos, endPos, percent) => {
      const oldOverflow = natural * oldScale - length, newOverflow = natural * newScale - length;
      if (newOverflow < 0.5) return percent;
      const pixel = (startPos + oldOverflow * percent / 100) / oldScale;
      return (pixel * newScale - endPos) / newOverflow * 100;
    };
    return normalize({
      zoom,
      x: axis(width, imageWidth, from.x, to.x, crop.x),
      y: axis(height, imageHeight, from.y, to.y, crop.y)
    });
  }

  function install(form, draft) {
    const panel = form?.querySelector("[data-photo-editor]");
    if (!panel) return null;
    const targets = ["avatar", "banner"];
    const photo = kind => form.querySelector('[data-frame-target="' + kind + '"] > img[data-profile-photo]');
    const fileFor = kind => form.querySelector(kind === "banner" ? "#setBannerFile" : "#setAvatarFile");
    const pencil = kind => form.querySelector('[data-photo-pencil="' + kind + '"]');
    const edits = new Map(), pointers = new Map();
    let active = null, gesture = null;

    panel.innerHTML = `
      <section class="frame-workspace" hidden aria-labelledby="pictureFrameTitle">
        <div class="frame-heading">
          <strong id="pictureFrameTitle"></strong>
          <span class="frame-tag">ПРЕДПРОСМОТР</span>
        </div>
        <div class="frame-view">
          <div class="frame-stage" data-frame-stage>
            <img class="frame-stage-photo" alt="" draggable="false">
            <div class="frame-guide" aria-hidden="true"></div>
          </div>
          <label class="frame-control" style="width:100%;margin-top:8px;color:#fff">
            <span>Масштаб</span><input type="range" min="100" max="300" step="1" data-frame-field="zoom" aria-label="Масштаб фото">
            <span data-frame-output="zoom" aria-hidden="true"></span>
          </label>
        </div>
        <p>Передвигайте фото. Двумя пальцами можно приблизить или отдалить.</p>
        <details class="frame-fine">
          <summary tabindex="0">Положение в кадре</summary>
          ${[["x", "По горизонтали"], ["y", "По вертикали"]].map(([key, label]) => `
            <label class="frame-control">
              <span>${label}</span>
              <input type="range" min="0" max="100" step="1" data-frame-field="${key}" aria-label="${label}">
              <span data-frame-output="${key}" aria-hidden="true"></span>
            </label>`).join("")}
          <div class="frame-actions">
            <button type="button" class="btn btn-sm" data-frame-center>По центру</button>
            <button type="button" class="btn btn-sm" data-frame-reset>Сбросить кадр</button>
          </div>
        </details>
        <div class="frame-confirm">
          <button type="button" class="btn keep-left" data-frame-replace>Заменить</button>
          <button type="button" class="btn" data-frame-cancel>Отменить кадрирование</button>
          <button type="button" class="btn btn-primary" data-frame-done>Готово</button>
        </div>
      </section>`;

    const workspace = panel.querySelector(".frame-workspace");
    const title = panel.querySelector("#pictureFrameTitle");
    const stage = panel.querySelector("[data-frame-stage]");
    const stagePhoto = stage.querySelector("img");
    const fields = Array.from(panel.querySelectorAll("[data-frame-field]"));

    function paint(crop) {
      const image = photo(active);
      if (!image) return;
      const frame = draft[active] = normalize(crop);
      stagePhoto.style.cssText = image.style.cssText = style(frame);
      for (const input of fields) {
        const key = input.dataset.frameField;
        const percent = Math.round(frame[key]);
        input.value = percent;
        input.setAttribute("aria-valuetext", percent + "%");
        panel.querySelector('[data-frame-output="' + key + '"]').textContent = percent + "%";
      }
    }

    function refresh() {
      const choices = targets.filter(kind => photo(kind));
      if (!choices.includes(active)) active = null;
      panel.hidden = !active;
      workspace.hidden = !active;
      form.toggleAttribute("data-photo-editing", edits.size > 0);
      for (const button of panel.querySelectorAll("[data-frame-select]")) {
        const key = button.dataset.frameSelect;
        button.hidden = !choices.includes(key);
        button.setAttribute("aria-pressed", String(key === active));
      }
      for (const kind of targets) pencil(kind)?.setAttribute("aria-expanded", String(kind === active));
      if (!active) {
        stagePhoto.removeAttribute("src");
        return;
      }
      stage.dataset.kind = active;
      title.textContent = active === "avatar" ? "Кадрирование аватара" : "Кадрирование фона";
      const nextSrc = photo(active).getAttribute("src");
      if (stagePhoto.getAttribute("src") !== nextSrc) stagePhoto.src = nextSrc;
      paint(draft[active]);
    }

    function clearGesture() {
      const ids = [...pointers.keys()];
      pointers.clear();
      gesture = null;
      for (const id of ids) if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
      stage.classList.remove("is-framing");
    }

    function begin(kind, options) {
      if (!photo(kind)) return;
      clearGesture();
      const original = edits.get(kind);
      if (!original) edits.set(kind, options || {previous: normalize(draft[kind])});
      // The first replacement adds file rollback, but never changes the frame
      // or file snapshot from the start of this edit, even after A → B → C.
      else if (!original.restore && options?.restore) original.restore = options.restore;
      active = kind;
      refresh();
      workspace.scrollIntoView({block:"start"});
      workspace.querySelector("summary").focus({preventScroll:true});
    }

    function finish(kind, revert, focus = true) {
      const previous = edits.get(kind);
      if (!previous) return;
      edits.delete(kind);
      clearGesture();
      if (revert) {
        cancel(fileFor(kind));
        draft[kind] = previous.previous;
        previous.restore?.();
        if (photo(kind)) photo(kind).style.cssText = style(draft[kind]);
      }
      active = edits.keys().next().value || null;
      refresh();
      if (focus) {
        const target = pencil(kind) || (photo(kind) ? panel.querySelector('[data-frame-select="' + kind + '"]') : fileFor(kind));
        target?.focus();
      }
    }

    function open(kind) {
      if (!targets.includes(kind)) return;
      if (photo(kind)) begin(kind);
      else {
        pencil(kind)?.focus({preventScroll:true});
        fileFor(kind)?.click();
      }
    }

    form.addEventListener("click", e => {
      const button = e.target.closest("[data-photo-pencil]");
      if (button) open(button.dataset.photoPencil);
    });

    panel.addEventListener("input", e => {
      if (active && fields.includes(e.target)) paint({...draft[active], [e.target.dataset.frameField]: Number(e.target.value)});
    });
    panel.addEventListener("click", e => {
      const target = e.target.closest("button");
      if (!target) return;
      if (target.dataset.frameSelect) return begin(target.dataset.frameSelect);
      if (!active) return;
      if (target.hasAttribute("data-frame-center")) paint({...draft[active], x: 50, y: 50});
      if (target.hasAttribute("data-frame-reset")) paint(null);
      if (target.hasAttribute("data-frame-replace")) fileFor(active)?.click();
      if (target.hasAttribute("data-frame-done") && !fileFor(active)?.hasAttribute("data-photo-pending")) finish(active, false);
      if (target.hasAttribute("data-frame-cancel")) finish(active, true);
    });

    form.addEventListener("keydown", e => {
      if (e.key === "Escape" && active) {
        e.preventDefault();
        e.stopPropagation();
        finish(active, true);
      }
    });

    function inspect(rect) {
      const [a, b] = pointers.values();
      if (!b) return { mid: {x:a.x - rect.left, y:a.y - rect.top}, distance:0 };
      return {
        mid:{x:(a.x + b.x)/2 - rect.left, y:(a.y + b.y)/2 - rect.top},
        distance:Math.hypot(a.x - b.x, a.y - b.y)
      };
    }

    function rebase() {
      if (!pointers.size) {
        clearGesture();
        return;
      }
      const rect = stage.getBoundingClientRect();
      gesture = {
        ...inspect(rect), rect, crop:normalize(draft[active]),
        box: {width:rect.width, height:rect.height, imageWidth:stagePhoto.naturalWidth, imageHeight:stagePhoto.naturalHeight}
      };
    }
    const point = e => ({x:e.clientX, y:e.clientY});
    stage.addEventListener("pointerdown", e => {
      if (!active || !stagePhoto.naturalWidth || e.button !== 0 || pointers.size >= 2 ||
          (pointers.size && e.pointerType !== "touch")) return;
      stage.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, point(e));
      stage.classList.add("is-framing");
      rebase();
    });
    stage.addEventListener("pointermove", e => {
      if (!gesture || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, point(e));
      const {mid, distance} = inspect(gesture.rect);
      if (pointers.size > 1) {
        if (gesture.distance < 1) return rebase();
        paint(cropAfterPinch(gesture.crop, gesture.mid, mid, distance / gesture.distance, gesture.box));
      } else {
        paint(cropAfterDrag(gesture.crop, mid.x - gesture.mid.x, mid.y - gesture.mid.y, gesture.box));
      }
    });
    function endDrag(e) {
      if (pointers.delete(e.pointerId)) rebase();
    }
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) stage.addEventListener(event, endDrag);
    refresh();
    return { refresh, begin, open, cancel: kind => finish(kind, true, false) };
  }

  const api = {normalize, style, cropAfterDrag, cropAfterPinch, prepare, cancel, upload, install};
  if (typeof module !== "undefined" && module.exports) module.exports = {...api,supportedPhoto};
  else root.EnduroProfileCrop = api;
})(globalThis);
