// Where in the app: an address field that knows the app's pages. The page definitions already say what each page is
// called, where it lives (its route, relative to the app's address) and what it is for (its notes), so an address is
// chosen by looking, not typed from memory. Typing still works, for an address no definition has.
import { ImageOff } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api, files } from "./lib/api";
import type { PageThumb, PageView } from "./lib/types";
import { cx } from "./lib/util";
import { Pic, Popover } from "./ui";

export type Place = { key: string; /** The page it is a picture of, as the overview names it. */ page: string; name: string; address: string; route: string; notes: string; words: string; more: string; thumb: PageThumb | null; pattern: boolean; /** The part of the app it belongs to: the first word of its address. */ area: string; /** What is on it, by name: said in place of a picture when it has none yet. */ holds: string[] };

// One look at the pages serves every field on screen; it is asked for again after a while, or when a field is opened anew.
let known: { at: number; places: Promise<Place[]> } | null = null;
export const src = (t: PageThumb) => t.url ?? (t.journey ? files.shot(t.journey, t.name, t.at) : files.page(t.name, t.at));
const pathOf = (u?: string | null) => {
  try {
    const x = new URL(u ?? "", "http://x");
    return x.pathname + x.search;
  } catch {
    return null;
  }
};
export const matches = (route: string, path: string) => new RegExp("^" + route.split("/").map((s) => (s.startsWith(":") ? "[^/]+" : s === "*" ? ".*" : s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))).join("/") + "/?$").test(path.split("?")[0]);

const areaOf = (route: string) => route.split("/").filter((x) => x && !x.startsWith(":") && x !== "*")[0] ?? "start";

async function load(): Promise<Place[]> {
  const [pages, journeys] = await Promise.all([api.pages(), api.journeys().catch(() => [])]);
  const all: PageView[] = [...pages.pages, ...pages.proposals].filter((p) => !p.layer && p.route && p.route !== "/*" && !p.problem);
  const out: Place[] = all.map((p) => {
    const pattern = /[:*]/.test(p.route!);
    // A page of many ("/orders/:id") is offered at an address it was really seen at, when there is one.
    const seenAt = pattern ? pathOf(p.thumb?.url)?.split("?")[0] : null;
    return { key: p.key, page: p.key, name: p.name, route: p.route!, address: seenAt && matches(p.route!, seenAt) ? seenAt : p.route!, notes: (p.notes ?? "").split("\n")[0], words: `${p.name} ${p.route} ${p.notes ?? ""}`.toLowerCase(), more: p.elements.map((e) => e.name).join(" ").toLowerCase(), thumb: p.thumb, pattern, area: areaOf(p.route!), holds: p.elements.slice(0, 4).map((e) => e.name) };
  });
  // Addresses journeys already begin at that say more than a route does ("/inventory/fridge?view=list").
  for (const start of new Set(journeys.map((j) => j.start).filter((a) => a.startsWith("/") && a.includes("?") && !a.includes("{{")))) {
    const page = all.filter((p) => matches(p.route!, start)).sort((a, b) => a.route!.length - b.route!.length).at(-1);
    if (page && !out.some((o) => o.address === start)) out.push({ key: `${page.key} ${start}`, page: page.key, name: page.name, route: page.route!, address: start, notes: "", words: `${page.name} ${start}`.toLowerCase(), more: "", thumb: page.thumb, pattern: false, area: areaOf(page.route!), holds: page.elements.slice(0, 4).map((e) => e.name) });
  }
  // By part of the app, the way in first; inside a part, by address.
  const rank = (a: string) => (a === "start" ? "" : a);
  return out.sort((a, b) => rank(a.area).localeCompare(rank(b.area)) || a.address.localeCompare(b.address));
}
export const places = () => {
  if (!known || Date.now() - known.at > 30_000) known = { at: Date.now(), places: load().catch(() => ((known = null), [])) };
  return known.places;
};

/** The places some words find: by what a page is called, where it lives and what it is for. Only when nothing is found
 *  that way, by what is on it (nearly every page has a "Shopping" link, which says nothing about which page is meant). */
