// Tiny static server for the exported site in out/. Clean URLs like Vercel: /guide -> guide.html.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };

export function serve(dir, port = 0) {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "");
    for (const f of [path, path + ".html", join(path, "index.html")]) {
      try {
        const body = await readFile(join(dir, f));
        res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" }).end(body);
        return;
      } catch {}
    }
    res.writeHead(404).end("not found");
  });
  return new Promise((ok) => server.listen(port, () => ok({ server, url: `http://localhost:${server.address().port}` })));
}
