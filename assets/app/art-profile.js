"use strict";
globalThis.EnduroModules.artProfile = function createArtProfile({ getInitials, esc }) {
  const AVATAR_RINGS = ["#F2F4F7", "#FF5A1F", "#E6F02A", "#22C55E", "#38BDF8"];

  const AVATAR_PLATE_PRESETS = [
    { id: "plate:ktm", label: "KTM", bg: "#FF5A1F", fg: "#0E1012", stripe: "#14171A" },
    { id: "plate:husky", label: "Husky", bg: "#E6F02A", fg: "#0E1012", stripe: "#1B3B6F" },
    { id: "plate:pro", label: "Pro", bg: "#F2F4F7", fg: "#0E1012", stripe: "#FF5A1F" },
    { id: "plate:carbon", label: "Карбон", bg: "#161A20", fg: "#F2F4F7", stripe: "#FF5A1F" },
    { id: "plate:red", label: "Factory", bg: "#DC2626", fg: "#FFFFFF", stripe: "#0E1012" }
  ];

  // Legacy artwork: render previously saved presets without offering them again.
  const AVATAR_PHOTO_PRESETS = [
    { id: "photo:trail", label: "Трейл", src: "./assets/profile/avatar-trail.webp" },
    { id: "photo:start", label: "Старт", src: "./assets/profile/avatar-start.webp" },
    { id: "photo:hard", label: "Хард", src: "./assets/profile/avatar-hard.webp" },
    { id: "photo:jump", label: "Прыжок", src: "./assets/profile/avatar-jump.webp" },
    { id: "photo:helmet", label: "Шлем", src: "./assets/profile/avatar-helmet.webp" }
  ];

  const AVATAR_EMBLEM_PACKS = [
    { id: "vector", label: "Вектор Pro", badge: "Графика" },
    { id: "cnc", label: "CNC Титан", badge: "Металл" },
    { id: "patch", label: "Патчи Клуба", badge: "Вышивка" }
  ];

  const AVATAR_EMBLEM_PRESETS = [
    { id: "emblem:visor", label: "Шлем Pro", pack: "vector", src: "./assets/profile/emblem-visor.webp" },
    { id: "emblem:sprocket", label: "Звезда", pack: "vector", src: "./assets/profile/emblem-sprocket.webp" },
    { id: "emblem:piston", label: "2T Поршень", pack: "vector", src: "./assets/profile/emblem-piston.webp" },
    { id: "emblem:shield", label: "Щит EP", pack: "vector", src: "./assets/profile/emblem-shield.webp" },
    { id: "emblem:checkered", label: "Финиш", pack: "vector", src: "./assets/profile/emblem-checkered.webp" },
    { id: "emblem:cnc-visor", label: "Шлем CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-visor.webp" },
    { id: "emblem:cnc-sprocket", label: "Звезда CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-sprocket.webp" },
    { id: "emblem:cnc-piston", label: "Поршень CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-piston.webp" },
    { id: "emblem:cnc-shield", label: "Щит CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-shield.webp" },
    { id: "emblem:cnc-checkered", label: "Финиш CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-checkered.webp" },
    { id: "emblem:patch-visor", label: "Шлем Патч", pack: "patch", src: "./assets/profile/emblem-patch-visor.webp" },
    { id: "emblem:patch-sprocket", label: "Звезда Патч", pack: "patch", src: "./assets/profile/emblem-patch-sprocket.webp" },
    { id: "emblem:patch-piston", label: "Поршень Патч", pack: "patch", src: "./assets/profile/emblem-patch-piston.webp" },
    { id: "emblem:patch-shield", label: "Щит Патч", pack: "patch", src: "./assets/profile/emblem-patch-shield.webp" },
    { id: "emblem:patch-checkered", label: "Финиш Патч", pack: "patch", src: "./assets/profile/emblem-patch-checkered.webp" }
  ];

  // Kept only for rendering old profiles and stored selections.
  const BANNER_PHOTO_PRESETS = [
    { id: "photo:forest", label: "Лес", src: "./assets/profile/banner-forest.webp", objectPosition: "50% 24%" },
    { id: "photo:arena", label: "Арена", src: "./assets/profile/banner-arena.webp", objectPosition: "50% 28%" },
    { id: "photo:hard", label: "Хард", src: "./assets/profile/banner-hard.webp", objectPosition: "50% 35%" },
    { id: "photo:jump", label: "Прыжок", src: "./assets/profile/banner-jump.webp", objectPosition: "50% 38%" },
    { id: "photo:hangar", label: "Ангар", src: "./assets/profile/banner-hangar.webp", objectPosition: "50% 28%" }
  ];

  const BANNER_GFX_PRESETS = [
    { id: "gfx:topo", label: "Топо-карта" },
    { id: "gfx:carbon", label: "Карбон" },
    { id: "gfx:tread", label: "Протектор" },
    { id: "gfx:telemetry", label: "Телеметрия" },
    { id: "gfx:monolith", label: "Тармак" }
  ];

  const AVATAR_PRESETS = [
    { id: "emblem:visor", label: "Шлем Pro" },
    { id: "emblem:shield", label: "Щит EP" },
    { id: "emblem:sprocket", label: "Звезда" }
  ];

  let svgCounter = 0;

  function normalizeAvatarPreset(id) {
    const legacy = {
      helmet: "emblem:visor",
      wheel: "emblem:sprocket",
      mountain: "emblem:shield",
      flag: "emblem:checkered",
      spark: "emblem:piston"
    };
    const mapped = legacy[id] || id;
    if (
      AVATAR_PLATE_PRESETS.some((p) => p.id === mapped) ||
      AVATAR_PHOTO_PRESETS.some((p) => p.id === mapped) ||
      AVATAR_EMBLEM_PRESETS.some((p) => p.id === mapped)
    ) {
      return mapped;
    }
    return "emblem:visor";
  }

  function normalizeBannerPreset(id) {
    if (!id || id === "blank") return "blank";
    const legacy = {
      rally: "photo:forest",
      forest: "photo:forest",
      alpine: "gfx:topo",
      sunset: "photo:jump",
      tarmac: "gfx:monolith"
    };
    const mapped = legacy[id] || id;
    if (BANNER_PHOTO_PRESETS.some((b) => b.id === mapped) || BANNER_GFX_PRESETS.some((b) => b.id === mapped)) {
      return mapped;
    }
    return "gfx:monolith";
  }

  function getAvatarCategory(id) {
    const norm = normalizeAvatarPreset(id);
    if (norm.startsWith("photo:")) return "photo";
    if (norm.startsWith("emblem:")) return "emblem";
    return "plate";
  }

  function renderRacePlateSvg(plate, riderNumber) {
    const safeNum = esc(String(riderNumber || "77").replace(/[^0-9A-Za-z]/g, "").slice(0, 3) || "77");
    const fontSize = safeNum.length > 2 ? 24 : 29;
    return `<svg viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" fill="${plate.bg}"/>
      <polygon points="0,0 64,0 64,14 0,22" fill="${plate.stripe}" fill-opacity="0.9"/>
      <polygon points="0,55 64,49 64,64 0,64" fill="${plate.stripe}" fill-opacity="0.22"/>
      <text x="32" y="45" text-anchor="middle" fill="${plate.fg}" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-style="italic" font-size="${fontSize}" letter-spacing="-1">${safeNum}</text>
    </svg>`;
  }

  function renderAvatarEmblem(emblem) {
    const item = emblem || AVATAR_EMBLEM_PRESETS[0];
    return `<span class="avatar-emblem-surface" data-emblem-pack="${esc(item.pack)}"><img class="avatar-emblem-img" src="${esc(item.src)}" alt="${esc(item.label)}" loading="lazy" decoding="async"></span>`;
  }

  function renderAvatarPresetVisual(presetId, riderNumber, initials) {
    const norm = normalizeAvatarPreset(presetId);
    const plate = AVATAR_PLATE_PRESETS.find((p) => p.id === norm);
    if (plate) return renderRacePlateSvg(plate, riderNumber);
    const photo = AVATAR_PHOTO_PRESETS.find((p) => p.id === norm);
    if (photo) return `<img src="${esc(photo.src)}" alt="${esc(photo.label)}" loading="lazy" decoding="async">`;
    const emblem = AVATAR_EMBLEM_PRESETS.find((p) => p.id === norm) || AVATAR_EMBLEM_PRESETS[0];
    return renderAvatarEmblem(emblem);
  }

  function renderAvatarInner(user) {
    if (user && user.avatarUrl) {
      return `<img src="${esc(user.avatarUrl)}" alt="${esc(user.nick)}" draggable="false" data-profile-photo style="${user.avatarCrop ? globalThis.EnduroProfileCrop?.style?.(user.avatarCrop) || "" : ""}">`;
    }
    const initials = (user && user.initials) || getInitials(user && user.nick);
    const riderNum = (user && user.riderNumber) || "77";
    if (user && user.avatarPreset) {
      return renderAvatarPresetVisual(user.avatarPreset, riderNum, initials);
    }
    return esc(initials);
  }

  function renderGraphicBannerSvg(gfxId) {
    const pid = `gbn-${++svgCounter}`;
    if (gfxId === "gfx:carbon") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern id="${pid}-pat" width="12" height="12" patternUnits="userSpaceOnUse">
            <rect width="12" height="12" fill="#0F1216"/>
            <rect width="6" height="6" fill="#171B22"/>
            <rect x="6" y="6" width="6" height="6" fill="#171B22"/>
            <path d="M0 6h6M6 12h6" stroke="#222831" stroke-width="1"/>
          </pattern>
          <linearGradient id="${pid}-vig" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0A0C0F" stop-opacity="0.42"/>
            <stop offset="50%" stop-color="#0A0C0F" stop-opacity="0.06"/>
            <stop offset="100%" stop-color="#0A0C0F" stop-opacity="0.52"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#${pid}-pat)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <polygon points="500,0 572,0 492,170 420,170" fill="#FF5A1F" fill-opacity="0.92"/>
          <polygon points="588,0 618,0 538,170 508,170" fill="#F2F4F7" fill-opacity="0.9"/>
          <polygon points="632,0 644,0 564,170 552,170" fill="#FF5A1F" fill-opacity="0.46"/>
        </svg>
        <rect width="100%" height="100%" fill="url(#${pid}-vig)"/>
        <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <rect x="200" y="128" width="198" height="24" rx="5" fill="#0A0C0F" fill-opacity="0.62" stroke="#FFFFFF" stroke-opacity="0.1"/>
          <text x="388" y="144" text-anchor="end" fill="#B8C1CE" font-family="monospace" font-weight="700" font-size="11.5" letter-spacing="1.2">FACTORY SPEC // 300 2T</text>
        </svg>
      </svg>`;
    }
    if (gfxId === "gfx:tread") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern id="${pid}-pat" width="76" height="64" patternUnits="userSpaceOnUse">
            <rect width="76" height="64" fill="#0D1014"/>
            <g fill="#1B212A" stroke="#2B3442" stroke-width="1">
              <rect x="10" y="6" width="26" height="18" rx="3" transform="skewX(-16)"/>
              <rect x="48" y="6" width="24" height="18" rx="3" transform="skewX(-16)"/>
              <rect x="28" y="36" width="30" height="20" rx="3" transform="skewX(-16)"/>
              <rect x="-12" y="36" width="26" height="20" rx="3" transform="skewX(-16)"/>
              <rect x="64" y="36" width="26" height="20" rx="3" transform="skewX(-16)"/>
            </g>
          </pattern>
          <linearGradient id="${pid}-glow" x1="0" y1="0" x2="1" y2="0.25">
            <stop offset="0%" stop-color="#0A0D10" stop-opacity="0.82"/>
            <stop offset="48%" stop-color="#FF5A1F" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#0A0D10" stop-opacity="0.84"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#${pid}-pat)"/>
        <rect width="100%" height="100%" fill="url(#${pid}-glow)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <path d="M0,148 L960,148" stroke="#FF5A1F" stroke-opacity="0.28" stroke-width="1.5"/>
          <polygon points="448,148 532,148 548,136 464,136" fill="#FF5A1F" fill-opacity="0.45"/>
        </svg>
        <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <text x="396" y="144" text-anchor="end" fill="#8C97A8" font-family="monospace" font-weight="700" font-size="11" letter-spacing="1.6">FIM KNOBBY // HARD</text>
        </svg>
      </svg>`;
    }
    if (gfxId === "gfx:telemetry") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern id="${pid}-grid" width="48" height="34" patternUnits="userSpaceOnUse">
            <path d="M48 0H0V34" fill="none" stroke="#18202B" stroke-width="1"/>
          </pattern>
          <linearGradient id="${pid}-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#22C55E" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#22C55E" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="#0B0E12"/>
        <rect width="100%" height="100%" fill="url(#${pid}-grid)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <path d="M0,132 L78,122 L152,92 L232,108 L318,62 L405,86 L498,46 L592,76 L678,56 L770,84 L864,68 L960,82 L960,170 L0,170 Z" fill="url(#${pid}-area)"/>
          <path d="M0,132 L78,122 L152,92 L232,108 L318,62 L405,86 L498,46 L592,76 L678,56 L770,84 L864,68 L960,82" fill="none" stroke="#22C55E" stroke-width="2.4" stroke-linejoin="round"/>
          <line x1="498" y1="46" x2="498" y2="170" stroke="#22C55E" stroke-opacity="0.32" stroke-width="1.2" stroke-dasharray="3 3"/>
          <circle cx="498" cy="46" r="10" fill="#22C55E" fill-opacity="0.22"/>
          <circle cx="498" cy="46" r="4.2" fill="#22C55E"/>
        </svg>
        <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <rect x="184" y="128" width="214" height="24" rx="5" fill="#0B0E12" fill-opacity="0.72" stroke="#22C55E" stroke-opacity="0.28"/>
          <circle cx="198" cy="140" r="3.5" fill="#22C55E"/>
          <text x="388" y="144" text-anchor="end" fill="#86EFAC" font-family="monospace" font-size="11" font-weight="700" letter-spacing="0.6">MAX 94 KM/H · 11 400 RPM</text>
        </svg>
      </svg>`;
    }
    if (gfxId === "gfx:monolith") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <linearGradient id="${pid}-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#1D222B"/>
            <stop offset="55%" stop-color="#12151B"/>
            <stop offset="100%" stop-color="#090B0E"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#${pid}-bg)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <line x1="0" y1="152" x2="920" y2="14" stroke="#F2F4F7" stroke-opacity="0.18" stroke-width="1.5"/>
          <line x1="0" y1="162" x2="940" y2="22" stroke="#FF5A1F" stroke-opacity="0.82" stroke-width="2.4"/>
          <line x1="0" y1="169" x2="960" y2="29" stroke="#FF5A1F" stroke-opacity="0.22" stroke-width="1"/>
        </svg>
        <svg class="banner-gfx-hud" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <text x="396" y="144" text-anchor="end" fill="#7D8796" font-family="monospace" font-weight="800" font-size="22" letter-spacing="4">ENDURO<tspan fill="#FF5A1F">.</tspan>PULSE</text>
        </svg>
      </svg>`;
    }
    return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
      <defs>
        <linearGradient id="${pid}-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#141920"/>
          <stop offset="100%" stop-color="#0B0D11"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#${pid}-bg)"/>
      <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
        <g fill="none" stroke="#2A3340" stroke-width="1.2">
          <path d="M-40,140 C100,82 210,136 340,80 C470,26 600,98 760,44 C850,18 910,34 1000,24"/>
          <path d="M-40,112 C95,58 215,108 350,56 C480,8 610,74 770,22 C855,0 915,16 1000,8"/>
          <path d="M-40,164 C115,108 225,156 365,106 C495,54 625,122 790,72 C870,48 925,62 1000,54"/>
          <ellipse cx="620" cy="74" rx="108" ry="34" stroke="#354152"/>
          <ellipse cx="620" cy="74" rx="64" ry="19" stroke="#425066"/>
          <ellipse cx="290" cy="64" rx="84" ry="24"/>
        </g>
        <path d="M40,136 C150,118 220,76 320,86 C420,96 485,54 580,68 C675,82 745,42 840,54" fill="none" stroke="#FF5A1F" stroke-width="2.5" stroke-dasharray="7 5" stroke-linecap="round"/>
        <circle cx="580" cy="68" r="11" fill="#FF5A1F" fill-opacity="0.22"/>
        <circle cx="580" cy="68" r="4.5" fill="#FF5A1F"/>
      </svg>
      <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
        <rect x="160" y="128" width="238" height="24" rx="5" fill="#0B0D11" fill-opacity="0.68" stroke="#FFFFFF" stroke-opacity="0.1"/>
        <circle cx="174" cy="140" r="3" fill="#FF5A1F"/>
        <text x="388" y="144" text-anchor="end" fill="#9AA6B8" font-family="monospace" font-size="10.5" font-weight="600" letter-spacing="0.4">55.9105° N · 36.8104° E · +240M</text>
      </svg>
    </svg>`;
  }

  function renderBannerPresetVisual(presetId, altText) {
    const norm = normalizeBannerPreset(presetId);
    if (norm === "blank") return "";
    const photo = BANNER_PHOTO_PRESETS.find((b) => b.id === norm);
    if (photo) {
      const posStyle = photo.objectPosition ? ` style="object-position:${esc(photo.objectPosition)};"` : "";
      return `<img src="${esc(photo.src)}" alt="${esc(altText || photo.label)}"${posStyle} loading="lazy" decoding="async">`;
    }
    return renderGraphicBannerSvg(norm);
  }

  function renderBannerArtwork(user) {
    if (user && user.bannerUrl) {
      return `<img class="profile-banner-custom" src="${esc(user.bannerUrl)}" alt="Баннер ${esc(user.nick)}" draggable="false" data-profile-photo style="${user.bannerCrop ? globalThis.EnduroProfileCrop?.style?.(user.bannerCrop) || "" : ""}">`;
    }
    return renderBannerPresetVisual(user && user.bannerPreset, user ? `Баннер ${user.nick}` : "Баннер профиля");
  }

  function renderStudioBannerTiles(activePreset, hasCustomUrl) {
    const normActive = normalizeBannerPreset(activePreset);
    return BANNER_GFX_PRESETS
      .map((bp) => {
        const isActive = !hasCustomUrl && normActive === bp.id;
        return `
          <button class="settings-banner-tile ${isActive ? "is-active" : ""}" type="button" data-set-banner-draft="${esc(bp.id)}" aria-pressed="${isActive ? "true" : "false"}">
            <span class="settings-banner-thumb">${renderBannerPresetVisual(bp.id, bp.label)}</span>
            <span class="settings-banner-tile-name">${esc(bp.label)}</span>
          </button>`;
      })
      .join("");
  }

  function renderStudioAvatarTile(ap, isActive, riderNumber, initials) {
    return `
      <button class="settings-avatar-tile ${isActive ? "is-active" : ""}" type="button" data-set-avatar-preset="${esc(ap.id)}" aria-pressed="${isActive ? "true" : "false"}" title="${esc(ap.label)}">
        <span class="settings-avatar-tile-icon">${renderAvatarPresetVisual(ap.id, riderNumber, initials)}</span>
        <span class="settings-avatar-tile-name">${esc(ap.label)}</span>
      </button>`;
  }

  function renderStudioAvatarTiles(activePreset, hasCustomUrl, riderNumber, initials) {
    const normActive = normalizeAvatarPreset(activePreset);
    return AVATAR_EMBLEM_PACKS.map((pack) => {
      const items = AVATAR_EMBLEM_PRESETS.filter((ap) => ap.pack === pack.id);
      return `
        <div class="settings-emblem-pack" data-emblem-pack="${esc(pack.id)}">
          <div class="settings-emblem-pack-head">
            <span class="settings-emblem-pack-title">${esc(pack.label)}</span>
            <span class="settings-emblem-pack-badge">${esc(pack.badge)}</span>
          </div>
          <div class="settings-emblem-pack-grid">
            ${items
              .map((ap) => renderStudioAvatarTile(ap, !hasCustomUrl && normActive === ap.id, riderNumber, initials))
              .join("")}
          </div>
        </div>`;
    }).join("");
  }

  return {
    AVATAR_RINGS, AVATAR_EMBLEM_PRESETS, BANNER_GFX_PRESETS,
    normalizeAvatarPreset, normalizeBannerPreset, renderAvatarPresetVisual,
    renderAvatarInner, renderBannerArtwork, renderStudioBannerTiles, renderStudioAvatarTiles
  };
};
