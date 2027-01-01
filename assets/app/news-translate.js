"use strict";
globalThis.EnduroModules.newsTranslate = function createNewsTranslate({
    CYRILLIC_RE, feedText, getNewsJson
  }) {
  let motoGlossaryPromise;

  const DEFAULT_PROTECTED_TERMS = [
    "Hare and Hounds", "Hare & Hounds", "Hare Scramble", "Sprint Enduro", "Cross-Country", "Wild & Woolly",
    "TM Racing", "Stark Varg", "Dust Moto", "Mission 1000", "Hard Enduro",
    "SuperEnduro", "EnduroGP", "GasGas", "Husqvarna", "Sherco", "Fantic",
    "Rieju", "Dakar", "Beta", "KTM", "ISDE", "FIM"
  ];
  const SOFTWARE_BETA_RE = /\b(?:прошивк|приложени|игр[аыу]|софт|ios|android|windows|macos|steam|тестировани[ея]\s+приложени|верси[яи]\s+по)/iu;
  const MOTO_BETA_PREFIX_RE = /(^|[^\p{L}])(покинул[аи]?|покида(?:ет|ют)|уш[её]л|ушла|уходит|уход\s+из|расстал(?:ся|ась|ись)\s+с|расста[её]тся\s+с|переш[её]л\s+(?:в|из)|выступа(?:ет|л|ла|ют)\s+(?:за|на)|выступит\s+(?:за|на)|подписал[аи]?\s+контракт\s+с|контракт\s+с|заводск\p{L}+\s+команд\p{L}*|команд\p{L}*|пилот\p{L}*|райдер\p{L}*|мотоцикл\p{L}*|байк\p{L}*|эндуро|из|с|со|от|для|на|за)\s+Бет(?:ы|е|у|ой|ою|а)(?!\p{L})/giu;
  const MOTO_BETA_START_RE = /(^|[\s«"(])Бета(?=\s+(?:Racing|Factory|RR|RX|XTrainer|представил|выпустил|обновил|подписал|покинул|объявил))/giu;
  const BETA_VERSION_RE = /(^|[^\p{L}])бета[-\s]+верси(?:я|и|ю|ей|е|ями|ях)(?!\p{L})/giu;
  const DAKAR_MISSION_RE = /[«"„]?Дакарск(?:ая|ой|ую|ом)\s+мисси(?:я|и|ю)\s+1000[»"“]?/giu;
  const MISSION_1000_RE = /[«"„]?мисси(?:я|и|ю|ей)\s+1000[»"“]?/giu;
  const ELECTRIC_PODIUM_RE = /(^|[^\p{L}])(подиум(?:а|у|е|ом)?)\s+по\s+электроэнергетик[еи](?!\p{L})/giu;
  const ELECTRIC_CLASS_RE = /(^|[^\p{L}])(?:класс|категори[яиюей]|зач[её]т|гонк[аиуе])\s+по\s+электроэнергетик[еи](?!\p{L})/giu;
  const ELECTRIC_GENERAL_RE = /(^|[^\p{L}])по\s+электроэнергетик[еи](?!\p{L})/giu;
  const RANGE_FLIGHT_ANY_RE = /(^|[^\p{L}])(дальност(?:ь|и|ью))\s+пол[её]та(?!\p{L})/giu;
  const FOR_YEAR_CASE_RE = /(^|[^\p{L}])(на)\s+(20\d{2})\s+(году)(?!\p{L})/giu;
  const CLASSIC_CAR_RE = /(\d+-сильном\s+классическом)\s+автомобиле/giu;
  const DUP_TUESDAY_RE = /во\s+вторник\s+во\s+вторник/giu;
  const HARE_HOUNDS_INSTR_RE = /(\d+-часов)ым\s+зайц(?:ем|ами)\s+и\s+гонч(?:ими|их)/giu;
  const HARE_HOUNDS_NOM_RE = /(\d+-часов)ой\s+за[яй]ц(?:а|у|ы|ев)?\s+и\s+гонч(?:ие|их|им|ими)/giu;
  const HARE_HOUNDS_GEN_RE = /(?:заяц|зайцы|зайцем|зайцев|зайца|зайцами)\s+и\s+гонч(?:ие|их|ими|им)/giu;
  const HARE_SCRAMBLE_RE = /заяч(?:ья|ьей|ью|ий|ьего|их)\s+(?:схватк[аиуео]?|скрэмбл[ауе]?)/giu;
  const ADV_BIKE_RU_RE = /приключенческ(?:ий|ого|ому|им|ом|ие|их|ими)\s+мотоцикл(?:а|у|ом|е|ы|ов|ам|ами|ах)?/giu;
  const KNOBBY_TIRE_RU_RE = /насколько\s+они\s+должны\s+быть\s+неровными/giu;
  const FEATURE_IMAGE_RU_RE = /Художественное\s+изображение\s+предоставлено/giu;

  const ACRONYM_TOKENS = new Set(
    "fim ktm mx mxgp mx2 sx smx gp isde wess hewc adac ama ngpc nhh score wmx gncc slr hrc bmw cfmoto kyb wp tbi tpi tft abs imu led cnc pro ex exc rr rx se sef xe yz cr crf rm rmz kx klx drz tf te fe tx fx tc fc ec mc sm adv ss rgp fmf fxr usa uk eu 2t 4t e1 e2 e3 6days рф сша ссср мфр мо чр кр чм снг цфо утс".split(" ")
  );
  const CANONICAL_WORDS = Object.fromEntries(
    "Dunlop Honda Suzuki Yamaha Kawasaki Beta GasGas Sherco Husqvarna Triumph Ducati Fantic Rieju Stark Varg Dust Moto EnduroGP SuperEnduro Dakar Mission Polisport Alpinestars Leatt Mitas Pirelli Michelin Kove Talaria Tromox LiveWire Terra Prime Hightail Brembo Showa Fox Klim Scott Oakley Motul Racing Factory Enfield Royal Bullet Baja Hardenduro X-Trial E-Dual Sport Москва Москвы Москве Москву Санкт-Петербург Санкт-Петербурга Санкт-Петербурге Россия России Россию Подмосковье Подмосковья Уэльс Уэльсе Дакар Дакара Дакаре Хорватия Истрии Африку Шадринске Геленджике Владикавказе Сочи Ярославлем Памплона"
      .split(" ")
      .map((w) => [w.toLowerCase(), w])
  );
  const MODEL_CODE_RE = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9][A-Za-z0-9-]*$/;
  const WORD_RE = /[A-Za-zА-Яа-яЁё0-9]+(?:-[A-Za-zА-Яа-яЁё0-9]+)*/g;

  const STORY_STOPWORDS = new Set(
    "в во на с со по из к ко от до для за о об и а но или как что это уже все свой своей своего после спустя год года году лет новый новая новые нового эндуро enduro мотоцикл мотоцикла мотоциклы мотоциклов байк байка чемпионат чемпионата гонки гонка гонок соревнований соревнования место местом проведения станет состоится объявил объявила объявляет работы составе встретится стартует покинул расстался покидает the in on of to for with after and news video видео обзор тест под при над без через между среди только более".split(" ")
  );
  const YEAR_TOKENS = new Set(["2024", "2025", "2026", "2027", "2028", "2029"]);
  const RU_SUFFIX_RE = /(?:иями|ями|ами|ого|его|ому|ему|ыми|ими|ова|ева|ией|ать|ять|ить|еть|иях|ях|ах|ов|ев|ей|ой|ий|ый|ая|яя|ое|ее|ые|ие|ом|ем|им|ым|ую|юю|ию|ия|ии|ся|сь|ет|ит|ут|ют|ат|ят|ал|ил|ел|ам|ям|а|я|у|ю|е|и|ы|о)$/;

  function loadMotoGlossary() {
    if (!motoGlossaryPromise) {
      motoGlossaryPromise = getNewsJson("./assets/news-glossary.json?v=20270101-hare1").then((rules) => ({
        titleOverrides: rules.titleOverrides || {},
        summaryOverrides: rules.summaryOverrides || {},
        protectedTerms: Array.isArray(rules.protectedTerms) && rules.protectedTerms.length ? rules.protectedTerms : DEFAULT_PROTECTED_TERMS,
        motorcycleContext: new RegExp(rules.motorcycleContext, "iu"),
        bicycleContext: new RegExp(rules.bicycleContext, "iu"),
        bikeWord: new RegExp(rules.bikeWord, "giu"),
        bikeTranslations: rules.bikeTranslations,
        russianBicycleWord: new RegExp(rules.russianBicycleWord, "giu"),
        replacements: (Array.isArray(rules.replacements) ? rules.replacements : []).map(([pattern, replacement]) => [new RegExp(pattern, "giu"), replacement])
      })).catch((error) => {
        motoGlossaryPromise = null;
        throw error;
      });
    }
    return motoGlossaryPromise;
  }

  function protectMotoTerms(text, context = "", glossary = null) {
    if (!text) return { text: "", placeholders: [] };
    const skipBeta = SOFTWARE_BETA_RE.test(`${context} ${text}`);
    const list = [...new Set(glossary?.protectedTerms || DEFAULT_PROTECTED_TERMS)].sort((a, b) => b.length - a.length);
    const placeholders = [];
    let protectedText = String(text);
    for (const term of list) {
      if (term.toLowerCase() === "beta" && skipBeta) continue;
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "gi");
      if (!re.test(protectedText)) continue;
      const token = `ZXBRAND${placeholders.length}XZ`;
      protectedText = protectedText.replace(re, token);
      placeholders.push([token, term]);
    }
    return { text: protectedText, placeholders };
  }

  function restoreMotoTerms(text, placeholders) {
    if (!text || !Array.isArray(placeholders) || !placeholders.length) return text;
    let out = String(text);
    for (const [token, term] of placeholders) {
      out = out.replace(new RegExp(`\\b${token}\\b`, "gi"), term);
    }
    return out;
  }

  function restoreCapsToken(word, sentenceStart) {
    const low = word.toLowerCase();
    if (ACRONYM_TOKENS.has(low)) return low === "спб" ? "СПб" : low.toUpperCase();
    if (MODEL_CODE_RE.test(word)) return word.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(CANONICAL_WORDS, low)) return CANONICAL_WORDS[low];
    if (word.includes("-")) {
      return word.split("-").map((part, idx) => restoreCapsToken(part, sentenceStart && idx === 0)).join("-");
    }
    return sentenceStart && low ? low[0].toUpperCase() + low.slice(1) : low;
  }

  function normalizeNewsCapsTitle(title) {
    const cleaned = String(title || "").replace(/\s+/g, " ").trim();
    if (!cleaned) return "";
    const letters = cleaned.match(/\p{L}/gu) || [];
    if (letters.length < 6) return cleaned;
    const upperCount = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
    if (upperCount / letters.length >= 0.68 && letters.length >= 8) {
      let out = "", pos = 0, needUpper = true;
      for (const m of cleaned.matchAll(WORD_RE)) {
        const gap = cleaned.slice(pos, m.index);
        out += gap;
        if (/[.!?…]\s*$/.test(gap) || /[«„"]\s*$/.test(gap)) needUpper = true;
        out += restoreCapsToken(m[0], needUpper);
        needUpper = false;
        pos = m.index + m[0].length;
      }
      return out + cleaned.slice(pos);
    }
    const tokens = [...cleaned.matchAll(WORD_RE)];
    const flags = tokens.map((m) => {
      const w = m[0];
      const wl = w.match(/\p{L}/gu) || [];
      const low = w.toLowerCase();
      const preserved = ACRONYM_TOKENS.has(low) || MODEL_CODE_RE.test(w) || (/^[A-Za-z]{1,3}$/.test(w));
      return wl.length >= 2 && wl.every((c) => c === c.toUpperCase() && c !== c.toLowerCase()) && !preserved;
    });
    const toLower = new Set();
    for (let i = 0; i < tokens.length;) {
      if (!flags[i]) { i++; continue; }
      let j = i;
      while (j < tokens.length && (flags[j] || (/^\d+$/.test(tokens[j][0]) && j + 1 < tokens.length && flags[j + 1]))) j++;
      const shout = [];
      for (let k = i; k < j; k++) if (flags[k]) shout.push(k);
      if (shout.length >= 2 && shout.some((k) => tokens[k][0].length >= 4)) shout.forEach((k) => toLower.add(k));
      i = j;
    }
    if (!toLower.size) return cleaned;
    let out = "", pos = 0;
    tokens.forEach((m, idx) => {
      const gap = cleaned.slice(pos, m.index);
      out += gap;
      if (toLower.has(idx)) {
        const sentStart = idx === 0 || /[.!?…]\s*$/.test(gap) || /[«„"]\s*$/.test(gap);
        out += restoreCapsToken(m[0], sentStart);
      } else {
        out += m[0];
      }
      pos = m.index + m[0].length;
    });
    return out + cleaned.slice(pos);
  }

  function sanitizeNewsRuText(text, context = "", isTitle = false) {
    if (!text) return "";
    let value = String(text).replace(/\s+/g, " ").trim();
    const combined = `${context || ""} ${value}`;
    if (!SOFTWARE_BETA_RE.test(combined)) {
      value = value
        .replace(BETA_VERSION_RE, "$1Beta")
        .replace(MOTO_BETA_PREFIX_RE, "$1$2 Beta")
        .replace(MOTO_BETA_START_RE, "$1Beta");
    }
    value = value
      .replace(DAKAR_MISSION_RE, "Dakar Mission 1000")
      .replace(MISSION_1000_RE, "Mission 1000")
      .replace(ELECTRIC_PODIUM_RE, "$1$2 в электроклассе")
      .replace(ELECTRIC_CLASS_RE, "$1электрокласс");
    if (/подиум|триал|trial|эндуро|enduro|мото|байк|гонк|чемпионат|гелаберт|боу/i.test(combined)) {
      value = value.replace(ELECTRIC_GENERAL_RE, "$1в электроклассе");
    }
    if (/мил|км|километр|электро|мотоцикл|байк|dual|эндуро|аккумулятор|батаре|terra|stark|dust/i.test(combined)) {
      value = value.replace(RANGE_FLIGHT_ANY_RE, (_, lead, word) => {
        const low = word.toLowerCase();
        const repl = low.endsWith("ью") ? "запасом хода" : low.endsWith("и") ? "запаса хода" : "запас хода";
        const cased = word === word.toUpperCase() ? repl.toUpperCase() : word[0] === word[0].toUpperCase() ? repl[0].toUpperCase() + repl.slice(1) : repl;
        return lead + cased;
      });
    }
    value = value.replace(FOR_YEAR_CASE_RE, (_, lead, prep, year, word) => `${lead}${prep} ${year} ${word === word.toUpperCase() ? "ГОД" : "год"}`);
    if (/royal\s+enfield|bullet|baja|мотоцикл|эндуро|байк/i.test(combined)) {
      value = value.replace(CLASSIC_CAR_RE, "$1 мотоцикле");
    }
    value = value
      .replace(HARE_HOUNDS_INSTR_RE, "$1ой эндуро-гонкой Hare & Hounds")
      .replace(HARE_HOUNDS_NOM_RE, "$1ая эндуро-гонка Hare & Hounds")
      .replace(HARE_HOUNDS_GEN_RE, "Hare & Hounds")
      .replace(HARE_SCRAMBLE_RE, "Hare Scramble")
      .replace(ADV_BIKE_RU_RE, "турэндуро")
      .replace(FEATURE_IMAGE_RU_RE, "Фото предоставлено")
      .replace(DUP_TUESDAY_RE, "во вторник")
      .replace(/\b(?:Даст|Пыль)\s+Мото\b/giu, "Dust Moto")
      .replace(/\bСтарк\s+Варг\b/giu, "Stark Varg")
      .replace(/\bТМ\s+Рейсинг\b/giu, "TM Racing")
      .replace(/\bГа[зс]\s*Га[зс]\b/giu, "GasGas");
    if (/шин|покрыш|резин|протектор|колес|tire|tyre/i.test(combined)) {
      value = value.replace(KNOBBY_TIRE_RU_RE, "насколько зубастым должен быть протектор");
    }
    if (isTitle) value = normalizeNewsCapsTitle(value);
    return value.replace(/\s+/g, " ").trim();
  }

  function extractNewsStoryTokens(title) {
    const text = String(title || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/(^|[^\p{L}])(?:бета[-\s]?верси\p{L}*|бет(?:а|ы|е|у|ой|ою))(?!\p{L})/giu, "$1beta")
      .replace(/(^|[^\p{L}])дакар\p{L}*/giu, "$1dakar")
      .replace(/(^|[^\p{L}])мисси(?:я|и|ю|ей)(?!\p{L})/giu, "$1mission")
      .replace(/(^|[^\p{L}])(?:шестидневн\p{L}*|isde|6days)(?!\p{L})/giu, "$16days")
      .replace(/(^|[^\p{L}])(?:хард[-\s]?эндуро|hard\s+enduro)(?!\p{L})/giu, "$1hardenduro")
      .replace(/(^|[^\p{L}])суперэндуро(?!\p{L})/giu, "$1superenduro");
    const tokens = new Set();
    for (const tok of text.match(/[a-zа-я0-9]+/g) || []) {
      if (STORY_STOPWORDS.has(tok) || (tok.length === 1 && !/^\d$/.test(tok))) continue;
      let stem = tok;
      if (tok.length >= 5 && /^[а-я]+$/.test(tok)) {
        const cut = tok.replace(RU_SUFFIX_RE, "");
        if (cut.length >= 4) stem = cut;
      }
      if (stem && !STORY_STOPWORDS.has(stem)) tokens.add(stem);
    }
    return tokens;
  }

  function isDuplicateNewsStory(itemA, itemB, maxDays = 5) {
    if (!itemA || !itemB) return false;
    const normTitle = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
    const ta = normTitle(itemA.title), tb = normTitle(itemB.title);
    if (!ta || !tb) return false;
    if (ta === tb) return true;
    const tsA = Date.parse(itemA.publishedIso || itemA.publishedAt || "");
    const tsB = Date.parse(itemB.publishedIso || itemB.publishedAt || "");
    if (!Number.isFinite(tsA) || !Number.isFinite(tsB)) return false;
    if (Math.abs(tsA - tsB) > maxDays * 86400 * 1000) return false;
    const setA = extractNewsStoryTokens(itemA.title);
    const setB = extractNewsStoryTokens(itemB.title);
    if (setA.size < 3 || setB.size < 3) return false;
    let common = 0, strong = 0;
    for (const tok of setA) {
      if (setB.has(tok)) {
        common++;
        if (!YEAR_TOKENS.has(tok)) strong++;
      }
    }
    if (strong < 3) return false;
    const union = setA.size + setB.size - common;
    const minSize = Math.min(setA.size, setB.size);
    const jaccard = union ? common / union : 0;
    const overlap = minSize ? common / minSize : 0;
    return jaccard >= 0.35 || overlap >= 0.55 || (strong >= 4 && overlap >= 0.45);
  }

  function applyNewsTextOverrides(item, glossary) {
    const title = glossary?.titleOverrides[item.id];
    const summary = glossary?.summaryOverrides[item.id];
    let changed = false;
    if (title && title !== item.title) {
      item.title = title;
      changed = true;
    } else if (typeof sanitizeNewsRuText === "function" && item.title && !item.editorial) {
      const ctx = Array.isArray(item.summary) ? item.summary.join(" ") : "";
      const nextTitle = sanitizeNewsRuText(item.title, ctx, true);
      if (nextTitle && nextTitle !== item.title) {
        item.title = nextTitle;
        changed = true;
      }
    }
    if (summary) {
      if (item.summary?.length !== 1 || item.summary[0] !== summary) {
        item.summary = [summary];
        changed = true;
      }
      if (!Array.isArray(item.fullText) || item.fullText.length < 2) {
        if (item.fullText?.length !== 1 || item.fullText[0] !== summary) {
          item.fullText = [summary];
          changed = true;
        }
      }
    } else if (typeof sanitizeNewsRuText === "function" && !item.editorial) {
      const ctx = String(item.title || "");
      for (const field of ["summary", "fullText"]) {
        if (!Array.isArray(item[field])) continue;
        const next = item[field].map((p) => sanitizeNewsRuText(p, ctx));
        if (next.some((p, i) => p !== item[field][i])) {
          item[field] = next;
          changed = true;
        }
      }
    }
    return changed;
  }

  function isMotorcycleNews(context, glossary) {
    return glossary.motorcycleContext.test(context) && !glossary.bicycleContext.test(context);
  }

  function matchNewsWordCase(word, replacement) {
    if (!word || !replacement) return replacement || "";
    if (word === word.toUpperCase()) return replacement.toUpperCase();
    if (word[0] === word[0].toUpperCase()) return replacement[0].toUpperCase() + replacement.slice(1);
    return replacement;
  }

  function prepareMotoTranslation(text, context, glossary, language) {
    if (!isMotorcycleNews(context + " " + text, glossary)) return text;
    const knownTerms = glossary.replacements.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);
    const nouns = glossary.bikeTranslations[language] || glossary.bikeTranslations.en;
    return knownTerms.replace(glossary.bikeWord, (word, plural) => matchNewsWordCase(word, nouns[plural ? 1 : 0]));
  }

  async function translateMotoNews(text, context, glossary, language) {
    const prepared = prepareMotoTranslation(text, context, glossary, language);
    const req = typeof protectMotoTerms === "function" ? protectMotoTerms(prepared, context, glossary) : { text: prepared, placeholders: [] };
    const rawTranslated = await translateFeedText(req.text, language);
    const translated = typeof restoreMotoTerms === "function" ? restoreMotoTerms(rawTranslated, req.placeholders) : rawTranslated;
    let out = translated;
    if (text.search(glossary.bikeWord) !== -1 && isMotorcycleNews(context + " " + text, glossary)) {
      out = translated.replace(glossary.russianBicycleWord, (word, adjective, ending = "") => {
        const replacement = adjective ? "мотоциклет" + adjective.toLowerCase() : "мотоцикл" + ending.toLowerCase();
        return matchNewsWordCase(word, replacement);
      });
    }
    return typeof sanitizeNewsRuText === "function" ? sanitizeNewsRuText(out, context + " " + text) : out;
  }

  async function translateFeedText(text, language) {
    if (!text || CYRILLIC_RE.test(text)) return text;
    if (typeof window === "object" && /^https?:$/i.test(String(window?.location?.protocol || "")) && globalThis.ENDURO_ALLOW_BROWSER_TRANSLATE !== true) {
      throw new Error("Russian translation unavailable");
    }
    const endpoint = new URL("https://translate.googleapis.com/translate_a/single");
    endpoint.search = new URLSearchParams({ client: "gtx", sl: "auto", tl: "ru", dt: "t", q: text });
    try {
      const [parts] = await getNewsJson(endpoint);
      const translated = parts.map((part) => part[0] || "").join("").trim();
      if (CYRILLIC_RE.test(translated)) return translated;
    } catch (_) {
      // Try the backup when the primary service is unavailable.
    }
    const backup = new URL("https://api.mymemory.translated.net/get");
    const shortText = new TextDecoder().decode(new TextEncoder().encode(text).slice(0, 475)).replace(/\uFFFD$/, "");
    backup.search = new URLSearchParams({ langpair: language + "|ru", q: shortText });
    const data = await getNewsJson(backup);
    if (Number(data?.responseStatus) !== 200) throw new Error("Russian translation unavailable");
    return feedText(data.responseData?.translatedText);
  }

  return {
    loadMotoGlossary, applyNewsTextOverrides, translateMotoNews,
    protectMotoTerms, restoreMotoTerms, normalizeNewsCapsTitle, sanitizeNewsRuText,
    extractNewsStoryTokens, isDuplicateNewsStory
  };
};
