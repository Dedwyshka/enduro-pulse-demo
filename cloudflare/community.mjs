import "../assets/deployment.js";
import { edit } from "./editor.mjs";
import { fail, resolveDeployment, sha256Hex } from "./lib/http.mjs";
import { createRateLimiter, initRidersSchema } from "./lib/riders-schema.mjs";
import {
  handleAccountAuth,
  handleAccountSecurity,
  handleAdminControl,
  handleTelegramAuth,
} from "./lib/riders-auth.mjs";
import { handleModeration } from "./lib/riders-moderation.mjs";
import {
  handleCommunityRead,
  handleForumWrite,
  handleNewsLikes,
} from "./lib/riders-forum.mjs";
import { handleProfileSync } from "./lib/riders-profile-sync.mjs";

export class Riders {
  constructor(state, env) {
    this.state = state;
    this.secret = env.RIDER_PEPPER || env.ADMIN_SESSION_SECRET;
    this.owner = env.ADMIN_USERNAME;
    const pause = Number(env.FORUM_POST_PAUSE_SECONDS ?? 60);
    this.postPause = (Number.isInteger(pause) && pause >= 0 && pause <= 86400 ? pause : 60) * 1000;
    this.telegram = env.TELEGRAM_CLIENT_ID && env.TELEGRAM_CLIENT_SECRET && this.secret
      ? {
        client: String(env.TELEGRAM_CLIENT_ID),
        secret: env.TELEGRAM_CLIENT_SECRET,
        redirect: resolveDeployment(env).site + "/",
      }
      : null;
    const sql = state.storage.sql;
    this.query = (q, ...args) => Array.from(sql.exec(q, ...args));
    initRidersSchema(sql);
  }

  async fetch(request) {
    let payload;
    try { payload = await request.json(); } catch { return fail("Некорректный запрос.", 400); }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return fail("Некорректный запрос.", 400);
    const { action, token, admin, ip, moderator, adminControl } = payload;
    const data = payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) ? payload.data : {};
    const q = this.query;
    const now = Date.now();
    const session = await sha256Hex(token || "");
    const actor = admin
      ? { nick: this.owner, created: null, uid: 0 }
      : q("SELECT nick,created,id AS uid FROM riders JOIN sessions ON uid=id WHERE token=? AND expires>?", session, now)[0];
    const me = actor && { nick: actor.nick, created: actor.created };
    const limited = createRateLimiter(q, now);

    if (adminControl) {
      return handleAdminControl({ q, now, session, limited, adminControl, data, ip });
    }
    if (action === "newsStats" || action === "newsLike") {
      return handleNewsLikes({ action, data, actor, ip, q, limited });
    }
    if (action === "prefsGet" || action === "prefsSave") {
      return handleProfileSync({ action, data, actor, me, admin: Boolean(admin), now, q, limited });
    }
    if (action === "telegramBegin" || action === "telegramFinish") {
      return handleTelegramAuth({
        action,
        data,
        actor,
        admin,
        ip,
        now,
        session,
        q,
        storage: this.state.storage,
        telegram: this.telegram,
        limited,
      });
    }
    if (action === "logout" || ["register", "login", "recover"].includes(action)) {
      return handleAccountAuth({
        action,
        data,
        ip,
        now,
        session,
        q,
        storage: this.state.storage,
        secret: this.secret,
        owner: this.owner,
        limited,
      });
    }
    if (action === "editor") {
      if (!admin) return fail("Только для владельца.", 403);
      return edit(q, this.state.storage, data, this.owner);
    }
    if (action === "revision" || action === "load") {
      return handleCommunityRead({ action, data, me, ip, q, telegram: this.telegram, limited });
    }
    if (action === "reports" || action === "resolve") {
      return handleModeration({
        action,
        data,
        moderator,
        now,
        q,
        storage: this.state.storage,
        owner: this.owner,
      });
    }

    const asMatches = Boolean(
      me && (admin
        ? (!data.as || String(data.as).trim().toLowerCase() === String(me.nick || "").trim().toLowerCase())
        : data.as === me.nick),
    );
    if (!asMatches) return fail("Сессия изменилась. Обнови страницу и войди снова.", 401);
    if (limited("write:" + me.nick, 70)) return fail("Слишком много действий, попробуй позже.", 429);

    const securityResult = await handleAccountSecurity({
      action,
      data,
      actor,
      me,
      admin,
      session,
      q,
      secret: this.secret,
      limited,
    });
    if (securityResult) return securityResult;

    return handleForumWrite({
      action,
      data,
      me,
      now,
      q,
      storage: this.state.storage,
      postPause: this.postPause,
    });
  }
}
