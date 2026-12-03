// Is this the same product it was last time?
//
// A journey's result depends on three things: the journey, the scenario it begins in, and the product itself. The first
// two are files the Studio reads. This is the third: one short mark of the product's checkout, the commit it is on plus
// every change not yet committed, so that "nothing changed" can be known and work already done need not be done again.
//
// By default the mark is taken from git, for the repository the project lives in, leaving out the journeys and the
// Studio's own pictures (those are accounted for separately). A project can narrow it to the folders that make the
// product (`revision: { paths: ["app", "api"] }`), say it some other way (`revision: () => process.env.BUILD_ID`, or a
// command that prints it), or switch reuse off (`revision: false`). With no git and nothing said, there is no mark, and
// nothing is ever reused.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";

const sh = (cwd, args, input) =>
  new Promise((resolve) => {
    const child = execFile("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout));
    if (input !== undefined) child.stdin.end(input);
  });
const short = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

let last = { at: 0, key: "", mark: null };

export async function revisionOf(config) {
  const how = config.revision;
  if (how === false) return null;
  if (typeof how === "function") return String((await how()) ?? "") || null;
  if (typeof how === "string")
    return new Promise((resolve) => execFile(how, { cwd: config.root, shell: true }, (error, stdout) => resolve(error ? null : stdout.trim() || null)));
  // Asked many times in a row during one command; the checkout does not change between two journeys of a run.
  if (last.key === config.root && Date.now() - last.at < 1500) return last.mark;
  const top = (await sh(config.root, ["rev-parse", "--show-toplevel"]))?.trim();
  const head = (await sh(config.root, ["rev-parse", "HEAD"]))?.trim();
  let mark = null;
  if (top && head) {
    // Through any links on the way (a temporary folder is often one), or a folder inside the repository looks outside it.
    const real = (p) => {
      try {
        return realpathSync(p);
      } catch {
        return p;
      }
    };
    const own = [config.journeysPath, config.dataPath].filter(Boolean).map((p) => path.relative(real(top), real(p))).filter((p) => p && !p.startsWith(".."));
    const spec = [...(how?.paths?.length ? how.paths.map((p) => path.relative(real(top), real(path.resolve(config.root, p))) || ".") : ["."]), ...own.map((p) => `:(exclude)${p}`)];
    const changed = (await sh(top, ["diff", "HEAD", "--binary", "--", ...spec])) ?? "";
    const fresh = ((await sh(top, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...spec])) ?? "").split("\0").filter(Boolean);
    // A file git has never seen is told apart by its contents, not only by its name.
    const hashes = fresh.length ? (await sh(top, ["hash-object", "--stdin-paths"], fresh.join("\n"))) ?? "" : "";
    mark = `${head.slice(0, 10)}${changed || fresh.length ? "+" + short(changed + "\0" + fresh.join("\n") + "\0" + hashes) : ""}`;
  }
  last = { at: Date.now(), key: config.root, mark };
  return mark;
}

/**
 * One mark for a run: the same journey, in the same scenario, at the same size, on the same product, gives the same mark.
 * `extras` is what else a run was asked for that changes what it proves (a colour scheme, a film); left out, the mark is
 * the one a run without them always had.
 */
export const fingerprintOf = (revision, journey, startStamp, viewport, extras) => (revision ? short(JSON.stringify(extras ? [revision, journey, startStamp, viewport, extras] : [revision, journey, startStamp, viewport])) : null);
