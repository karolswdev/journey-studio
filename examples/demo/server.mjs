// A tiny app to try Journey Studio against: `node server.mjs` serves it on http://127.0.0.1:4400.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const port = Number(process.env.PORT || 4400);
createServer(async (_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(await readFile(new URL("./index.html", import.meta.url)));
}).listen(port, "127.0.0.1", () => console.log(`Corner Shop demo on http://127.0.0.1:${port}`));
