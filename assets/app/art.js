"use strict";
globalThis.EnduroModules.art = function createArt({ catalogStore, esc }) {
  let svgCounter = 0;

  function iconHeart(filled) {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" aria-hidden="true"><path d="M12 20.5C12 20.5 4 15.2 4 9.2C4 6.5 6.1 4.5 8.7 4.5C10.3 4.5 11.4 5.3 12 6.4C12.6 5.3 13.7 4.5 15.3 4.5C17.9 4.5 20 6.5 20 9.2C20 15.2 12 20.5 12 20.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
  }

  function iconComment() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 6C4 4.9 4.9 4 6 4H18C19.1 4 20 4.9 20 6V15C20 16.1 19.1 17 18 17H9L4 21V6Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
  }

  function iconRepost() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M17 2L21 6L17 10M3 11V9C3 7.3 4.3 6 6 6H21M7 22L3 18L7 14M21 13V15C21 16.7 19.7 18 18 18H3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function iconBell() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 17H5.5C4.67 17 4.2 16.05 4.7 15.4L6 13.7V10C6 6.69 8.69 4 12 4C15.31 4 18 6.69 18 10V13.7L19.3 15.4C19.8 16.05 19.33 17 18.5 17H15ZM15 17V18C15 19.66 13.66 21 12 21C10.34 21 9 19.66 9 18V17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function iconGear() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" stroke="currentColor" stroke-width="1.6"/></svg>`;
  }

  function iconEye(visible) {
    if (visible) {
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C5 20 1 12 1 12a21.8 21.8 0 0 1 5.06-6.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-3.17 4.73M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/></svg>`;
  }

  function iconSettingsProfile() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="8" r="3.8" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 19.5v-1.2a5.5 5.5 0 0 1 5.5-5.5h4a5.5 5.5 0 0 1 5.5 5.5v1.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  }

  function iconSettingsAppearance() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.5" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 17.5L10.5 12.5L14.5 16L17 13.5L20 16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function iconSettingsPrivacy() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.2L5 6.2V11.8C5 16.2 8 19.8 12 21C16 19.8 19 16.2 19 11.8V6.2L12 3.2Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9.5 12.2L11.3 14L14.8 10.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function iconLogout() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function renderProfilePhotoPencil(kind, direct = false) {
    const label = kind === "banner" ? "Редактировать фон" : "Редактировать аватар";
    const action = direct ? "data-open-photo-settings" : "data-photo-pencil";
    const size = kind === "banner" ? 12 : 11;
    return `<button class="profile-photo-pencil profile-photo-pencil--${kind}" type="button" ${action}="${kind}" title="${label}" aria-label="${label}"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/></svg></button>`;
  }

  function renderMotifSvg(motif, accent) {
    const color = accent || "#FF5A1F";
    const patternId = `grid-${++svgCounter}`;
    const grid = `
      <defs>
        <pattern id="${patternId}" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" stroke-opacity="0.08" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="800" height="220" fill="url(#${patternId})"/>
      <path d="M-20 180 Q 170 125, 360 162 T 820 132" fill="none" stroke="${esc(color)}" stroke-opacity="0.26" stroke-width="2"/>
      <path d="M-20 202 Q 220 155, 440 186 T 820 164" fill="none" stroke="currentColor" stroke-opacity="0.14" stroke-width="1.2"/>
    `;

    let artwork = "";
    if (motif === "bike") {
      artwork = `
        <g transform="translate(200, 18)">
          <circle cx="118" cy="122" r="34" fill="none" stroke="currentColor" stroke-opacity="0.7" stroke-width="4.5"/>
          <circle cx="118" cy="122" r="10" fill="none" stroke="${esc(color)}" stroke-width="2.5"/>
          <circle cx="282" cy="122" r="34" fill="none" stroke="currentColor" stroke-opacity="0.7" stroke-width="4.5"/>
          <circle cx="282" cy="122" r="10" fill="none" stroke="${esc(color)}" stroke-width="2.5"/>
          <path d="M118 122 L176 82 L226 82 L254 54 L274 54" fill="none" stroke="${esc(color)}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M254 54 L282 122 M176 82 L198 122 L248 112" fill="none" stroke="currentColor" stroke-opacity="0.85" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M148 76 L205 72" stroke="${esc(color)}" stroke-width="6.5" stroke-linecap="round"/>
        </g>`;
    } else if (motif === "gear") {
      artwork = `
        <g transform="translate(200, 18)">
          <path d="M154 34 L208 34 L218 110 L256 122 C264 125 268 134 264 142 L144 142 L144 122 L154 34 Z" fill="${esc(color)}" fill-opacity="0.18" stroke="currentColor" stroke-opacity="0.85" stroke-width="3" stroke-linejoin="round"/>
          <path d="M142 142 L266 142 L262 152 L142 152 Z" fill="${esc(color)}"/>
          <rect x="164" y="54" width="38" height="8" rx="3" fill="${esc(color)}"/>
          <rect x="166" y="76" width="40" height="8" rx="3" fill="${esc(color)}"/>
          <rect x="168" y="98" width="42" height="8" rx="3" fill="${esc(color)}"/>
        </g>`;
    } else if (motif === "race") {
      artwork = `
        <g transform="translate(200, 18)">
          <path d="M42 142 L128 84 L182 114 L242 54 L358 142" fill="none" stroke="${esc(color)}" stroke-width="4" stroke-linejoin="round"/>
          <circle cx="242" cy="54" r="6.5" fill="${esc(color)}"/>
          <line x1="242" y1="22" x2="242" y2="54" stroke="currentColor" stroke-width="2.5"/>
          <rect x="244" y="22" width="36" height="22" rx="2" fill="none" stroke="currentColor" stroke-width="2"/>
          <rect x="244" y="22" width="12" height="11" fill="currentColor" fill-opacity="0.8"/>
          <rect x="268" y="22" width="12" height="11" fill="${esc(color)}"/>
          <rect x="256" y="33" width="12" height="11" fill="currentColor" fill-opacity="0.8"/>
        </g>`;
    } else if (motif === "adv") {
      artwork = `
        <g transform="translate(200, 18)">
          <path d="M32 144 L126 52 L190 112 L248 42 L368 144 Z" fill="${esc(color)}" fill-opacity="0.16" stroke="currentColor" stroke-opacity="0.7" stroke-width="2.5" stroke-linejoin="round"/>
          <circle cx="320" cy="52" r="20" fill="none" stroke="${esc(color)}" stroke-width="2"/>
          <path d="M320 28 V76 M296 52 H344" stroke="${esc(color)}" stroke-opacity="0.55" stroke-width="1.5"/>
        </g>`;
    } else {
      artwork = `
        <g transform="translate(200, 18)">
          <circle cx="200" cy="90" r="60" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="2" stroke-dasharray="5 5"/>
          <circle cx="200" cy="90" r="32" fill="none" stroke="currentColor" stroke-opacity="0.4" stroke-width="2"/>
          <path d="M86 130 C144 106, 174 68, 224 88 S286 112, 332 58" fill="none" stroke="${esc(color)}" stroke-width="3.5" stroke-linecap="round"/>
          <circle cx="148" cy="100" r="6" fill="${esc(color)}"/>
          <circle cx="224" cy="88" r="6" fill="${esc(color)}"/>
          <circle cx="304" cy="76" r="6" fill="currentColor"/>
        </g>`;
    }

    return `<svg viewBox="0 0 800 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="color: var(--text-primary);">${grid}${artwork}</svg>`;
  }

  function renderBikePreviewSvg(bike) {
    const color = (bike.spec && bike.spec.color) || "#FF5A1F";
    const patternId = `bgrid-${++svgCounter}`;
    const isAdv = Boolean(bike?.spec?.cls?.includes("Турэндуро"));
    return `
      <svg viewBox="0 0 300 130" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="color:var(--text-primary);">
        <defs>
          <pattern id="${patternId}" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="currentColor" stroke-opacity="0.08" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="300" height="130" fill="url(#${patternId})"/>
        <line x1="20" y1="108" x2="280" y2="108" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.5"/>
        <circle cx="80" cy="86" r="24" fill="none" stroke="currentColor" stroke-width="4.5" stroke-dasharray="6 3"/>
        <circle cx="80" cy="86" r="15" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.5"/>
        <circle cx="80" cy="86" r="4" fill="${esc(color)}"/>
        <circle cx="222" cy="86" r="24" fill="none" stroke="currentColor" stroke-width="4.5" stroke-dasharray="6 3"/>
        <circle cx="222" cy="86" r="15" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.5"/>
        <circle cx="222" cy="86" r="4" fill="${esc(color)}"/>
        <path d="M80 86 L138 78 L175 48 L196 34 L222 86" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M138 78 L126 52 L175 48" fill="none" stroke="currentColor" stroke-opacity="0.8" stroke-width="3" stroke-linejoin="round"/>
        <path d="M98 52 L148 52 L176 42 L192 48 L162 64 L118 58 Z" fill="${esc(color)}" fill-opacity="0.85"/>
        <path d="M150 76 L112 64 L88 58" fill="none" stroke="currentColor" stroke-opacity="0.7" stroke-width="3.5" stroke-linecap="round"/>
        ${isAdv
          ? `<path d="M192 36 L212 24 L218 46 Z" fill="${esc(color)}" fill-opacity="0.4" stroke="${esc(color)}" stroke-width="2"/>`
          : `<path d="M194 40 Q218 36 236 44" fill="none" stroke="${esc(color)}" stroke-width="4" stroke-linecap="round"/>`}
        <text x="12" y="20" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" fill="${esc(color)}">${esc((bike.spec && bike.spec.livery) || "ENDURO")}</text>
      </svg>`;
  }

  function renderProductGallerySvg(product, view) {
    const pid = `pg-${++svgCounter}`;
    const cat = (product && (product.svgKind || product.category)) || "protection";
    const isHandguard = product && (product.id === "p6" || /защит[а-я]* рук|handguard|cycra/i.test(product.name || ""));
    const accent =
      cat === "boots" ? "#FF5A1F"
        : cat === "tires" ? "#22C55E"
        : cat === "helmets" ? "#38BDF8"
        : cat === "drivetrain" ? "#A855F7"
        : cat === "consumables" ? "#EAB308"
        : cat === "chemistry" ? "#10B981"
        : cat === "parts" ? "#EF4444"
        : cat === "accessories" ? "#06B6D4"
        : "#F59E0B";

    let shape = "";
    if (cat === "boots") {
      if (view === "sole") {
        shape = `
          <path d="M98 64 C98 42, 136 36, 174 44 C202 50, 224 46, 256 44 C294 42, 316 58, 316 90 C316 122, 294 138, 256 136 C224 134, 202 130, 174 136 C136 144, 98 138, 98 116 Z" fill="${accent}" fill-opacity="0.14" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
          <path d="M118 66 H158 M118 90 H164 M118 114 H158 M206 62 H242 M206 90 H248 M206 118 H242 M268 68 H296 M268 90 H298 M268 112 H296" stroke="${accent}" stroke-width="6" stroke-linecap="round"/>
          <path d="M186 52 V128" stroke="currentColor" stroke-opacity="0.4" stroke-width="2" stroke-dasharray="4 4"/>`;
      } else if (view === "detail") {
        shape = `
          <path d="M168 28 L232 28 L240 152 L160 152 Z" fill="currentColor" fill-opacity="0.08" stroke="currentColor" stroke-opacity="0.55" stroke-width="2.5"/>
          <circle cx="200" cy="94" r="32" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-width="3"/>
          <rect x="134" y="54" width="132" height="14" rx="5" fill="currentColor" fill-opacity="0.88"/>
          <rect x="142" y="118" width="116" height="14" rx="5" fill="${accent}"/>
          <circle cx="200" cy="94" r="10" fill="var(--bg-surface)" stroke="currentColor" stroke-width="3"/>`;
      } else {
        shape = `
          <path d="M148 26 L206 26 L216 110 L264 122 C274 126 276 136 272 146 L136 146 L136 122 L148 26 Z" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
          <path d="M134 146 L274 146 L268 156 L134 156 Z" fill="${accent}"/>
          <rect x="158" y="46" width="42" height="8" rx="3" fill="${accent}"/>
          <rect x="160" y="69" width="44" height="8" rx="3" fill="${accent}"/>
          <rect x="162" y="92" width="46" height="8" rx="3" fill="${accent}"/>
          <circle cx="198" cy="126" r="7" fill="var(--bg-surface)" stroke="currentColor" stroke-width="2.5"/>`;
      }
    } else if (cat === "tires") {
      if (view === "sole") {
        shape = `
          <rect x="96" y="28" width="208" height="124" rx="18" fill="${accent}" fill-opacity="0.08" stroke="currentColor" stroke-width="3"/>
          <line x1="184" y1="30" x2="184" y2="150" stroke="${accent}" stroke-width="6"/>
          <line x1="216" y1="30" x2="216" y2="150" stroke="${accent}" stroke-width="6"/>
          <rect x="114" y="44" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="248" y="44" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="114" y="81" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="248" y="81" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="114" y="118" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="248" y="118" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>`;
      } else {
        shape = `
          <circle cx="200" cy="90" r="62" fill="none" stroke="currentColor" stroke-width="16" stroke-dasharray="12 5"/>
          <circle cx="200" cy="90" r="46" fill="none" stroke="${accent}" stroke-width="3"/>
          <circle cx="200" cy="90" r="32" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/>
          <circle cx="200" cy="90" r="10" fill="${accent}"/>`;
      }
    } else if (cat === "helmets") {
      shape = `
        <path d="M118 122 C118 56, 170 32, 224 46 L282 40 L254 74 L272 112 L214 136 L130 132 Z" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
        <path d="M214 78 L262 78 L254 108 L210 110 Z" fill="var(--bg-surface)" stroke="${accent}" stroke-width="2.5"/>
        <path d="M150 62 Q190 50 226 64" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>`;
    } else if (isHandguard) {
      shape = `
        <path d="M96 112 C96 58, 162 42, 244 48 L296 76 C306 84, 304 104, 290 112 L252 126" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M112 104 C122 64, 174 52, 240 58 L284 80 L274 110 L132 114 Z" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="3" stroke-linejoin="round"/>
        <circle cx="96" cy="112" r="8" fill="${accent}"/>
        <circle cx="252" cy="126" r="8" fill="${accent}"/>`;
    } else if (cat === "drivetrain") {
      shape = `
        <circle cx="200" cy="90" r="56" fill="${accent}" fill-opacity="0.14" stroke="currentColor" stroke-width="4" stroke-dasharray="10 6"/>
        <circle cx="200" cy="90" r="24" fill="var(--bg-surface)" stroke="${accent}" stroke-width="3"/>
        <path d="M126 90 H274 M200 16 V164" stroke="currentColor" stroke-opacity="0.28" stroke-width="2"/>
        <rect x="82" y="76" width="60" height="28" rx="14" fill="none" stroke="${accent}" stroke-width="4"/>`;
    } else if (cat === "consumables" || cat === "chemistry") {
      shape = `
        <path d="M156 42 H244 L256 68 V146 C256 152 251 156 244 156 H156 C149 156 144 152 144 146 V68 Z" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
        <rect x="182" y="24" width="36" height="18" rx="4" fill="${accent}"/>
        <rect x="164" y="84" width="72" height="44" rx="6" fill="var(--bg-surface)" stroke="${accent}" stroke-width="2.5"/>
        <circle cx="200" cy="106" r="10" fill="${accent}"/>`;
    } else if (cat === "parts" || cat === "accessories") {
      shape = `
        <rect x="116" y="74" width="168" height="32" rx="10" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3"/>
        <circle cx="148" cy="90" r="10" fill="var(--bg-surface)" stroke="${accent}" stroke-width="3"/>
        <path d="M168 90 H268" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
        <rect x="188" y="42" width="44" height="32" rx="6" fill="${accent}" fill-opacity="0.25" stroke="currentColor" stroke-width="2.5"/>`;
    } else {
      shape = `
        <path d="M146 28 L254 28 L236 152 L164 152 Z" fill="${accent}" fill-opacity="0.16" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
        <circle cx="200" cy="90" r="22" fill="var(--bg-surface)" stroke="${accent}" stroke-width="3.5"/>
        <path d="M160 52 H240 M168 128 H232" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>`;
    }

    return `
      <svg viewBox="0 0 400 180" preserveAspectRatio="xMidYMid meet" aria-hidden="true" style="color: var(--text-primary);">
        <defs>
          <pattern id="${pid}" width="22" height="22" patternUnits="userSpaceOnUse">
            <path d="M 22 0 L 0 0 0 22" fill="none" stroke="currentColor" stroke-opacity="0.07" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="400" height="180" fill="url(#${pid})"/>
        ${shape}
      </svg>`;
  }

  function renderProductPhotoFallback(product, view) {
    if (!catalogStore.verifiedCatalog || product.archived) return renderProductGallerySvg(product, view);
    return '<span style="background:#f1f5f9;color:#334155;padding:6px 10px;border-radius:6px;font-size:13px;font-weight:600;text-align:center;">Фото недоступно</span>';
  }

  function variantPhotos(product, variant) {
    const images = variant?.images ?? product?.images;
    return Array.isArray(images) ? images.filter(Boolean) : [];
  }

  function renderProductPhotoHtml(product, photoIdx, fallbackView, variant) {
    if (!product) return "";
    const imgs = variantPhotos(product, variant);
    const view = fallbackView || "side";
    if (imgs.length === 0) return renderProductPhotoFallback(product, view);
    const idx = Math.max(0, Number(photoIdx || 0));
    const src = imgs[Math.min(idx, imgs.length - 1)];
    return `<img src="${esc(src)}" alt="${esc(product.name)}" loading="lazy" decoding="async" data-fallback-product="${esc(product.id)}" data-fallback-view="${esc(view)}">`;
  }

  return {
    iconHeart, iconComment, iconRepost, iconEye, iconBell, iconGear, iconSettingsProfile,
    iconSettingsAppearance, iconSettingsPrivacy, iconLogout, renderProfilePhotoPencil,
    renderMotifSvg, renderBikePreviewSvg, renderProductPhotoFallback, variantPhotos,
    renderProductPhotoHtml
  };
};
