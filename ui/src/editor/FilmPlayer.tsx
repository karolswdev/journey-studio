// A run's film: the whole run as one continuous video, with its steps beside it to jump to.
// Play, pause, scrub, a frame at a time either way, a quarter to full speed. The step being played is highlighted, and
// the time is shown the way a reviewer would quote it ("the tab glide is at 00:07.4").
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { files } from "../lib/api";
import type { FilmMarkers, Run } from "../lib/types";
import { cx } from "../lib/util";
import { Dialog, IconButton, Segmented, StatusDot } from "../ui";

const SPEEDS = ["0.25", "0.5", "0.75", "1"] as const;
type Speed = (typeof SPEEDS)[number];

export const timecode = (ms: number) => {
  const s = Math.max(0, ms) / 1000;
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};

export function FilmPlayer({ run, onClose, startAt }: { run: Run & { film: NonNullable<Run["film"]> }; onClose: () => void; startAt?: string | null }) {
  const film = run.film;
  const video = useRef<HTMLVideoElement>(null);
  const [markers, setMarkers] = useState<FilmMarkers | null>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>("1");
  const [failed, setFailed] = useState(false);
  const duration = film.durationMs;
  const frame = 1000 / (film.fps || 60);

  useEffect(() => {
    let on = true;
    fetch(files.film(run.id, film.markers), { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => on && setMarkers(m), () => {});
    return () => void (on = false);
  }, [run.id, film.markers]);

  // The time is followed every frame while playing, so the highlight and the clock never lag the picture.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (video.current) setNow(video.current.currentTime * 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => void (video.current && (video.current.playbackRate = Number(speed))), [speed]);

  const seek = useCallback((ms: number) => {
    const v = video.current;
    if (!v) return;
    const t = Math.max(0, Math.min(duration, ms));
    // A quarter of a frame in, so the frame shown is the one that begins at that moment and not the one before it.
    v.currentTime = Math.min(duration, t + frame / 4) / 1000;
    setNow(t);
  }, [duration, frame]);

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.paused) {
      if (v.ended || v.currentTime * 1000 >= duration - frame) v.currentTime = 0;
      void v.play();
    } else v.pause();
  }, [duration, frame]);

  const step = useCallback((n: number) => {
    video.current?.pause();
    seek((video.current?.currentTime ?? 0) * 1000 + n * frame);
  }, [seek, frame]);

  // Opened on a step: the film starts there.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !markers || !startAt) return;
    const m = markers.steps.find((x) => x.id === startAt);
    if (m) (asked.current = true), seek(m.startMs);
  }, [markers, startAt, seek]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select")) return;
      if (e.key === " " || e.key === "k") (e.preventDefault(), toggle());
      else if (e.key === "ArrowLeft" || e.key === ",") (e.preventDefault(), step(-1));
      else if (e.key === "ArrowRight" || e.key === ".") (e.preventDefault(), step(1));
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [toggle, step]);

  const current = markers?.steps.findLast((m) => now >= m.startMs - 1) ?? null;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => void list.current?.querySelector(".is-now")?.scrollIntoView({ block: "nearest" }), [current?.id]);
  const tall = film.height > film.width;

  return (
    <Dialog title={`Film of run #${run.n}`} onClose={onClose} bare className={cx("film", tall && "is-tall")}>
      <div className="film-body">
        <div className="film-stage">
          {failed ? (
            <p className="film-missing">This film cannot be played here. It is at <code>{film.file}</code> in the run's folder.</p>
          ) : (
            <video
              ref={video}
              src={files.film(run.id, film.file)}
              playsInline
              preload="auto"
              style={{ aspectRatio: `${film.width} / ${film.height}` }}
              onClick={toggle}
              onPlay={() => setPlaying(true)}
              onPause={() => (setPlaying(false), setNow((video.current?.currentTime ?? 0) * 1000))}
              onSeeked={() => !playing && setNow((video.current?.currentTime ?? 0) * 1000)}
              onError={() => setFailed(true)}
            />
          )}
          <div className="film-bar">
            <IconButton label={playing ? "Pause (space)" : "Play (space)"} onClick={toggle}>{playing ? <Pause size={16} /> : <Play size={16} />}</IconButton>
            <IconButton label="A frame back (←)" onClick={() => step(-1)}><ChevronLeft size={16} /></IconButton>
            <IconButton label="A frame on (→)" onClick={() => step(1)}><ChevronRight size={16} /></IconButton>
            <span className="film-time" aria-live="off">{timecode(now)} <span>/ {timecode(duration)}</span></span>
            <div className="film-scrub">
              <input type="range" min={0} max={duration} step={frame} value={Math.min(now, duration)} aria-label="Where in the film" onChange={(e) => (video.current?.pause(), seek(Number(e.target.value)))} />
              {markers?.steps.map((m) => <i key={m.id} className={cx(m.status === "failed" && "is-failed")} style={{ left: `${(m.startMs / duration) * 100}%` }} title={`${timecode(m.startMs)} ${m.title}`} />)}
            </div>
            <Segmented label="Speed" value={speed} onChange={setSpeed} options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))} />
          </div>
        </div>
        <aside className="film-side">
          <header>
            <b>{run.name}</b>
            <span>{run.viewport}{run.colorScheme ? ` · ${run.colorScheme}` : ""} · {film.width}×{film.height} · {film.fps} fps{film.movingFps ? ` (${Math.round(film.movingFps)} captured while moving)` : ""}</span>
          </header>
          <ol ref={list} className="film-steps">
            <li>
              <button type="button" className={cx(!current && "is-now")} onClick={() => seek(0)}>
                <span className="film-tc">{timecode(0)}</span><span>Start</span>
              </button>
            </li>
            {markers?.steps.map((m) => (
              <li key={m.id}>
                <button type="button" className={cx(current?.id === m.id && "is-now")} onClick={() => seek(m.startMs)}>
                  <span className="film-tc">{timecode(m.startMs)}</span>
                  <StatusDot status={m.status} size={7} />
                  <span>{m.index + 1}. {m.title}</span>
                </button>
              </li>
            ))}
          </ol>
          <p className="film-hint">Space plays and pauses, ← and → step one frame.</p>
        </aside>
      </div>
    </Dialog>
  );
}
