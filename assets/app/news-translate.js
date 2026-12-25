"use strict";
globalThis.EnduroModules.newsTranslate = function createNewsTranslate({
    CYRILLIC_RE, feedText, getNewsJson
  }) {
  let motoGlossaryPromise;

  function loadMotoGlossary() {
    if (!motoGlossaryPromise) {
      motoGlossaryPromise = getNewsJson("./assets/news-glossary.json?v=20261211-bike-context").then((rules) => ({
        titleOverrides: rules.titleOverrides || {},
        summaryOverrides: rules.summaryOverrides || {},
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

  function applyNewsTextOverrides(item, glossary) {
    const title = glossary?.titleOverrides[item.id];
    const summary = glossary?.summaryOverrides[item.id];
    let changed = false;
    if (title && title !== item.title) {
      item.title = title;
      changed = true;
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
    const translated = await translateFeedText(prepareMotoTranslation(text, context, glossary, language), language);
    if (text.search(glossary.bikeWord) === -1 || !isMotorcycleNews(context + " " + text, glossary)) return translated;
    return translated.replace(glossary.russianBicycleWord, (word, adjective, ending = "") => {
      const replacement = adjective ? "мотоциклет" + adjective.toLowerCase() : "мотоцикл" + ending.toLowerCase();
      return matchNewsWordCase(word, replacement);
    });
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

  return { loadMotoGlossary, applyNewsTextOverrides, translateMotoNews };
};
