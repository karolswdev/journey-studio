import { Check, ChevronDown, X } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx } from "./lib/util";

// ---- buttons ----------------------------------------------------------------------------------

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "ghost" | "danger" | "record"; size?: "sm" | "md"; icon?: ReactNode; kbd?: string; busy?: boolean };

export function Button({ variant = "default", size = "md", icon, kbd, busy, children, className, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={cx("btn", `btn-${variant}`, size === "sm" && "btn-sm", !children && "btn-icon", className)}>
      {busy ? <span className="spinner" /> : icon}
      {children && <span>{children}</span>}
      {kbd && <Kbd>{kbd}</Kbd>}
    </button>
  );
}

export function IconButton({ label, children, className, active, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={cx("iconbtn", active && "is-active", className)}>
      {children}
    </button>
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>;

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  // One thumb slides to the chosen option. It is placed without motion first, then allowed to move.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const place = () => {
      const on = root.querySelector<HTMLElement>("button.is-on");
      root.style.setProperty("--on", on ? "1" : "0");
      if (on) (root.style.setProperty("--x", `${on.offsetLeft}px`), root.style.setProperty("--w", `${on.offsetWidth}px`));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(root);
    const t = requestAnimationFrame(() => setReady(true));
    return () => (ro.disconnect(), cancelAnimationFrame(t));
  }, [value, options.length]);
  return (
    <div ref={ref} className={cx("segmented", ready && "is-ready")} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} title={o.title} disabled={o.disabled} className={cx(o.value === value && "is-on")} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---- popover + menu ---------------------------------------------------------------------------

export function Popover({ anchor, onClose, children, align = "start", className }: { anchor: HTMLElement | { x: number; y: number } | null; onClose: () => void; children: ReactNode; align?: "start" | "end"; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
    const me = ref.current.getBoundingClientRect();
    let left = align === "end" ? r.right - me.width : r.left;
    let top = r.bottom + 6;
    if (top + me.height > innerHeight - 8) top = Math.max(8, r.top - me.height - 6);
    left = Math.max(8, Math.min(left, innerWidth - me.width - 8));
    setPos({ left, top });
  }, [anchor, align, children]);
  useEffect(() => {
    if (!anchor) return;
    const down = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      if (anchor instanceof HTMLElement && anchor.contains(e.target as Node)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [anchor, onClose]);
  if (!anchor) return null;
  return createPortal(
    <div ref={ref} className={cx("popover", className)} style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? "visible" : "hidden" }}>
      {children}
    </div>,
    document.body,
  );
}

export type MenuItem = { label: ReactNode; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: ReactNode; checked?: boolean } | "divider" | { heading: string };

