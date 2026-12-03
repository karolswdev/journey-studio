// Optional: mirror a review thread to a GitHub issue through the `gh` CLI, and keep open/closed in step.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";

const BRANCH = "journey-studio-evidence";

export function createGitHub(config, { reviews, renderEvidence, log = () => {} }) {
  const settings = config.review?.github;
  const repo = settings?.repo;
  let available = null;

  const gh = (args, input) =>
    new Promise((resolve, reject) => {
      const child = execFile("gh", args, { timeout: 30000, maxBuffer: 16 * 1024 * 1024, env: process.env }, (error, stdout, stderr) => {
        if (error) reject(Object.assign(new Error((stderr || error.message).trim().split("\n")[0]), { missing: error.code === "ENOENT" }));
        else resolve(stdout);
      });
      if (input !== undefined) child.stdin.end(input);
    });

  async function status() {
    if (!repo) return { enabled: false, reason: "No repository is configured." };
    if (available === null) {
      try {
        await gh(["auth", "status"]);
        available = { enabled: true, repo };
      } catch (error) {
        available = { enabled: false, repo, reason: error.missing ? "The GitHub CLI (gh) is not installed." : "The GitHub CLI is not signed in. Run: gh auth login" };
      }
    }
    return available;
  }

  async function uploadEvidence(thread) {
    const png = await renderEvidence(thread).catch(() => null);
    if (!png) return null;
    try {
      await gh(["api", `repos/${repo}/branches/${BRANCH}`]);
    } catch {
      const info = JSON.parse(await gh(["api", `repos/${repo}`]));
      const base = JSON.parse(await gh(["api", `repos/${repo}/git/ref/heads/${info.default_branch}`]));
      await gh(["api", "-X", "POST", `repos/${repo}/git/refs`, "-f", `ref=refs/heads/${BRANCH}`, "-f", `sha=${base.object.sha}`]);
    }
    const file = `journey-studio/${thread.id}-${Date.now()}.jpg`;
    await gh(["api", "-X", "PUT", `repos/${repo}/contents/${file}`, "--input", "-"], JSON.stringify({ message: `Evidence for review #${thread.n}`, branch: BRANCH, content: png.toString("base64") }));
    return `https://github.com/${repo}/blob/${BRANCH}/${file}?raw=true`;
  }

  function body(thread, image) {
    const origin = (config.review?.origin ?? "").replace(/\/$/, "");
    const link = origin ? (thread.page ? `${origin}/screens?p=${encodeURIComponent(thread.page)}&thread=${thread.id}` : `${origin}/j/${thread.journey}?thread=${thread.id}`) : null;
    const where = thread.page ? [thread.stepTitle, thread.who].filter(Boolean).join(" · ") : thread.stepIndex === null ? "Starting screen" : `Step ${thread.stepIndex + 1}: ${thread.stepTitle}`;
    return [
      `<!-- journey-studio:${thread.id} -->`,
      thread.body,
      "",
      image ? `![What ${thread.author} saw](${image})` : "",
      "",
      "| | |",
      "|---|---|",
      thread.page ? `| Screen | \`${thread.page}\` — ${thread.journeyName} |` : `| Journey | \`${thread.journey}\` — ${thread.journeyName} |`,
      `| Where | ${where} |`,
      thread.url ? `| Address | \`${thread.url}\` |` : "",
      `| Viewport | ${thread.viewport} |`,
      thread.runN ? `| Run | #${thread.runN} |` : "",
      thread.expected ? `| Expected | ${thread.expected.replace(/\n/g, "<br>")} |` : "",
      `| Reported by | ${thread.author} |`,
      "",
      `Reproduce: \`npx journey-studio run ${thread.journey}\``,
      link ? `\nOpen in Journey Studio: ${link}` : "",
    ]
      .filter((l) => l !== "")
      .join("\n");
  }

  return {
    status,
    async send(thread, actor) {
      const s = await status();
      if (!s.enabled) throw Object.assign(new Error(s.reason), { status: 400 });
      if (thread.github?.number) return thread;
      const image = await uploadEvidence(thread).catch((e) => (log("Evidence upload failed: " + e.message), null));
      const title = `[${thread.kind === "bug" ? "Bug" : thread.kind === "question" ? "Question" : "Design"}] ${thread.journeyName}: ${thread.body.split("\n")[0].slice(0, 90)}`;
      const args = ["issue", "create", "--repo", repo, "--title", title, "--body-file", "-"];
      for (const l of settings.labels ?? []) args.push("--label", l);
      const out = await gh(args, body(thread, image));
      const url = out.trim().split("\n").pop();
      const number = Number(/\/issues\/(\d+)/.exec(url)?.[1]);
      if (!number) throw new Error("GitHub did not return an issue link.");
      return reviews.linkIssue(thread.id, { number, url, state: "open", syncedAt: Date.now() }, actor);
    },
    /** A local resolve/reopen closes or reopens the issue. */
    async push(thread) {
      if (!thread.github?.number || !(await status()).enabled) return;
      const want = thread.status === "resolved" ? "closed" : "open";
      if (thread.github.state === want) return;
      try {
        await gh(["issue", want === "closed" ? "close" : "reopen", String(thread.github.number), "--repo", repo]);
        await reviews.linkIssue(thread.id, { state: want, syncedAt: Date.now() });
      } catch (error) {
        log(`Could not update issue #${thread.github.number}: ${error.message}`);
      }
    },
    /** A close/reopen on GitHub resolves or reopens the thread. */
    async pull() {
      if (!(await status()).enabled) return;
      for (const thread of await reviews.list()) {
        if (!thread.github?.number) continue;
        try {
          const issue = JSON.parse(await gh(["issue", "view", String(thread.github.number), "--repo", repo, "--json", "state"]));
          const state = issue.state === "CLOSED" ? "closed" : "open";
          if (state === thread.github.state) continue;
          await reviews.linkIssue(thread.id, { state, syncedAt: Date.now() });
          await reviews.setStatus({ id: "github", name: "GitHub" }, thread.id, state === "closed" ? "resolved" : "open", "github");
        } catch (error) {
          log(`Could not read issue #${thread.github.number}: ${error.message}`);
        }
      }
    },
    writeEvidence: async (thread, file) => fs.writeFile(file, await renderEvidence(thread)),
  };
}
