// Shared per-IP rate limiter for edge functions.
// DB-backed (rate_limits table + bump_rate_limit RPC) so limits hold across
// isolates. Fails OPEN on DB errors — this is abuse mitigation, not a
// security boundary (auth + validation are the real gates).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function rateLimit(
  req: Request,
  opts: { max: number; windowMs: number }
): Promise<{ ok: boolean; retryAfterSec?: number }> {
  try {
    const key = `${opts.windowMs}:${clientIp(req)}`;
    const url = Deno.env.get("SUPABASE_URL");
    const srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !srv) return { ok: true }; // fail open

    const sb = createClient(url, srv);
    const { data, error } = await sb.rpc("bump_rate_limit", {
      p_key: key,
      p_window_ms: opts.windowMs,
      p_max: opts.max,
    });
    if (error) {
      console.error("rate limit rpc error:", error.message);
      return { ok: true };
    }
    if (data && data.ok === false) {
      return { ok: false, retryAfterSec: Math.max(1, Number(data.retry ?? 1)) };
    }
    return { ok: true };
  } catch (e) {
    console.error("rate limit error:", (e as Error).message);
    return { ok: true };
  }
}