export function Menu({ items, onClose }: { items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <div className="menu" role="menu" ref={ref} onKeyDown={move}>
      {items.map((item, i) =>
        item === "divider" ? (
          <div key={i} className="menu-divider" />
        ) : "heading" in item ? (
          <div key={i} className="menu-heading">{item.heading}</div>
        ) : (
          <button key={i} type="button" role="menuitem" disabled={item.disabled} className={cx("menu-item", item.danger && "is-danger")} onClick={() => (onClose(), item.onSelect())}>
            <span className="menu-icon">{item.checked ? <Check size={14} /> : item.icon}</span>
            <span className="menu-label">{item.label}</span>
            {item.hint && <span className="menu-hint">{item.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}

/** A button that opens a menu. */
export function MenuButton({ items, children, label, align, className, variant }: { items: MenuItem[] | (() => MenuItem[]); children?: ReactNode; label: string; align?: "start" | "end"; className?: string; variant?: "icon" | "button" }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const toggle = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    setAnchor(anchor ? null : e.currentTarget);
  };
  return (
    <>
      {variant === "button" ? (
        <button type="button" className={cx("btn btn-default", className)} aria-haspopup="menu" aria-expanded={!!anchor} onClick={toggle}>
          <span>{children}</span>
          <ChevronDown size={14} />
        </button>
      ) : (
        <button type="button" className={cx("iconbtn", anchor && "is-active", className)} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!anchor} onClick={toggle}>
          {children}
        </button>
      )}
      <Popover anchor={anchor} onClose={() => setAnchor(null)} align={align}>
        <Menu items={typeof items === "function" ? items() : items} onClose={() => setAnchor(null)} />
      </Popover>
    </>
  );
}

// ---- dialog -----------------------------------------------------------------------------------

export function Dialog({ title, description, onClose, children, footer, wide, bare, className, from }: { title: string; description?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; /** No heading or padding: the content is the whole dialog. */ bare?: boolean; className?: string; /** Where on the screen it was asked for: it grows from there. */ from?: { x: number; y: number } | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  // Leaving is seen: the dialog draws back before it is gone. Anything inside can ask for it with leaveDialog(element).
  const leave = useCallback(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return close.current();
    setLeaving(true);
    setTimeout(() => close.current(), 170);
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (from) el.style.transformOrigin = `${from.x - el.offsetLeft}px ${from.y - el.offsetTop}px`;
    const asked = () => leave();
    el.addEventListener("dialog-leave", asked);
    return () => el.removeEventListener("dialog-leave", asked);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The latest way out, without opening the dialog anew: whoever shows it usually hands over a new function each time it
  // draws, and taking focus again on each of those pulled the caret out of whatever field was being typed in.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("[autofocus], input, textarea, select, button.btn-primary");
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") (e.stopPropagation(), leave());
      if (e.key === "Tab" && ref.current) {
        const focusable = [...ref.current.querySelectorAll<HTMLElement>("button:not(:disabled), input, textarea, select, a[href], [tabindex='0']")];
        if (!focusable.length) return;
        const i = focusable.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) (e.preventDefault(), focusable.at(-1)!.focus());
        else if (!e.shiftKey && i === focusable.length - 1) (e.preventDefault(), focusable[0].focus());
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      previous?.focus?.();
    };
  }, []);
  return createPortal(
    <div className={cx("scrim", leaving && "is-leaving")} onMouseDown={(e) => e.target === e.currentTarget && leave()}>
      <div className={cx("dialog", wide && "is-wide", bare && "is-bare", from && "is-from", className)} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        {!bare && (
          <header className="dialog-head">
            <div>
              <h2>{title}</h2>
              {description && <p>{description}</p>}
            </div>
            <IconButton label="Close" onClick={leave}><X size={16} /></IconButton>
          </header>
        )}
        {bare ? children : <div className="dialog-body">{children}</div>}
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** Asks the dialog an element sits in to leave, the way Escape does. */
export const leaveDialog = (inside: Element | null) => void inside?.closest(".dialog")?.dispatchEvent(new CustomEvent("dialog-leave"));

/** One highlight that glides to whichever option is chosen, across rows too. The group draws it from --x --y --w --h. */
export function useGlide(ref: React.RefObject<HTMLElement | null>, deps: unknown[]) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const place = () => {
      const on = root.querySelector<HTMLElement>(":scope > .is-on");
      root.style.setProperty("--on", on ? "1" : "0");
      if (on) for (const [k, v] of [["--x", on.offsetLeft], ["--y", on.offsetTop], ["--w", on.offsetWidth], ["--h", on.offsetHeight]] as const) root.style.setProperty(k, `${v}px`);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(root);
    const t = requestAnimationFrame(() => root.classList.add("is-ready"));
    return () => (ro.disconnect(), cancelAnimationFrame(t));
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---- toasts -----------------------------------------------------------------------------------

type Toast = { id: number; message: ReactNode; tone: "info" | "error" | "success" | "warn"; action?: { label: string; run: () => void } };
const ToastContext = createContext<(message: ReactNode, opts?: Partial<Omit<Toast, "id" | "message">> & { sticky?: boolean }) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function Toasts({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((message: ReactNode, opts: Partial<Omit<Toast, "id" | "message">> & { sticky?: boolean } = {}) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, message, tone: opts.tone ?? "info", action: opts.action }]);
    if (!opts.sticky) setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), opts.action ? 8000 : opts.tone === "error" ? 7000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx("toast", `is-${t.tone}`)}>
            <span>{t.message}</span>
            {t.action && (
              <button type="button" className="toast-action" onClick={() => (t.action!.run(), setToasts((all) => all.filter((x) => x.id !== t.id)))}>
                {t.action.label}
              </button>
            )}
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}><X size={13} /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// ---- small pieces -----------------------------------------------------------------------------

export function StatusDot({ status, size = 8 }: { status: string | null | undefined; size?: number }) {
  return <span className={cx("dot", `is-${status ?? "none"}`)} style={{ width: size, height: size }} aria-hidden />;
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Labeled({ label, hint, children, row }: { label: ReactNode; hint?: ReactNode; children: ReactNode; row?: boolean }) {
  return (
    <label className={cx("field", row && "is-row")}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/** A text input that commits on blur or Enter, so every keystroke is not an undo step. */
export function CommitInput({ value, onCommit, multiline, ...rest }: { value: string; onCommit: (v: string) => void; multiline?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  if (multiline)
    return <textarea className={cx("input", rest.className)} rows={3} placeholder={rest.placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} />;
  return (
    <input
      {...rest}
      className={cx("input", rest.className)}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.currentTarget.blur(), e.stopPropagation());
        if (e.key === "Escape") (setDraft(value), e.stopPropagation(), requestAnimationFrame(() => (e.target as HTMLElement).blur()));
        rest.onKeyDown?.(e);
      }}
    />
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={cx("switch", checked && "is-on")} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

/** A picture that arrives softly: its place is held, and it fades in once it has loaded. */
export function Pic({ className, ...rest }: React.ImgHTMLAttributes<HTMLImageElement>) {
  return <img {...rest} className={cx("pic", className)} ref={(el) => void (el?.complete && el.naturalWidth && el.classList.add("is-in"))} onLoad={(e) => (e.currentTarget.classList.add("is-in"), rest.onLoad?.(e))} />;
}
