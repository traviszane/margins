// Tiny static server for dist/ (local preview). Applies dist/_headers like Cloudflare Pages does.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const root = join(process.cwd(), "dist");
const port = Number(process.env.PORT ?? 4321);
const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };

function headersFor(path: string): Record<string, string> {
  const file = join(root, "_headers");
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  let match = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      const pat = line.trim().replace(/\*/g, ".*");
      match = new RegExp(`^${pat}$`).test(path);
    } else if (match && line.trim().startsWith("!")) {
      delete out[line.trim().slice(1).trim()];
    } else if (match) {
      const [k, ...v] = line.trim().split(":");
      out[k!] = v.join(":").trim();
    }
  }
  return out;
}

createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? "/").split("?")[0]!);
  let file = normalize(join(root, url));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) {
    if (existsSync(file + ".html")) file += ".html";
    else {
      res.writeHead(404, { "content-type": types[".html"]!, ...headersFor(url) });
      return res.end(existsSync(join(root, "404.html")) ? readFileSync(join(root, "404.html")) : "Not found");
    }
  }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", ...headersFor(url) });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`Serving dist/ on http://localhost:${port}`));
