// Shared auth helpers for edge functions.
// requireUser  -> any authenticated Supabase user (valid user JWT)
// requireAdmin  -> authenticated user with role 'admin' (via has_role RPC)
// Pattern matches send-newsletter: service-role client + getUser(token) + rpc.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export class AuthError extends Error {
  status = 401;
  constructor(msg: string) {
    super(msg);
    this.name = "AuthError";
  }
}

function bearerToken(req: Request): string | null {
  const h = req.headers.get("Authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

export async function requireUser(
  req: Request,
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<{ id: string; email?: string }> {
  const token = bearerToken(req);
  if (!token) throw new AuthError("No authorization header");
  const sb = createClient(supabaseUrl, serviceRoleKey);
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) throw new AuthError("Unauthorized");
  return { id: data.user.id, email: data.user.email ?? undefined };
}

export async function requireAdmin(
  req: Request,
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<{ id: string; email?: string }> {
  const user = await requireUser(req, supabaseUrl, serviceRoleKey);
  const sb = createClient(supabaseUrl, serviceRoleKey);
  const { data: isAdmin, error } = await sb.rpc("has_role", {
    _user_id: user.id,
    _role: "admin",
  });
  if (error || !isAdmin) throw new AuthError("Unauthorized - Admin only");
  return user;
}
