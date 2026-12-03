// A project's own documents, shown as they read: headings, lists, tables, code, and flow diagrams written in Mermaid.
// Small on purpose: the documents are the project's, written by its people, and trusted as such.
import { type ReactNode, useEffect, useRef, useState } from "react";

/** A Mermaid diagram, drawn. The renderer is large, so it is fetched only when a document has a diagram. */
export function Diagram({ code }: { code: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const id = useRef("d" + Math.random().toString(36).slice(2));
  useEffect(() => {
    let live = true;
    const dark = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
    import("mermaid").then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "neutral", fontFamily: "inherit", flowchart: { htmlLabels: false, curve: "basis" } });
      const out = await mermaid.render(id.current, code);
      if (live) setSvg(out.svg);
    }).catch(() => live && setFailed(true));
    return () => void (live = false);
  }, [code]);
  if (failed) return <pre className="md-code">{code}</pre>;
  return <div className="md-diagram" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}>{svg ? undefined : <span className="spinner" />}</div>;
}

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0, m: RegExpExecArray | null, n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0], k = `${key}-${n++}`;
    if (m[1]) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={k}>{inline(t.slice(2, -2), n)}</b>);
    else if (m[3]) out.push(<em key={k}>{t.slice(1, -1)}</em>);
    else {
      const [, label, href] = /\[([^\]]+)\]\(([^)\s]+)\)/.exec(t)!;
      out.push(/^https?:\/\//.test(href) ? <a key={k} href={href} target="_blank" rel="noreferrer">{label}</a> : <span key={k} className="md-ref">{label}</span>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  while (i < lines.length) {
    const line = lines[i], k = out.length;
    if (!line.trim()) { i++; continue; }
    const fence = /^```\s*(\w*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) body.push(lines[i]);
      i++;
      out.push(fence[1] === "mermaid" ? <Diagram key={k} code={body.join("\n")} /> : <pre key={k} className="md-code">{body.join("\n")}</pre>);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { const Tag = (`h${h[1].length}`) as "h1"; out.push(<Tag key={k}>{inline(h[2])}</Tag>); i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { out.push(<hr key={k} />); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? "")) {
      const head = cells(line), rows: string[][] = [];
      for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(cells(lines[i]));
      out.push(<div key={k} className="md-table"><table><thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows.map((r, j) => <tr key={j}>{r.map((c, x) => <td key={x}>{inline(c)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={k}>{inline(body.join(" "))}</blockquote>);
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]), items: string[] = [];
      for (; i < lines.length; i++) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m) items.push(m[3]);
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items[items.length - 1] += " " + lines[i].trim();
        else break;
      }
      const List = ordered ? "ol" : "ul";
      out.push(<List key={k}>{items.map((t, j) => <li key={j}>{inline(t)}</li>)}</List>);
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*>|\s*([-*+]|\d+[.)])\s|\s*\|.*\|\s*$)/.test(lines[i]); i++) para.push(lines[i].trim());
    if (!para.length) { para.push(lines[i].trim()); i++; }
    out.push(<p key={k}>{inline(para.join(" "))}</p>);
  }
  return <div className="md">{out}</div>;
}
