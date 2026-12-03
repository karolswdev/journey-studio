// A journey as one HTML file that anyone can open: it plays the journey on its captured screens and lets the
// reader pin comments, which they copy and send back to be pasted into the Studio. No server, no network.
import fs from "node:fs/promises";
import { describeCheck, describeStep } from "./schema.mjs";

export const FEEDBACK_PREFIX = "journey-studio-feedback:";

/**
 * @param shotPath  (name) => absolute path of a capture, or null
 * @param threads   open review threads on this journey, shown as pins
 */
/**
 * @param film  The journey's film to put in the file, when asked for: `{ file, type, markers }`. Left out by default: a
 *              film is many times the size of the pictures.
 */
export async function shareFile({ config, id, journey, shots, shotPath, threads = [], film = null }) {
  const provides = config.setups?.[journey.setup?.use]?.provides ?? {};
  const labels = Object.fromEntries(Object.entries(provides).map(([k, v]) => [k, v.label]));
  const viewport = config.viewports[shots.viewport ?? journey.viewport] ?? Object.values(config.viewports)[0] ?? {};
  const image = async (shot) => {
    const file = shot && shotPath(shot.file);
    return file ? "data:image/jpeg;base64," + (await fs.readFile(file)).toString("base64") : null;
  };
  const pathOf = (url) => {
    try {
      const u = new URL(url);
      return u.pathname + u.search;
    } catch {
      return url ?? "";
    }
  };
  /** What appears as typed: the text itself, a named value's label, or dots for a secret. Never a secret's value. */
  const typed = (value) => {
    const m = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value ?? "");
    if (!m) return value ?? "";
    return provides[m[1]]?.secret ? "••••••••" : (labels[m[1]] ?? m[1]);
  };
  const frames = [{ id: "start", action: "start", text: `Starts at ${journey.start}`, url: pathOf(shots.start?.url) || journey.start, img: await image(shots.start), box: null, checks: [] }];
  for (const step of journey.steps) {
    const shot = shots.steps[step.id];
    frames.push({
      id: step.id,
      action: step.action,
      text: describeStep(step, labels),
      typed: step.action === "fill" || step.action === "select" ? typed(step.value) : null,
      key: step.key ?? null,
      goto: step.action === "goto" ? step.url : null,
      url: pathOf(shot?.url),
      img: await image(shot),
      box: shot?.box ?? null,
      checks: (step.expect ?? []).map((c, i) => ({ text: describeCheck(c), box: shot?.checks?.[i] ?? null, url: c.type === "url" })),
    });
  }
  const pins = threads
    .filter((t) => t.status === "open")
    .map((t) => {
      const m = t.mark;
      const at = !m ? { x: 0.5, y: 0.08 } : m.kind === "pin" ? { x: m.x, y: m.y } : { x: m.x + m.w / 2, y: m.y + m.h / 2 };
      return { n: t.n, frame: Math.max(0, frames.findIndex((f) => f.id === (t.step ?? "start"))), ...at, body: t.body, author: t.author, kind: t.kind };
    });
  const data = {
    v: 1,
    journey: id,
    name: journey.name,
    description: journey.description ?? "",
    project: config.name,
    madeAt: Date.now(),
    host: config.baseURL.replace(/^https?:\/\//, ""),
    viewport: { w: viewport.width || 0, h: viewport.height || 0, mobile: !!viewport.mobile || viewport.platform === "ios", label: viewport.label ?? "" },
    frames,
    pins,
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(journey.name)} · ${esc(config.name)}</title>
<style>${CSS}</style>
</head>
<body>
<div id="app"></div>
<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>
<script>const PREFIX = ${JSON.stringify(FEEDBACK_PREFIX)};\n(${player.toString()})();</script>
${film ? await filmBlock(film, esc) : ""}</body>
</html>
`;
}

/** The film, in a sheet of its own over the storyboard: the video, and its steps to jump to. */
async function filmBlock(film, esc) {
  const src = `data:${film.type};base64,${(await fs.readFile(film.file)).toString("base64")}`;
  const steps = film.markers?.steps ?? [];
  const tc = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${((ms % 60000) / 1000).toFixed(1).padStart(4, "0")}`;
  return `<button type="button" id="film-open" style="position:fixed;right:16px;bottom:16px;z-index:20;padding:9px 14px;border-radius:12px;background:var(--act);color:#fff;font-weight:650;box-shadow:var(--shadow)">▶ Film</button>
<dialog id="film" style="max-width:min(96vw,1100px);width:100%;border:0;border-radius:18px;padding:14px;background:var(--panel);color:var(--ink);box-shadow:var(--shadow-lg)">
<div style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap"><video id="film-v" src="${src}" controls playsinline preload="metadata" style="flex:1 1 320px;min-width:0;max-height:80vh;border-radius:12px;background:#000"></video>
<ol id="film-steps" style="flex:0 1 260px;margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px">${steps.map((m) => `<li><button type="button" data-at="${m.startMs}" data-end="${m.endMs}" style="width:100%;text-align:left;padding:6px 8px;border-radius:9px"><small style="color:var(--ink3);font-variant-numeric:tabular-nums">${tc(m.startMs)}</small> ${m.status === "failed" ? "✗ " : ""}${esc(m.title)}</button></li>`).join("")}</ol></div>
<form method="dialog" style="text-align:right;margin-top:8px"><button style="padding:6px 12px">Close</button></form></dialog>
<script>(() => { const d = document.getElementById("film"), v = document.getElementById("film-v"), bs = [...document.querySelectorAll("#film-steps button")];
document.getElementById("film-open").onclick = () => d.showModal();
bs.forEach((b) => (b.onclick = () => { v.currentTime = b.dataset.at / 1000; v.play(); }));
v.ontimeupdate = () => { const t = v.currentTime * 1000; bs.forEach((b) => (b.style.background = t >= +b.dataset.at && t < +b.dataset.end ? "var(--actsoft)" : "")); };
})();</script>
`;
}