export function narrow(list: Place[], typed: string) {
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const named = list.filter((p) => words.every((w) => p.words.includes(w) || p.address.toLowerCase().includes(w)));
  return named.length ? named : list.filter((p) => words.every((w) => p.more.includes(w)));
}

type Props = { value: string; onCommit: (v: string) => void; className?: string; disabled?: boolean; placeholder?: string; "aria-label"?: string; autoFocus?: boolean; /** Tell the owner on every keystroke, for a form that reads the field as it is typed. */ live?: boolean };

export function AddressInput({ value, onCommit, className, live, ...rest }: Props) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<Place[] | null>(null);
  const [at, setAt] = useState(0);
  // Typing narrows the list; an address that is already one of them shows everything, so opening the field is browsing.
  const typed = draft.trim().toLowerCase();
  /** Typed into since it was opened: until then the whole list is shown, whatever the field holds. */
  const [narrowing, setNarrowing] = useState(false);
  const shown = useMemo(() => {
    const list = all ?? [];
    return narrowing ? narrow(list, typed) : list;
  }, [all, typed, narrowing]);
  // Opened to browse, the list starts at where the field already points; typed into, at the best match.
  useEffect(() => setAt(narrowing ? 0 : Math.max(0, shown.findIndex((p) => p.address === value))), [typed, all, narrowing]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = () => {
    setNarrowing(false);
    setOpen(true);
    void places().then(setAll);
  };
  const commit = (v: string) => {
    const next = v.trim();
    setOpen(false);
    if (next && (next !== value || live)) onCommit(next);
    else setDraft(value);
  };
  const choose = (p: Place) => {
    setDraft(p.address);
    commit(p.address);
    input.current?.blur();
  };
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => void list.current?.querySelector(".is-on")?.scrollIntoView({ block: "nearest" }), [at]);
  return (
    <>
      <input
        {...rest}
        ref={input}
        className={cx("input", className)}
        value={draft}
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onFocus={show}
        onChange={(e) => (setDraft(e.target.value), setNarrowing(true), live && onCommit(e.target.value), setOpen(true))}
        // Leaving the field keeps what was typed. Choosing from the list happens on mouse down, before this.
        onBlur={() => commit(draft)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") (e.preventDefault(), setOpen(true), setAt((i) => Math.min(shown.length - 1, i + 1)));
          else if (e.key === "ArrowUp") (e.preventDefault(), setAt((i) => Math.max(0, i - 1)));
          else if (e.key === "Enter") {
            e.stopPropagation();
            const typedAnAddress = narrowing && draft.trim().startsWith("/");
            if (open && shown[at] && !typedAnAddress) choose(shown[at]);
            else e.currentTarget.blur();
          } else if (e.key === "Escape") (e.stopPropagation(), setDraft(value), setOpen(false), requestAnimationFrame(() => input.current?.blur()));
        }}
      />
      <Popover anchor={open && (shown.length > 0 || all === null) ? input.current : null} onClose={() => setOpen(false)} className="places">
        <div ref={list} className="places-list" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {all === null && <span className="places-wait"><span className="spinner" /></span>}
          {shown.map((p, i) => (
            <Fragment key={p.key}>
              {(i === 0 || shown[i - 1].area !== p.area) && <h4 className="places-area">{p.area.replace(/[-_]+/g, " ")}</h4>}
              <button type="button" role="option" aria-selected={i === at} className={cx("place", i === at && "is-on", p.address === value && "is-now")} onMouseEnter={() => setAt(i)} onClick={() => choose(p)}>
                {/* Its picture, when a journey or a scan has taken one. Until then nothing is drawn in its place that it might not look like. */}
                <span className={cx("place-pic", !p.thumb && "is-none")}>{p.thumb ? <Pic src={src(p.thumb)} alt="" loading="lazy" /> : <ImageOff size={15} />}</span>
                <span className="place-what"><b>{p.name}</b><code>{p.address}</code>{p.notes ? <i>{p.notes}</i> : !p.thumb && p.holds.length > 0 && <i>{p.holds.join(" · ")}</i>}</span>
              </button>
            </Fragment>
          ))}
        </div>
      </Popover>
    </>
  );
}
