// Cloudflare Pages Functions entry. Only /api/* and /@* reach here (see dist/_routes.json);
// everything else is served as static files.
import { handle, type Env } from "../apps/server/src/server.js";

export const onRequest: PagesFunction<Env> = ({ request, env }) => handle(request, env);
