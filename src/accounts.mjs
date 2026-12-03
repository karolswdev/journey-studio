// Who is using the Studio. "local": you, straight from git. "team": personal keys with roles.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const ROLES = ["viewer", "reviewer", "maintainer", "admin"];
export const can = (account, role) => !!account && ROLES.indexOf(account.role) >= ROLES.indexOf(role);

export class Forbidden extends Error {
  constructor(message, status = 403) {
    super(message);
    this.status = status;
  }
}

const hash = (s) => createHash("sha256").update(s).digest("hex");
const newKey = () => "js_" + randomBytes(24).toString("base64url");

export function createAccounts(config) {
  const team = config.review?.access === "team";
  // People and their sessions are kept with the threads: on a served Studio that is a folder that outlives the pictures.
  const dir = config.statePath ?? config.dataPath;
  const file = path.join(dir, "accounts.json");
  let data = null;
  let readAt = -1;
  let writing = Promise.resolve();
  let localUser = null;

  /** Read again whenever the file has changed, so a person added from the command line is known without a restart. */
  async function load() {
    const at = await fs.stat(file).then((s) => s.mtimeMs, () => 0);
    if (data && at === readAt) return data;
    await writing;
    try {
      data = JSON.parse(await fs.readFile(file, "utf8"));
    } catch {
      data = { accounts: [], sessions: {} };
    }
    readAt = at;
    return data;
  }
  /** One write at a time: two people signing in at once must not leave half a file. */
  function persist() {
    const text = JSON.stringify(data, null, 1);
    writing = writing.catch(() => {}).then(async () => {
      await fs.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, text, { mode: 0o600 });
      await fs.rename(tmp, file);
      readAt = await fs.stat(file).then((s) => s.mtimeMs, () => 0);
    });
    return writing;
  }
  const pub = (a) => a && { id: a.id, name: a.name, role: a.role, enabled: a.enabled !== false, createdAt: a.createdAt };

  function local() {
    if (!localUser) {
      let name = "";
      try {
        name = execFileSync("git", ["config", "user.name"], { cwd: config.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      } catch {}
      localUser = { id: "local", name: name || os.userInfo().username || "You", role: "admin", enabled: true };
    }
    return localUser;
  }

  return {
    team,
    /** In team mode, the first start creates an admin and returns the key once so it can be printed. */
    async bootstrap() {
      if (!team) return null;
      await load();
      if (data.accounts.length) return null;
      const key = newKey();
      data.accounts.push({ id: randomBytes(5).toString("hex"), name: local().name, role: "admin", keyHash: hash(key), enabled: true, createdAt: Date.now() });
      await persist();
      return { name: local().name, key };
    },
    async fromRequest(req) {
      if (!team) return local();
      await load();
      const header = req.headers["x-studio-key"];
      if (typeof header === "string") {
        const a = data.accounts.find((x) => x.keyHash === hash(header) && x.enabled !== false);
        return a ? pub(a) : null;
      }
      const token = /(?:^|;\s*)js_session=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
      if (!token) return null;
      const s = data.sessions[hash(token)];
      if (!s || s.expires < Date.now()) return null;
      const a = data.accounts.find((x) => x.id === s.account && x.enabled !== false);
      return a ? pub(a) : null;
    },
    async login(key) {
      await load();
      const a = data.accounts.find((x) => x.keyHash === hash(String(key ?? "").trim()) && x.enabled !== false);
      if (!a) throw new Forbidden("That key is not recognised.", 401);
      const token = randomBytes(32).toString("base64url");
      const now = Date.now();
      for (const [k, s] of Object.entries(data.sessions)) if (s.expires < now) delete data.sessions[k];
      data.sessions[hash(token)] = { account: a.id, expires: now + 30 * 864e5 };
      await persist();
      return { account: pub(a), token };
    },
    async logout(req) {
      await load();
      const token = /(?:^|;\s*)js_session=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
      if (token) delete data.sessions[hash(token)];
      await persist();
    },
    file,
    async list() {
      if (!team) return [local()];
      return (await load()).accounts.map(pub);
    },
    async invite(name, role) {
      await load();
      if (!ROLES.includes(role)) throw new Forbidden("Unknown role.", 400);
      if (!String(name ?? "").trim()) throw new Forbidden("Enter a name.", 400);
      const key = newKey();
      const account = { id: randomBytes(5).toString("hex"), name: String(name).trim().slice(0, 80), role, keyHash: hash(key), enabled: true, createdAt: Date.now() };
      data.accounts.push(account);
      await persist();
      return { account: pub(account), key };
    },
    async update(actor, id, change) {
      await load();
      const a = data.accounts.find((x) => x.id === id);
      if (!a) throw new Forbidden("No such person.", 404);
      if (a.id === actor.id && (change.enabled === false || (change.role && change.role !== "admin")))
        throw new Forbidden("You can't remove your own admin access.", 400);
      let key;
      if (change.role) {
        if (!ROLES.includes(change.role)) throw new Forbidden("Unknown role.", 400);
        a.role = change.role;
      }
      if (typeof change.enabled === "boolean") a.enabled = change.enabled;
      if (change.rotate) {
        key = newKey();
        a.keyHash = hash(key);
      }
      if (change.rotate || change.enabled === false) for (const [k, s] of Object.entries(data.sessions)) if (s.account === a.id) delete data.sessions[k];
      await persist();
      return { account: pub(a), key };
    },
  };
}