const CSS = `
:root{--bg:#f6f3f8;--panel:#fff;--panel2:#f5f1f8;--line:#e6dfec;--ink:#1a1320;--ink2:#5a5066;--ink3:#8a8195;--act:#7a2fb0;--act3:#c2409a;--actsoft:#f3eafb;--see:#168a51;--say:#f5a524;--stage:#e9e3ee;--glass:rgba(255,255,255,.68);--edge:inset 0 1px 0 rgba(255,255,255,.9),inset 0 0 0 1px rgba(255,255,255,.45);--shadow:0 1px 2px rgba(22,24,38,.05),0 10px 28px rgba(22,24,38,.09);--shadow-lg:0 2px 6px rgba(22,24,38,.06),0 22px 60px rgba(22,24,38,.2);--glow:.6;--ease:cubic-bezier(.2,.8,.2,1);--spring:cubic-bezier(.3,1.45,.5,1);color-scheme:light}
@media(prefers-color-scheme:dark){:root{--bg:#110a16;--panel:#1a1121;--panel2:#221729;--line:#2e2138;--ink:#f4eff8;--ink2:#b5a9c1;--ink3:#80738d;--act:#c392f2;--act3:#f28dc6;--actsoft:#33204a;--see:#4fd193;--stage:#0b060e;--glass:rgba(30,20,38,.64);--edge:inset 0 1px 0 rgba(255,255,255,.07),inset 0 0 0 1px rgba(255,255,255,.05);--shadow:0 1px 2px rgba(0,0,0,.4),0 10px 28px rgba(0,0,0,.38);--shadow-lg:0 2px 6px rgba(0,0,0,.4),0 22px 60px rgba(0,0,0,.6);--glow:.2;color-scheme:dark}}
*{box-sizing:border-box}html,body{height:100%;margin:0}body{background:var(--stage);color:var(--ink);font:13px/1.45 ui-sans-serif,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}b{font-weight:600}[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--act);outline-offset:2px;border-radius:6px}
#app{position:relative;height:100%;display:flex;flex-direction:column;isolation:isolate}
.amb{position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none}.amb img{position:absolute;left:50%;top:46%;width:26%;translate:-50% -50%;scale:5.2 4.4;filter:blur(26px) saturate(2.2);opacity:var(--glow);animation:in 1.1s ease-out both}@keyframes in{from{opacity:0}}
.amb::after{content:"";position:absolute;inset:0;background:radial-gradient(120% 90% at 50% 40%,transparent 30%,color-mix(in srgb,var(--stage) 78%,transparent))}
header{position:relative;z-index:2;display:flex;align-items:baseline;gap:10px;padding:12px 18px;background:var(--glass);-webkit-backdrop-filter:blur(22px) saturate(1.7);backdrop-filter:blur(22px) saturate(1.7);border-bottom:1px solid color-mix(in srgb,var(--line) 70%,transparent)}header h1{font-size:15px;font-weight:680;margin:0;letter-spacing:-.015em}header p{margin:0;color:var(--ink2);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}header small{color:var(--ink3);white-space:nowrap}
main{flex:1;min-height:0;display:flex;gap:12px;padding:12px}
.glass{background:var(--glass);-webkit-backdrop-filter:blur(22px) saturate(1.7);backdrop-filter:blur(22px) saturate(1.7);box-shadow:0 0 0 1px color-mix(in srgb,var(--line) 70%,transparent),var(--shadow),var(--edge);border-radius:18px}
.rail{width:248px;flex:none;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:4px;scrollbar-width:thin}
.card{display:flex;flex-direction:column;gap:7px;padding:8px 8px 9px;border-radius:14px;text-align:left;width:100%;transition:background .16s,box-shadow .2s}.card:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}.card.on{background:color-mix(in srgb,var(--act) 10%,var(--panel));box-shadow:0 0 0 1.5px color-mix(in srgb,var(--act) 45%,transparent),0 6px 18px -8px color-mix(in srgb,var(--act) 60%,transparent)}
.thumb{position:relative;display:block;aspect-ratio:var(--ar);width:min(100%,calc(190px * var(--ar)));align-self:center;border-radius:9px;overflow:hidden;background:var(--panel2);box-shadow:0 0 0 1px color-mix(in srgb,var(--ink) 9%,transparent),0 3px 10px -4px rgba(20,22,38,.22)}.thumb img{width:100%;height:100%;object-fit:contain;display:block}.thumb::after{content:"";position:absolute;inset:0;background:linear-gradient(135deg,rgba(255,255,255,.2),transparent 36%);pointer-events:none}
.thumb i{position:absolute;z-index:1;left:5px;top:5px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;display:grid;place-items:center;background:rgba(18,20,28,.72);color:#fff;font:700 11px/1 inherit;font-style:normal}
.thumb u{position:absolute;z-index:1;right:5px;top:5px;height:20px;padding:0 7px;border-radius:10px;display:grid;place-items:center;background:var(--say);color:#1b1d22;font-weight:700;font-size:11px;text-decoration:none}
.card .chk{color:var(--see);font-size:12px}
.stage{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px}
.fit{flex:1;min-height:0;container-type:size;display:grid;place-items:center;padding:6px 10px 2px}
.device{position:relative;width:min(100cqw,calc((100cqh - 38px)*var(--ar)),var(--capture-width,100cqw));border-radius:14px;background:var(--panel);box-shadow:0 0 0 1px color-mix(in srgb,var(--ink) 10%,transparent),0 2px 5px rgba(20,22,38,.08),0 34px 80px -24px rgba(20,22,44,.5),0 12px 30px -14px rgba(20,22,44,.3)}
.chrome{height:38px;display:flex;align-items:center;gap:12px;padding:0 12px;border-radius:14px 14px 0 0;background:linear-gradient(180deg,var(--panel),var(--panel2));box-shadow:inset 0 -1px 0 var(--line)}.chrome s{display:flex;gap:7px;flex:1 1 0}.chrome s i{width:11px;height:11px;border-radius:50%;background:#ff5f57}.chrome s i:nth-child(2){background:#febc2e}.chrome s i:nth-child(3){background:#28c840}.chrome small{flex:1 1 0;text-align:right;color:var(--ink3);white-space:nowrap}
.url{flex:0 1 62%;min-width:0;height:25px;display:flex;align-items:center;justify-content:center;padding:0 12px;border-radius:8px;background:color-mix(in srgb,var(--ink) 6%,transparent);font:12px ui-monospace,Menlo,monospace;color:var(--ink2);white-space:nowrap;overflow:hidden;transition:box-shadow .2s,background .2s,color .2s}.url.typing{background:var(--panel);box-shadow:0 0 0 2px var(--act),0 0 0 5px color-mix(in srgb,var(--act) 18%,transparent);color:var(--ink);justify-content:flex-start}.url.held{background:color-mix(in srgb,var(--see) 16%,var(--panel));color:var(--see);box-shadow:0 0 0 1.5px color-mix(in srgb,var(--see) 55%,transparent)}
.screen{position:relative;aspect-ratio:var(--ar)}.screen.say{cursor:crosshair}.clip{position:absolute;inset:0;overflow:hidden;border-radius:0 0 14px 14px;background:var(--panel2);container-type:size}
.world{position:absolute;inset:0;transition:transform calc(.78s/var(--sp)) cubic-bezier(.45,.05,.2,1);will-change:transform}
.world img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;user-select:none}.after{opacity:0}.after.in{opacity:1;transition:opacity calc(.42s/var(--sp))}
.none{position:absolute;inset:0;display:grid;place-items:center;color:var(--ink2);background:var(--panel2)}
.spot{position:absolute;border-radius:7px;outline:2.5px solid var(--act);outline-offset:3px;box-shadow:0 0 0 9999px rgba(12,14,28,.36),0 0 0 7px color-mix(in srgb,var(--act) 30%,transparent),0 0 26px 6px color-mix(in srgb,var(--act) 50%,transparent);animation:spot calc(.5s/var(--sp)) var(--ease);pointer-events:none}@keyframes spot{from{transform:scale(1.18);opacity:0}}
.cur{position:absolute;left:0;top:0;z-index:5;pointer-events:none;translate:calc(var(--cx)*100cqw) 0;transition:translate calc(.72s/var(--sp)) cubic-bezier(.5,.05,.2,1),opacity .4s}.cur>span{display:block;margin:-3px 0 0 -5px;translate:0 calc(var(--cy)*100cqh);transition:translate calc(.72s/var(--sp)) cubic-bezier(.35,.3,.1,1);filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))}.cur.idle{opacity:0}
.rip{position:absolute;z-index:4;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2px solid var(--act);background:color-mix(in srgb,var(--act) 40%,transparent);animation:rip calc(.7s/var(--sp)) ease-out forwards;pointer-events:none}@keyframes rip{to{transform:scale(4.6);opacity:0}}
.typed{position:absolute;z-index:4;margin-top:10px;height:38px;padding:0 14px;border-radius:12px;display:inline-flex;align-items:center;background:rgba(18,20,28,.86);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);color:#fff;font-size:15px;font-weight:600;white-space:nowrap;box-shadow:0 12px 34px rgba(0,0,0,.38),inset 0 1px 0 rgba(255,255,255,.14);animation:pop calc(.3s/var(--sp)) var(--spring);transform-origin:20px 0;pointer-events:none}.typed::after{content:"";width:1.5px;height:1.1em;margin-left:3px;background:#fff;animation:bl .9s steps(1) infinite}@keyframes bl{50%{opacity:0}}@keyframes pop{from{transform:scale(.7);opacity:0}}
.key{position:absolute;left:50%;bottom:9%;z-index:6;transform:translateX(-50%);padding:12px 22px;border-radius:13px;background:linear-gradient(180deg,#fff,#f1f2f6);color:#14161d;font:700 20px inherit;border:1px solid #c9ccd6;box-shadow:0 6px 0 #b6bac6,0 18px 38px rgba(0,0,0,.38);transition:all .1s}.key.down{transform:translate(-50%,5px);box-shadow:0 1px 0 #b6bac6,0 6px 14px rgba(0,0,0,.3)}
.seen{position:absolute;z-index:3;border-radius:6px;outline:2.5px solid var(--see);outline-offset:4px;background:color-mix(in srgb,var(--see) 12%,transparent);box-shadow:0 0 22px 2px color-mix(in srgb,var(--see) 45%,transparent);animation:seen calc(.5s/var(--sp)) var(--spring);pointer-events:none}@keyframes seen{from{transform:scale(1.22);opacity:0}}
.seen b{position:absolute;left:-6px;bottom:calc(100% + 9px);height:24px;padding:0 9px;border-radius:12px;display:inline-flex;align-items:center;background:var(--see);color:#fff;font-size:12px;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.25)}
.pin{position:absolute;z-index:6;width:28px;height:28px;margin:-28px 0 0 -14px;border-radius:50% 50% 50% 0;rotate:-45deg;background:linear-gradient(135deg,#ffc04d,var(--say));border:2px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,.35);display:grid;place-items:center;animation:drop .5s var(--spring);transition:scale .2s var(--spring)}.pin:hover{scale:1.16}.pin span{rotate:45deg;font-size:11.5px;font-weight:750;color:#1b1d22}.pin.mine{background:var(--act)}.pin.mine span{color:#fff}@keyframes drop{from{opacity:0;translate:0 -46px}}
.pop{position:absolute;z-index:8;width:290px;margin:8px 0 0 -18px;padding:12px;border-radius:14px;background:color-mix(in srgb,var(--panel) 88%,transparent);-webkit-backdrop-filter:blur(22px) saturate(1.7);backdrop-filter:blur(22px) saturate(1.7);border:1px solid color-mix(in srgb,var(--line) 70%,transparent);box-shadow:var(--shadow-lg),var(--edge);display:flex;flex-direction:column;gap:8px;animation:menu .26s var(--spring);transform-origin:18px 0}.pop.end{translate:calc(-100% + 36px) 0;transform-origin:calc(100% - 18px) 0}.pop.up{margin-top:-40px;translate:0 -100%;transform-origin:18px 100%}.pop.end.up{translate:calc(-100% + 36px) -100%}@keyframes menu{from{opacity:0;transform:scale(.9)}}
.pop textarea,.pop input{width:100%;font:inherit;color:inherit;padding:8px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);outline:0;transition:border-color .14s,box-shadow .18s}.pop textarea:focus,.pop input:focus{border-color:var(--act);box-shadow:0 0 0 3.5px color-mix(in srgb,var(--act) 20%,transparent)}.pop small{color:var(--ink2)}
.btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:9px;border:1px solid var(--line);background:var(--panel);font-weight:560;white-space:nowrap;transition:background .14s,transform .18s var(--ease),box-shadow .18s}.btn:hover{background:var(--panel2)}.btn:active{transform:scale(.97)}.btn.pri{background:linear-gradient(180deg,color-mix(in srgb,var(--act) 84%,#fff),var(--act) 70%);border-color:color-mix(in srgb,var(--act) 82%,#000);color:#fff;box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 8px 18px -8px var(--act)}.btn.on{background:var(--actsoft);border-color:var(--act);color:var(--act)}.btn:disabled{opacity:.5;cursor:default}.btn.ico{width:32px;padding:0;justify-content:center;border-color:transparent;background:none}.btn.ico:hover{background:color-mix(in srgb,var(--ink) 8%,transparent)}
footer{flex:none;container-type:inline-size}.ticks{display:flex;gap:4px;padding:10px 16px 0}.ticks i{flex:1;height:4px;border-radius:2px;background:color-mix(in srgb,var(--ink) 12%,transparent);transition:background .25s,box-shadow .25s}.ticks i.done{background:color-mix(in srgb,var(--act) 50%,transparent)}.ticks i.on{background:var(--act);box-shadow:0 0 10px color-mix(in srgb,var(--act) 70%,transparent)}
.bar{display:flex;align-items:center;gap:14px;padding:8px 14px 12px 16px;min-height:72px}
.now{flex:1;min-width:0}.now p{margin:0}.now .n{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--ink3)}.now .t{font-size:17px;letter-spacing:-.014em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.now .c{color:var(--ink2);font-size:12.5px;display:flex;gap:3px 14px;flex-wrap:wrap}.now .c span.ok{color:var(--see);font-weight:600}
.play{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(180deg,color-mix(in srgb,var(--ink) 86%,#fff),var(--ink));color:var(--panel);box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 6px 16px -4px color-mix(in srgb,var(--ink) 55%,transparent);transition:transform .3s var(--spring)}.play:hover{transform:scale(1.08)}.play:active{transform:scale(.94)}.ctl{display:flex;align-items:center;gap:6px}
.fin{position:absolute;left:50%;bottom:26px;z-index:7;translate:-50% 0;display:flex;align-items:center;gap:10px;padding:11px 18px 11px 14px;border-radius:28px;background:rgba(18,20,28,.86);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);color:#fff;font-size:14px;white-space:nowrap;box-shadow:0 16px 44px -8px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.14);pointer-events:none;animation:fin 3.4s var(--spring) both}@keyframes fin{0%{opacity:0;scale:.7;translate:-50% 22px}10%{opacity:1;scale:1;translate:-50% 0}90%{opacity:1}100%{opacity:0}}
.sheen{position:absolute;inset:0;z-index:6;overflow:hidden;pointer-events:none;border-radius:0 0 14px 14px}.sheen::before{content:"";position:absolute;top:-20%;bottom:-20%;left:0;width:34%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.5) 45%,rgba(255,255,255,.12) 55%,transparent);translate:-140% 0;animation:sheen 1.25s .1s cubic-bezier(.4,0,.2,1) both}@keyframes sheen{to{translate:420% 0}}
.toast{position:fixed;left:50%;bottom:110px;translate:-50% 0;padding:10px 15px;border-radius:13px;background:rgba(18,20,28,.88);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);color:#fff;box-shadow:0 8px 30px rgba(0,0,0,.35);z-index:20;max-width:520px;animation:menu .3s var(--spring)}
@media(max-width:820px){main{padding:8px;gap:8px}.rail{display:none}.bar{flex-wrap:wrap}.now{flex-basis:100%}.now .t{white-space:normal}.ctl{flex:1;justify-content:center;flex-wrap:wrap}}
@media(orientation:landscape) and (min-width:540px) and (max-height:520px){
  .rail{display:none}
  .stage{display:grid;grid-template-columns:minmax(0,1fr) clamp(150px,26vw,230px);gap:8px}
  .fit{min-width:0;padding:2px}
  footer{min-height:0;overflow:auto;align-self:center;max-height:100%}
  .bar,.ctl{flex-wrap:wrap;justify-content:center}
  .now{flex-basis:100%}.now .t{white-space:normal}
}
@media(prefers-reduced-motion:reduce){*{animation-duration:.01s!important;transition-duration:.01s!important}.sheen{display:none}}
`;

