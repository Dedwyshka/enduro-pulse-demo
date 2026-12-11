const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8").replace(/\r\n/g, "\n");
const rules = JSON.parse(fs.readFileSync(path.join(root, "assets/news-glossary.json"), "utf8"));

function appFunction(name) {
  const match = app.match(new RegExp("^  (?:async )?function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
  assert.ok(match, "Missing " + name);
  return match[0];
}

async function setup(translated = "") {
  const inputs = [];
  const pipeline = vm.runInNewContext([
    "let motoGlossaryPromise;",
    ...["loadMotoGlossary", "isMotorcycleNews", "matchNewsWordCase", "prepareMotoTranslation", "translateMotoNews"].map(appFunction),
    "({ loadMotoGlossary, prepareMotoTranslation, translateMotoNews });",
  ].join("\n"), {
    getNewsJson: async () => rules,
    translateFeedText: async (value, language) => {
      inputs.push([value, language]);
      return translated;
    },
  });
  return { ...pipeline, glossary: await pipeline.loadMotoGlossary(), inputs };
}

test("unqualified bike terms expand only in motorcycle news, including German", async () => {
  const { glossary, prepareMotoTranslation } = await setup();
  assert.equal(prepareMotoTranslation("The bike and both bikes", "SuperEnduro", glossary, "en"),
    "The motorcycle and both motorcycles");
  assert.equal(prepareMotoTranslation("Welche Bikes starten?", "Hard Enduro", glossary, "de"),
    "Welche Motorräder starten?");
  assert.equal(prepareMotoTranslation("New bikes for mountain biking", "Mountain biking", glossary, "en"),
    "New bikes for mountain biking");
  assert.equal(prepareMotoTranslation("Two bikes", "Enduro motorcycles and bicycles", glossary, "en"), "Two bikes");
  assert.equal(prepareMotoTranslation("Two bikes", "Enduro World Series", glossary, "en"), "Two bikes");
  assert.equal(prepareMotoTranslation("Enduro bikes on the start line", "", glossary, "en"),
    "Enduro bikes on the start line");
  assert.equal(prepareMotoTranslation("Dirt Bike Magazine tests a bike", "Hard Enduro", glossary, "en"),
    "Dirt Bike Magazine tests a motorcycle");
});

test("Russian output is verified against the original context and keeps the grammatical form", async () => {
  const original = "The bikes and the bike";
  const translated = "Велосипеды, ВЕЛОСИПЕД и велосипедная трасса. С велосипедом.";
  const { glossary, translateMotoNews, inputs } = await setup(translated);
  assert.equal(await translateMotoNews(original, "Hard Enduro", glossary, "en"),
    "Мотоциклы, МОТОЦИКЛ и мотоциклетная трасса. С мотоциклом.");
  assert.deepEqual(inputs[0], ["The motorcycles and the motorcycle","en"]);
  assert.equal(await translateMotoNews(original, "Enduro and mountain biking", glossary, "en"), translated);
  assert.equal(await translateMotoNews(original, "Bike racing", glossary, "en"), translated);
  assert.equal(await translateMotoNews("The starting grid", "Hard Enduro", glossary, "en"), translated);
});
