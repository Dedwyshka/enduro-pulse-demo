const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const app = require("./helpers/modules.cjs")("routing", "controls");

function functionSource(name) {
  const match = app.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
  assert.ok(match, name);
  return match[0];
}

test("Диплинк «Мой выезд» передаёт фильтры, выделяет пункт меню и возвращается на главную", () => {
  const nav = ["home", "ride"].map(key => ({
    dataset: { nav: key }, attrs: {}, classList: { toggle() {} },
    setAttribute(k,v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; }
  }));
  const rentals = [{id:"r1"}], events = [{id:"e1"}];
  const homeMount = {};
  const rootNode = {
    innerHTML: "other", focused: false,
    focus() { this.focused = true; },
    querySelector(selector) { return selector === "#homeRidePlanner" ? homeMount : null; }
  };
  let passedPlanner, mountedHome;
  const noOp = () => {};
  const sandbox = vm.createContext({
    state: {activeTab:"home", modal:{}}, URLSearchParams, viewRoot:rootNode,
    DATA:{rentals,events},
    window:{
      location:{hash:"#/ride?region=west&bike=rent&day=2026-12-19&budget=9000"},
      scrollTo:noOp,
      EnduroRidePlanner:{render(container,options){passedPlanner={container,...options};}},
      EnduroRideHome:{render(container,options){mountedHome={container,...options};}}
    },
    document:{querySelectorAll:() => nav},
    club:{merge:noOp,mount:noOp},
    hideBikeTooltip:noOp, closeWishlistPopover:noOp, toggleNotifDropdown:noOp,
    toggleLkPanel:noOp, closeGlobalSearchDropdown:noOp, destroyYandexMap:noOp,
    enhanceCustomSelects:noOp, ensureCatalog:noOp, renderHomeView:() => "<div id='homeRidePlanner'></div>"
  });
  sandbox.state.wishlist = [];
  vm.runInContext(["syncFromHash","syncNavActiveState","renderActiveView"].map(functionSource).join("\n")+"\nsyncFromHash();",sandbox);
  assert.equal(sandbox.state.activeTab,"ride");
  assert.equal(nav[1].attrs["aria-current"],"page");
  assert.equal(passedPlanner.container,rootNode);
  assert.equal(passedPlanner.rentals,rentals);
  assert.equal(passedPlanner.events,events);
  assert.equal(passedPlanner.search.get("region"),"west");
  assert.equal(passedPlanner.search.get("bike"),"rent");
  assert.equal(passedPlanner.search.get("day"),"2026-12-19");
  assert.equal(passedPlanner.search.get("budget"),"9000");
  assert.ok(rootNode.focused);
  sandbox.window.location.hash = "#/home";
  vm.runInContext("syncFromHash();",sandbox);
  assert.equal(sandbox.state.activeTab,"home");
  assert.equal(sandbox.state.rideSearch,"");
  assert.equal(nav[0].attrs["aria-current"],"page");
  assert.equal(mountedHome.container,homeMount);
});

test("Новый раздел есть в меню, его модули грузятся до app.js", () => {
  const index = read("index.html");
  assert.match(index, /data-nav="ride"[^>]*>Мой выезд/);
  const appAt = index.indexOf('src="./app.js');
  assert.ok(appAt > 0);
  for (const asset of ["ride-planner-home.js","ride-planner.js"]) {
    const indexAt = index.indexOf('src="./assets/'+asset);
    assert.ok(indexAt > 0 && indexAt < appAt, asset);
  }
  assert.match(app, /select:not\(\.cselect-native\):not\(\[data-ride-native\]\)/);
});