/** Runs in the shared file. Self-contained: it may only use what is defined inside it, PREFIX and the page. */
function player() {
  const D = JSON.parse(document.getElementById("data").textContent);
  const ar = D.viewport.w && D.viewport.h ? D.viewport.w / D.viewport.h : 1.6;
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const pct = (n, b) => Object.assign(n.style, { left: b.x * 100 + "%", top: b.y * 100 + "%", width: b.w * 100 + "%", height: b.h * 100 + "%" });
  const app = document.getElementById("app");
  app.style.setProperty("--ar", ar);
  app.style.setProperty("--sp", 1 / 1.18);

  const head = el("header");
  head.append(el("h1", "", D.name), el("p", "", D.description), el("small", "", `${D.project} · ${new Date(D.madeAt).toLocaleDateString()} · made with Journey Studio`));
  const amb = el("div", "amb");
  const ICON = { play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 001.500.9l10.500-6.500a1 1 0 000-1.700L9.500 4.600A1 1 0 008 5.500z"/></svg>', pause: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.200" height="14" rx="1.200"/><rect x="13.800" y="5" width="4.200" height="14" rx="1.200"/></svg>', prev: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>', next: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>' };
  const main = el("main"), rail = el("div", "rail glass"), stage = el("div", "stage"), fit = el("div", "fit"), device = el("div", "device");
  const chrome = el("div", "chrome"), dots = el("s"), url = el("span", "url"), vp = el("small", "", D.viewport.label);
  dots.append(el("i"), el("i"), el("i"));
  if (!D.viewport.mobile) chrome.append(dots);
  chrome.append(url, vp);
  const screen = el("div", "screen"), clip = el("div", "clip"), world = el("div", "world");
  clip.append(world);
  screen.append(clip);
  device.append(chrome, screen);
  fit.append(device);
  const foot = el("footer", "glass"), ticks = el("div", "ticks"), bar = el("div", "bar"), now = el("div", "now"), nN = el("p", "n"), nT = el("p", "t"), nC = el("p", "c");
  now.append(nN, nT, nC);
  const ctl = el("div", "ctl"), prev = el("button", "btn ico"), play = el("button", "play"), next = el("button", "btn ico"), speed = el("button", "btn", "1×"), say = el("button", "btn", "Comment"), copy = el("button", "btn pri", "Copy feedback");
  prev.title = "Previous (←)"; next.title = "Next (→)"; play.title = "Play or pause (Space)"; say.title = "Pin a comment on the picture (C)";
  copy.hidden = true;
  ctl.append(prev, play, next, speed, say, copy);
  prev.innerHTML = ICON.prev; next.innerHTML = ICON.next; play.innerHTML = ICON.play;
  prev.setAttribute("aria-label", "Previous"); next.setAttribute("aria-label", "Next"); play.setAttribute("aria-label", "Play or pause");
  D.frames.forEach(() => ticks.append(el("i")));
  bar.append(now, ctl);
  foot.append(ticks, bar);
  stage.append(fit, foot);
  main.append(rail, stage);
  app.append(amb, head, main);
  /** The room is lit by the picture on stage: each new one fades in over the last. */
  let lit = null;
  const light = (src) => {
    if (!src || src === lit) return;
    lit = src;
    const img = Object.assign(el("img"), { src, alt: "" });
    amb.append(img);
    setTimeout(() => { while (amb.children.length > 1) amb.firstChild.remove(); }, 1200);
  };

  let at = 0, gen = 0, playing = false, sp = 1, commenting = false, cursor = { x: 0.5, y: 0.6 };
  const mine = []; // comments made in this file
  let name = "";
  const PACE = 1.18;
  const wait = (ms, g) => new Promise((ok, no) => setTimeout(() => (g === gen ? ok() : no("cancelled")), (ms * PACE) / sp));
  const toast = (text) => {
    const t = el("div", "toast", text);
    document.body.append(t);
    setTimeout(() => t.remove(), 4200);
  };

  D.frames.forEach((f, i) => {
    const card = el("button", "card"), thumb = el("span", "thumb");
    const pic = i > 0 && f.action !== "fill" ? D.frames[i - 1].img ?? f.img : f.img;
    if (pic) {
      const image = thumb.appendChild(el("img"));
      image.onload = () => thumb.style.setProperty("--ar", image.naturalWidth / image.naturalHeight);
      image.alt = "";
      image.src = pic;
    }
    thumb.append(el("i", "", i === 0 ? "⚑" : String(i)));
    card.append(thumb, el("span", "", f.text));
    for (const c of f.checks) card.append(el("span", "chk", "✓ " + c.text));
    card.onclick = () => select(i);
    rail.append(card);
  });

  function badges() {
    [...rail.children].forEach((card, i) => {
      card.classList.toggle("on", i === at);
      card.querySelector("u")?.remove();
      const n = D.pins.filter((p) => p.frame === i).length + mine.filter((p) => p.frame === i).length;
      if (n) card.firstChild.append(el("u", "", String(n)));
    });
    [...ticks.children].forEach((t, i) => (t.className = i === at ? "on" : i < at ? "done" : ""));
    copy.hidden = !mine.length;
    copy.textContent = `Copy feedback (${mine.length})`;
  }

  /** Draws frame i. `before` shows the screen the step acts on; otherwise its result, with checks and pins. */
  function draw(i, { before = false, checks = Infinity } = {}) {
    const f = D.frames[i];
    world.textContent = "";
    world.style.transform = "";
    screen.querySelectorAll(".pop,.key,.fin,.sheen").forEach((n) => n.remove());
    const under = i > 0 ? D.frames[i - 1].img : null;
    const displayed = before ? under ?? f.img : f.img ?? under;
    light(displayed);
    function addPicture(src, className, alt) {
      const image = world.appendChild(el("img", className));
      image.onload = () => {
        if (!image.isConnected || src !== displayed) return;
        const ratio = image.naturalWidth / image.naturalHeight;
        device.style.setProperty("--ar", ratio);
        // Retinas store more pixels than the recorded viewport has CSS pixels.
        const sameShape = D.viewport.w && Math.abs(ar / ratio - 1) < 0.01;
        const rotated = D.viewport.h && Math.abs(ar * ratio - 1) < 0.01;
        const logicalWidth = sameShape ? D.viewport.w : rotated ? D.viewport.h : image.naturalWidth;
        const width = Math.min(logicalWidth, image.naturalWidth);
        device.style.setProperty("--capture-width", width + "px");
      };
      Object.assign(image, { src, alt, draggable: false });
    }
    if (under) addPicture(under, "", "");
    if (f.img) addPicture(f.img, "after" + (before ? "" : " in"), f.text);
    else if (!before) world.append(el("div", "none", "No picture of this step yet"));
    url.textContent = D.host + ((before && i > 0 ? D.frames[i - 1].url : f.url) || "");
    url.className = "url";
    nN.textContent = i === 0 ? "Start" : `${i} of ${D.frames.length - 1}`;
    nT.textContent = f.text;
    nC.textContent = "";
    f.checks.forEach((c, k) => nC.append(el("span", !before && k < checks ? "ok" : "", (!before && k < checks ? "✓ " : "") + c.text)));
    if (!before) {
      f.checks.forEach((c, k) => k < checks && stamp(c));
      if (checks === Infinity) pins(i);
    }
    badges();
  }
  function stamp(c) {
    if (c.url) return void url.classList.add("held");
    if (!c.box) return;
    const s = el("span", "seen");
    pct(s, c.box);
    s.append(el("b", "", "✓ " + c.text));
    world.append(s);
    setTimeout(() => s.querySelector("b")?.remove(), 2600);
  }
  function pins(i) {
    const show = (p, own) => {
      const b = el("button", "pin" + (own ? " mine" : ""));
      b.append(el("span", "", own ? "+" : String(p.n)));
      Object.assign(b.style, { left: p.x * 100 + "%", top: p.y * 100 + "%" });
      b.onclick = (e) => {
        e.stopPropagation();
        screen.querySelectorAll(".pop").forEach((n) => n.remove());
        const pop = el("div", "pop" + (p.x > 0.6 ? " end" : "") + (p.y > 0.6 ? " up" : ""));
        Object.assign(pop.style, { left: p.x * 100 + "%", top: p.y * 100 + "%" });
        pop.append(el("small", "", own ? "Your comment" : `${p.author} · ${p.kind}`), el("div", "", p.body));
        if (own) {
          const rm = el("button", "btn", "Remove");
          rm.onclick = () => (mine.splice(mine.indexOf(p), 1), draw(at));
          pop.append(rm);
        }
        pop.onclick = (ev) => ev.stopPropagation();
        screen.append(pop);
      };
      world.append(b);
    };
    D.pins.filter((p) => p.frame === i).forEach((p) => show(p, false));
    mine.filter((p) => p.frame === i).forEach((p) => show(p, true));
  }

  /** Acts step i out on its picture. */
  async function act(i, g) {
    const f = D.frames[i];
    if (!f.box && !f.goto && f.action !== "press") return void (draw(i), await wait(500, g));
    draw(i, { before: true });
    if (f.goto) {
      url.classList.add("typing");
      for (let n = 1; n <= f.goto.length; n++) (url.textContent = f.goto.slice(0, n)), await wait(Math.min(40, 900 / f.goto.length), g);
      await wait(260, g);
    } else {
      const cur = el("span", "cur");
      cur.innerHTML = '<span><svg width="30" height="30" viewBox="0 0 30 30"><path d="M5 3l19.5 8.2-8.2 2.9-2.9 8.2z" fill="#14161d" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg></span>';
      const place = (p) => (cur.style.setProperty("--cx", p.x), cur.style.setProperty("--cy", p.y));
      place(cursor);
      world.append(cur);
      if (f.box) {
        const editing = f.typed !== null && f.typed !== undefined;
        const c = { x: f.box.x + f.box.w * (editing ? Math.min(0.5, 0.05 / f.box.w) : 0.5), y: f.box.y + f.box.h * 0.55 };
        cursor = c;
        await wait(60, g);
        const spot = el("span", "spot");
        pct(spot, f.box);
        world.insertBefore(spot, cur);
        const size = f.box.w * f.box.h;
        world.style.transformOrigin = `${(f.box.x + f.box.w / 2) * 100}% ${(f.box.y + f.box.h / 2) * 100}%`;
        world.style.transform = `scale(${size < 0.012 ? 1.42 : size < 0.05 ? 1.26 : 1.1})`;
        place(c);
        await wait(780, g);
        if (f.action !== "hover") {
          const rip = el("span", "rip");
          Object.assign(rip.style, { left: c.x * 100 + "%", top: c.y * 100 + "%" });
          world.append(rip);
          await wait(340, g);
        } else await wait(700, g);
        if (editing) {
          const t = el("span", "typed", "");
          Object.assign(t.style, { left: f.box.x * 100 + "%", top: (f.box.y + f.box.h) * 100 + "%" });
          world.append(t);
          for (let n = 1; n <= f.typed.length; n++) (t.textContent = f.typed.slice(0, n)), await wait(Math.min(55, 1300 / f.typed.length), g);
          await wait(380, g);
        }
      }
      if (f.action === "press") {
        const k = el("span", "key", f.key || "Enter");
        screen.append(k);
        await wait(240, g);
        k.classList.add("down");
        await wait(170, g);
        k.classList.remove("down");
        await wait(240, g);
      }
    }
    draw(i, { checks: 0 });
    await wait(560, g);
    for (let k = 1; k <= f.checks.length; k++) (draw(i, { checks: k }), await wait(880, g));
    draw(i);
  }

  function stop() {
    gen++;
    playing = false;
    play.innerHTML = ICON.play;
    play.dataset.state = "paused";
  }
  function show(i) {
    stop();
    at = Math.max(0, Math.min(D.frames.length - 1, i));
    draw(at);
    rail.children[at]?.scrollIntoView({ block: "nearest" });
  }
  async function select(i) {
    stop();
    at = Math.max(0, Math.min(D.frames.length - 1, i));
    const g = gen;
    rail.children[at]?.scrollIntoView({ block: "nearest" });
    badges();
    try {
      if (at === 0) draw(0);
      else await act(at, g);
    } catch {}
  }
  async function playAll(from) {
    stop();
    const g = gen;
    playing = true;
    play.innerHTML = ICON.pause;
    play.dataset.state = "playing";
    try {
      for (let k = from; k < D.frames.length; k++) {
        at = k;
        rail.children[k]?.scrollIntoView({ block: "nearest" });
        badges();
        if (k === 0) (draw(0), await wait(900, g));
        else await act(k, g);
        await wait(k === D.frames.length - 1 ? 0 : 1150, g);
      }
    } catch {
      return;
    }
    stop();
    // Watched from the start to the end: mark the moment.
    if (from === 0 && D.frames.length > 1) {
      const checks = D.frames.reduce((n, f) => n + f.checks.length, 0);
      screen.append(el("span", "sheen"), el("div", "fin", `End · ${D.frames.length - 1} step${D.frames.length === 2 ? "" : "s"} · ${checks} check${checks === 1 ? "" : "s"}`));
    }
  }

  screen.onclick = (e) => {
    const open = screen.querySelector(".pop");
    if (open) return void (open.remove(), draw(at));
    if (!commenting) return;
    stop();
    draw(at);
    const r = screen.getBoundingClientRect();
    const p = { frame: at, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    const pop = el("div", "pop" + (p.x > 0.6 ? " end" : "") + (p.y > 0.55 ? " up" : ""));
    Object.assign(pop.style, { left: p.x * 100 + "%", top: p.y * 100 + "%" });
    const who = Object.assign(el("input"), { placeholder: "Your name", value: name });
    const text = Object.assign(el("textarea"), { rows: 3, placeholder: "What should change here, or what is unclear?" });
    const add = el("button", "btn pri", "Pin it");
    add.onclick = () => {
      if (!text.value.trim()) return text.focus();
      name = who.value.trim();
      mine.push({ ...p, body: text.value.trim() });
      setComment(false);
      draw(at);
    };
    pop.append(who, text, add);
    pop.onclick = (ev) => ev.stopPropagation();
    screen.append(pop);
    (name ? text : who).focus();
  };
  function setComment(on) {
    commenting = on;
    say.classList.toggle("on", on);
    screen.classList.toggle("say", on);
    if (on) (show(at), toast("Click the spot you want to talk about."));
  }
  copy.onclick = async () => {
    const payload = { v: 1, journey: D.journey, name: D.name, from: name || "Someone", madeAt: D.madeAt, comments: mine.map((m) => ({ step: D.frames[m.frame].id, x: m.x, y: m.y, body: m.body })) };
    const text = PREFIX + btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${mine.length} comment${mine.length === 1 ? "" : "s"}. Paste it into a message to whoever sent you this file.`);
    } catch {
      window.prompt("Copy this and send it to whoever sent you this file:", text);
    }
  };
  prev.onclick = () => show(at - 1);
  next.onclick = () => select(at + 1);
  play.onclick = () => (playing ? show(at) : playAll(at >= D.frames.length - 1 ? 0 : at));
  say.onclick = () => setComment(!commenting);
  speed.onclick = () => {
    sp = sp === 1 ? 2 : sp === 2 ? 0.5 : 1;
    speed.textContent = sp + "×";
    app.style.setProperty("--sp", sp / PACE);
  };
  window.addEventListener("keydown", (e) => {
    if (e.target.closest("input,textarea")) return;
    if (e.key === "ArrowRight") select(at + 1);
    else if (e.key === "ArrowLeft") show(at - 1);
    else if (e.key === " ") (e.preventDefault(), play.onclick());
    else if (e.key.toLowerCase() === "c") setComment(!commenting);
    else if (e.key === "Escape") (setComment(false), draw(at));
  });
  window.addEventListener("beforeunload", (e) => mine.length && e.preventDefault());

  draw(0);
  if (D.frames.length > 1 && D.frames[0].img && !matchMedia("(prefers-reduced-motion: reduce)").matches) setTimeout(() => playAll(0), 500);
}
