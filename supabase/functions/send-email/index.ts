import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { Resend } from "npm:resend@2.0.0";
import {
  shell,
  header,
  content,
  text,
  ctaButton,
  divider,
  footer,
} from "../_shared/email-templates.ts";
import { requireAdmin, AuthError } from "../_shared/auth.ts";
import { rateLimit } from "../_shared/ratelimit.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const resend = new Resend(RESEND_API_KEY);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface SendEmailRequest {
  to: string[];
  subject: string;
  html: string;
  from?: string;
}

// Hardening: only allow senders from the brand domain (or the default).
const ALLOWED_FROM_RE = /^[^@\s]+@mabioragau\.com$/i;

function isAllowedFrom(from: string | undefined): boolean {
  if (!from) return true; // default info@mabioragau.com
  const email = from.includes("<") ? (from.match(/<([^>]+)>/)?.[1] ?? from) : from;
  return ALLOWED_FROM_RE.test(email.trim());
}

function validate(payload: SendEmailRequest): string | null {
  if (!Array.isArray(payload.to) || payload.to.length === 0 || payload.to.length > 50) {
    return "to must be an array of 1-50 addresses";
  }
  for (const addr of payload.to) {
    if (typeof addr !== "string" || addr.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) {
      return `invalid recipient address: ${addr}`;
    }
  }
  if (typeof payload.subject !== "string" || payload.subject.trim().length === 0 ||
      payload.subject.length > 200) {
    return "subject must be a non-empty string (max 200 chars)";
  }
  if (typeof payload.html !== "string" || payload.html.trim().length === 0 ||
      payload.html.length > 200_000) {
    return "html must be a non-empty string (max 200KB)";
  }
  if (payload.from !== undefined && !isAllowedFrom(payload.from)) {
    return "from must be an @mabioragau.com address";
  }
  return null;
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Hardening: admin-only relay + per-IP rate limit
    const rl = await rateLimit(req, { max: 10, windowMs: 60_000 });
    if (!rl.ok) {
      return new Response(JSON.stringify({ error: "Rate limit exceeded" }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    await requireAdmin(req, Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");

    const body: SendEmailRequest = await req.json();
    const err = validate(body);
    if (err) {
      return new Response(JSON.stringify({ error: err }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { to, subject, html } = body;
    const fromAddress = body.from || "Mabior Agau <info@mabioragau.com>";

    const wrappedHtml = html.trim().startsWith("<!DOCTYPE")
      ? html
      : shell({
          previewText: subject,
          bodyContent:
            header(subject) +
            content(html) +
            footer(),
        });

    const emailResponse = await resend.emails.send({
      from: fromAddress,
      to,
      subject,
      html: wrappedHtml,
    });

    return new Response(
      JSON.stringify({ success: true, data: emailResponse }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    const status = error instanceof AuthError ? error.status : 500;
    return new Response(
      JSON.stringify({ error: error.message || "Failed to send email" }),
      { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
};

serve(handler);
