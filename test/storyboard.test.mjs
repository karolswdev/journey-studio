// The storyboard: a run stores a map of each picture, and pointing at a picture changes the journey.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../src/runner.mjs";
import { createStudio } from "../src/server.mjs";
import { demoApp, project } from "./helpers.mjs";

const PORT = 4414;
const UI = fileURLToPath(new URL("../dist/ui/index.html", import.meta.url));
let stopApp, p, studio, base, browser;

before(async () => {
  stopApp = await demoApp(PORT);
  p = await project(PORT);
  p.config.viewports = {
    ...p.config.viewports,
    landscape: { label: "Landscape phone", width: 844, height: 390, mobile: true, deviceScaleFactor: 2 },
    native: { label: "iOS simulator", platform: "ios" },
  };
  studio = await createStudio(p.config);
  base = `http://127.0.0.1:${await studio.listen(0, "127.0.0.1")}`;
  browser = await launchBrowser(p.config, p.pw);
});
after(async () => {
  await browser?.close();
  await studio?.close();
  stopApp?.();
  await p?.remove();
});

const api = async (route, init) => {
  const r = await fetch(base + "/api" + route, { ...init, headers: { "content-type": "application/json" }, body: init?.body ? JSON.stringify(init.body) : undefined });
  const body = await r.json();
  assert.ok(r.ok, `${route}: ${body.error}`);
  return body;
};
/** Starts a run and waits until it is saved. With no id, waits for the next run that is not `after`. */
async function finished(id, after) {
  for (let i = 0; i < 160; i++) {
    const { runs, active } = await api(`/runs?journey=${encodeURIComponent(id)}`);
    if (!active.length && runs[0] && runs[0].id !== after) return runs[0];
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail("the run did not finish");
}
const run = async (id) => {
  const before = (await api(`/runs?journey=${encodeURIComponent(id)}`)).runs[0]?.id;
  await api("/runs", { method: "POST", body: { journey: id } });
  return finished(id, before);
};

test("a run maps every picture: controls with a way to find them again, readable phrases, and no secrets", async () => {
  assert.equal((await run("sign-in")).status, "passed");
  const { shots } = await api("/journey?id=sign-in");
  const maps = await api("/journey/elements?id=sign-in");
  assert.equal(maps.start.at, shots.start.at, "a map belongs to the capture it was taken with");
  const email = maps.start.act.find((a) => a.name === "Email");
  assert.ok(email?.editable && email.locators.length, "the email field can be typed into from the picture");
  assert.deepEqual(email.locators[0], { label: "Email" });
  const button = maps.start.act.find((a) => a.role === "button" && a.name === "Sign in");
  assert.deepEqual(button.locators[0], { role: "button", name: "Sign in" });
  for (const a of maps.start.act) assert.ok(a.box.w > 0 && a.box.x >= 0 && a.box.x <= 1, "boxes are fractions of the screen");

  // After signing in the page greets the shopper by name: stored as the named value, not this run's text.
  const last = maps.steps["8642d21c"];
  assert.ok(last.see.some((s) => s.text === "Shopping list"));
  assert.ok(last.see.some((s) => s.text.includes("{{user.name}}")), "text from a named value is stored as the name");
  const filled = maps.steps.d464a25b;
  const text = JSON.stringify(maps);
  assert.ok(!/pw-[a-z0-9]{4,}/.test(text), "the password never reaches a map");
  assert.equal(filled.act.find((a) => a.name === "Password").value, null);
  assert.equal(filled.act.find((a) => a.name === "Email").value, "{{user.email}}");

  const { journeys } = await api("/journeys");
  const summary = journeys.find((j) => j.id === "sign-in");
  assert.equal(summary.frames.length, 4, "the library gets the start and one picture per step, in order");
  assert.ok(summary.screens.length >= 1);
});

test("a change that only adds to a journey carries on in the browser the last run left open", async () => {
  const id = "sign-in";
  const quick = async () => {
    const before = (await api(`/runs?journey=${id}`)).runs[0]?.id;
    await api("/runs", { method: "POST", body: { journey: id, quick: true } });
    return api(`/run?id=${(await finished(id, before)).id}`).then((r) => r.run);
  };
  const save = async (change) => {
    const { journey } = await api(`/journey?id=${id}`);
    change(journey);
    await api(`/journey?id=${id}`, { method: "PUT", body: { journey } });
  };
  const cold = await run(id);
  assert.equal(cold.resumedFrom, undefined, "a plain run always starts from nothing");

  await save((j) => j.steps.at(-1).expect.push({ type: "text", text: "Shopping list" }));
  const added = await quick();
  assert.equal(added.status, "passed");
  assert.equal(added.resumedFrom, 3, "a new check on the last step is looked at on the page as it stands");
  assert.deepEqual(added.steps.map((s) => s.status), ["passed", "passed", "passed"]);
  assert.ok(added.steps.every((s) => s.frame), "earlier steps keep their pictures");
  assert.ok(added.durationMs < cold.durationMs, `continuing (${added.durationMs} ms) is quicker than starting over (${cold.durationMs} ms)`);
  const maps = await api(`/journey/elements?id=${id}`);
  const { shots } = await api(`/journey?id=${id}`);
  assert.equal(maps.steps.bd6e23e8?.at, shots.steps.bd6e23e8.at, "pictures that were carried over stay clickable");

  await save((j) => j.steps.push({ action: "expect", expect: [{ type: "text", text: "Signed in as {{user.name}}" }] }));
  const appended = await quick();
  assert.equal(appended.resumedFrom, 3);
  assert.equal(appended.steps.length, 4);
  assert.equal(appended.status, "passed", "named values are still known in the browser that was kept");

  // A check that does not hold is not trusted to a page that has been sitting open: the journey starts over.
  await save((j) => j.steps.at(-1).expect.push({ type: "text", text: "No such thing on the page" }));
  const wrong = await quick();
  assert.equal(wrong.status, "failed");
  assert.equal(wrong.resumedFrom, undefined, "the failure comes from a fresh run");

  // A change earlier in the journey cannot be continued from.
  await save((j) => (j.steps.at(-1).expect.pop(), (j.steps[0].label = "Enter the email")));
  const earlier = await quick();
  assert.equal(earlier.status, "passed");
  assert.equal(earlier.resumedFrom, undefined);
});

test("a journey can be shared as one file that plays it and collects comments, with no secrets inside", async () => {
  await run("sign-in");
  const r = await fetch(`${base}/api/journey/share?id=sign-in`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-disposition"), /sign-in\.journey\.html/);
  const html = await r.text();
  assert.ok(!/pw-[a-z0-9]{4,}/.test(html), "the password is not in the file");
  assert.ok(!/src="http|href="http|<link|fetch\(/.test(html), "the file asks the network for nothing");
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await page.setContent(html);
  const count = (await api("/journey?id=sign-in")).journey.steps.length;
  assert.equal(await page.locator(".card").count(), count + 1);
  // It plays by itself to the end and shows the checks that held.
  await page.waitForFunction((n) => document.querySelector(".play")?.dataset.state === "paused" && document.querySelector(".now .n")?.textContent?.startsWith(n + " of"), count, { timeout: 30000 });
  assert.ok((await page.locator(".now .c .ok").count()) >= 1);
  // A reader pins a comment and copies it out.
  await page.keyboard.press("c");
  await page.locator(".screen").click({ position: { x: 200, y: 150 } });
  await page.locator(".pop input").fill("Dana");
  await page.locator(".pop textarea").fill("Is this the right heading?");
  await page.locator(".pop .btn").click();
  assert.equal(await page.locator(".pin.mine").count(), 1);
  await page.locator("footer .btn.pri").click();
  const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (copied) {
    assert.ok(copied.startsWith("journey-studio-feedback:"));
    const data = JSON.parse(Buffer.from(copied.slice("journey-studio-feedback:".length), "base64").toString("utf8"));
    assert.equal(data.journey, "sign-in");
    assert.equal(data.from, "Dana");
    assert.equal(data.comments[0].body, "Is this the right heading?");
  }
  assert.deepEqual(errors, []);
  await page.close();
});

test("storyboard pictures and marks fit the recorded viewport in the stage and the rail", { skip: !existsSync(UI) && "build the UI first: npm run build" }, async () => {
  const { id, journey } = await studio.store.create({ name: "Capture geometry", journey: {
    viewport: "phone",
    steps: [{ action: "expect", expect: [{ type: "text", text: "Marked content" }] }],
  } });
  const step = journey.steps[0].id;
  const mark = { x: 0.62, y: 0.7, w: 0.2, h: 0.12 };
  const page = await browser.newPage({ viewport: { width: 1800, height: 1250 }, reducedMotion: "reduce" });

  async function recorded(viewport, width, height, latest = false) {
    const buffer = Buffer.from(await page.evaluate(({ width, height, mark }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const paint = canvas.getContext("2d");
      paint.fillStyle = "white";
      paint.fillRect(0, 0, width, height);
      paint.fillStyle = "navy";
      paint.fillRect(mark.x * width, mark.y * height, mark.w * width, mark.h * height);
      return canvas.toDataURL("image/jpeg").split(",")[1];
    }, { width, height, mark }), "base64");
    const run = await studio.runs.begin({ name: journey.name, journey: id, viewport, startedAt: Date.now(), status: "passed" });
    const start = { frame: "start.jpg", url: p.config.baseURL };
    const result = { id: step, status: "passed", frame: "step.jpg", url: p.config.baseURL, box: mark, checks: [{ status: "passed", box: mark }] };
    await studio.runs.saveFrame(run.id, start.frame, buffer);
    await studio.runs.saveFrame(run.id, result.frame, buffer);
    await studio.runs.save({ ...run, start, steps: [result], snapshot: { ...journey, viewport } });
    if (latest) await studio.runs.shots.put(id, viewport, [{ buffer, url: start.url }, { step, buffer, url: result.url, box: mark, checks: [mark] }]);
    return run;
  }

  const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1.5, `${message}: got ${actual}, expected ${expected}`);
  const closeToMark = (rect, picture, message) => {
    near(rect.x - picture.x, mark.x * picture.width, `${message} x`);
    near(rect.y - picture.y, mark.y * picture.height, `${message} y`);
    near(rect.width, mark.w * picture.width, `${message} width`);
    near(rect.height, mark.h * picture.height, `${message} height`);
  };
  const selectRun = async (run) => {
    await page.getByRole("button", { name: "Run history" }).click();
    await page.getByRole("button", { name: new RegExp(`Run #${run.n} · passed`) }).click();
    await page.getByRole("button", { name: "Run history" }).click();
  };
  const pictureFits = async (width, height, maxWidth = Infinity) => {
    await page.waitForFunction(({ width, height }) => {
      const img = document.querySelector(".sb-screen:not(.is-measuring) .sb-world.is-settled .sb-after.is-in");
      return img?.naturalWidth === width && img.naturalHeight === height;
    }, { width, height });
    const { picture, image, device, fit, dock } = await page.evaluate(async () => {
      // Let the stage's ResizeObserver publish the layout for this host size before reading it.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const bounds = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
      return { picture: bounds(".sb-screen"), image: bounds(".sb-after.is-in"), device: bounds(".sb-device"), fit: bounds(".sb-fit"), dock: bounds(".dock") };
    });
    assert.ok(picture.width > 0 && picture.height > 0, "the capture is visible");
    near(picture.width, picture.height * width / height, "the stage keeps the image ratio");
    near(image.width, picture.width, "the whole image shares the stage's width");
    assert.ok(picture.width <= maxWidth + 1, "a known viewport does not enlarge beyond its CSS width");
    assert.ok(device.x >= fit.x && device.x + device.width <= fit.x + fit.width + 1, "the device stays inside its stage horizontally");
    assert.ok(device.y >= fit.y - 1 && device.y + device.height <= fit.y + fit.height + 1, "the device stays inside its stage vertically");
    assert.ok(device.y + device.height <= dock.y + 1 || device.x + device.width <= dock.x + 1, "the device clears the playback controls");
    return picture;
  };

  try {
    const desktop = await recorded("desktop", 2560, 1600);
    const landscape = await recorded("landscape", 1688, 780);
    const native = await recorded("native", 1536, 2048);
    await recorded("phone", 780, 1688, true);
    await page.goto(`${base}/s/${id}`);

    near((await pictureFits(780, 1688, 390)).width, 390, "the phone uses its native CSS width when there is room");
    await page.getByRole("tab", { name: "Step 1", exact: true }).click();
    const stageMark = page.locator(".sb-seen").first();
    await stageMark.waitFor();
    await stageMark.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
    closeToMark(await stageMark.boundingBox(), await pictureFits(780, 1688, 390), "stage mark");
    const thumbMark = page.locator(".sb-thumb-ring").last();
    const thumb = page.locator(".sb-thumb").last();
    const thumbRect = await thumb.boundingBox();
    near(thumbRect.width, thumbRect.height * 780 / 1688, "the rail fits the full portrait thumbnail");
    closeToMark(await thumbMark.boundingBox(), thumbRect, "thumbnail mark");

    await selectRun(desktop);
    await pictureFits(2560, 1600, 1280);
    await selectRun(native);
    await pictureFits(1536, 2048);
    await selectRun(landscape);
    await pictureFits(1688, 780, 844);
    await page.setViewportSize({ width: 844, height: 390 });
    assert.ok((await pictureFits(1688, 780, 844)).width >= 400, "a short landscape host leaves reading room for the capture");
    await page.setViewportSize({ width: 568, height: 320 });
    await pictureFits(1688, 780, 844);
    await page.setViewportSize({ width: 390, height: 844 });
    await pictureFits(1688, 780, 844);
    await page.getByRole("button", { name: "Back to the latest run" }).click();
    await pictureFits(780, 1688, 390);
  } finally {
    await page.close();
  }
});

test("pointing at a picture adds a check and a step; the journey re-runs and still passes", { skip: !existsSync(UI) && "build the UI first: npm run build" }, async () => {
  const id = "list/add-an-item";
  const first = await run(id);
  assert.equal(first.status, "passed");
  const file = path.join(p.dir, "journeys", id + ".journey.json");
  const read = async () => JSON.parse(await fs.readFile(file, "utf8"));
  const original = await read();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/s/${id}`);
  await page.waitForSelector(".sb-card");
  assert.equal(await page.locator(".sb-card").count(), original.steps.length + 1, "one picture for the start and one per step");
  await page.keyboard.press("Space"); // stop the introduction

  /** The centre of a mapped control or phrase on the picture now on the stage. */
  const pointAt = async (key, find) => {
    const maps = await api(`/journey/elements?id=${encodeURIComponent(id)}`);
    const map = key === "start" ? maps.start : maps.steps[key];
    const el = find(map);
    assert.ok(el, "the thing to point at is in the map");
    const r = await page.locator(".sb-screen").boundingBox();
    return { x: r.x + (el.box.x + el.box.w / 2) * r.width, y: r.y + (el.box.y + el.box.h / 2) * r.height, el };
  };
  const idle = () => page.waitForFunction(() => !document.querySelector(".editor-bar .chip.is-busy") && document.querySelector(".sb-world.is-settled") && document.querySelector(".sb-play")?.getAttribute("aria-label")?.startsWith("Play"), null, { timeout: 30000 });

  // A check, from a phrase on the last picture.
  const lastStep = original.steps.at(-1);
  await page.locator(".sb-card-body").last().click();
  await idle();
  const phrase = await pointAt(lastStep.id, (m) => m.see.find((s) => !(lastStep.expect ?? []).some((c) => c.text === s.text) && !s.text.includes("{{")));
  await page.mouse.click(phrase.x, phrase.y);
  // Each thing to check is a line with its two states; the one the picture shows is the marked one.
  const says = page.locator(".sb-fact").first();
  assert.deepEqual(await says.locator("button").allTextContents(), ["there", "not there"]);
  await says.locator("button.is-now").click();
  const second = await finished(id, first.id);
  assert.equal(second.status, "passed", "a check offered from a picture holds when the journey runs");
  const checked = await read();
  assert.equal(checked.steps.at(-1).expect.length, (lastStep.expect?.length ?? 0) + 1);
  assert.equal(checked.steps.at(-1).expect.at(-1).text, phrase.el.see?.text ?? phrase.el.text);

  // A step, from a control on the starting picture: it lands first and the journey still runs.
  await idle();
  await page.locator(".sb-card-body").first().click();
  await idle();
  const control = await pointAt("start", (m) => m.act.find((a) => !a.editable && !a.disabled && a.role === "button"));
  await page.mouse.click(control.x, control.y);
  await page.locator(".sb-menu-item", { hasText: "Hover over" }).click();
  await finished(id, second.id);
  const withStep = await read();
  assert.equal(withStep.steps.length, original.steps.length + 1);
  assert.equal(withStep.steps[0].action, "hover");
  assert.deepEqual(withStep.steps[0].target, control.el.locators[0]);

  // Undo takes it back out of the file.
  await idle();
  await page.keyboard.press("ControlOrMeta+z");
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 40 && (await read()).steps.length !== original.steps.length; i++) await new Promise((r) => setTimeout(r, 150));
    assert.equal((await read()).steps.length, original.steps.length);
  });
  assert.deepEqual(errors, []);
  await page.close();
});
