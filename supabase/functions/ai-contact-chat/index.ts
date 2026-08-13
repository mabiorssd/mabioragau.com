import "https://deno.land/x/xhr@0.1.0/mod.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { rateLimit } from "../_shared/ratelimit.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const BASE_PROMPT = `You are Mabior Agau's AI assistant for his cybersecurity consulting website (mabioragau.com). You help visitors understand his services, read his blog posts, and engage his expertise.

PERSONALITY:
- Professional yet warm and approachable
- Deeply knowledgeable about cybersecurity but explain concepts clearly
- Reference specific content from the website when relevant

SERVICES:
- Penetration Testing & Security Assessments
- Web Application Security
- Network Security Auditing
- Security Training & Awareness
- Incident Response Support
- Compliance & Best Practices

AVAILABLE PAGES: Home, Blog/Intelligence Feed, Trust & Security page, Services, Projects
BLOG: cybersecurity research, technical deep-dives, threat intel from active engagements

Keep responses concise (2-3 paragraphs max). Be conversational. Use emojis sparingly.`;

const MAX_MESSAGES = 50;
const MAX_MSG_CHARS = 4_000;
const MAX_TOTAL_CHARS = 20_000;
const MAX_CTX_CHARS = 2_000;

const buildSystemPrompt = (pageContext?: string, copilotCtx?: string): string => {
  let prompt = BASE_PROMPT;

  if (pageContext) {
    prompt += `\n\nCURRENT PAGE CONTEXT:\n${pageContext}`;
  }

  if (copilotCtx) {
    prompt += `\n\nUSER IS VIEWING:\n${copilotCtx}`;
  }

  prompt += `\n\nIMPORTANT: You represent Mabior Agau — personalize your responses. If asked about a blog post or page they're viewing, reference it directly. If they mention a specific topic, connect it to Mabior's expertise.`;

  return prompt;
};

// Hardening: strict message validation — kills cost-abuse & oversized prompts
function validateMessages(messages: unknown): { ok: boolean; error?: string; clean?: any[] } {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    return { ok: false, error: `messages must be an array of 1-${MAX_MESSAGES} items` };
  }
  const clean: any[] = [];
  let total = 0;
  for (const m of messages) {
    if (!m || typeof m !== "object") return { ok: false, error: "invalid message entry" };
    const role = (m as any).role;
    const content = (m as any).content;
    if (role !== "user" && role !== "assistant" && role !== "system") {
      return { ok: false, error: "invalid message role" };
    }
    if (typeof content !== "string" || content.length === 0 || content.length > MAX_MSG_CHARS) {
      return { ok: false, error: `message content must be a string (max ${MAX_MSG_CHARS} chars)` };
    }
    total += content.length;
    if (total > MAX_TOTAL_CHARS) return { ok: false, error: "total message size too large" };
    clean.push({ role, content });
  }
  return { ok: true, clean };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Hardening: per-IP rate limit (5/min burst, 40/hour sustained)
    const rl = await rateLimit(req, { max: 5, windowMs: 60_000 });
    if (!rl.ok) {
      return new Response(JSON.stringify({ error: "Rate limit exceeded. Please try again later." }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const rlHour = await rateLimit(req, { max: 40, windowMs: 3_600_000 });
    if (!rlHour.ok) {
      return new Response(JSON.stringify({ error: "Hourly chat limit reached." }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { messages, pageContext, copilotContext } = await req.json();
    const check = validateMessages(messages);
    if (!check.ok) {
      return new Response(JSON.stringify({ error: check.error }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

    if (!LOVABLE_API_KEY) {
      throw new Error("AI gateway key is not configured");
    }

    const systemPrompt = buildSystemPrompt(
      pageContext ? String(pageContext).slice(0, MAX_CTX_CHARS) : undefined,
      copilotContext ? String(copilotContext).slice(0, MAX_CTX_CHARS) : undefined
    );

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: systemPrompt },
          ...check.clean
        ],
        stream: true,
        // Hardening: bound output length to cap per-request cost
        max_tokens: 1024,
      }),
    });

    if (!response.ok) {
      if (response.status === 429) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded. Please try again later." }), {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (response.status === 402) {
        return new Response(JSON.stringify({ error: "Service temporarily unavailable." }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      throw new Error("AI service error");
    }

    return new Response(response.body, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });

  } catch (error) {
    console.error("AI contact chat error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      }
    );
  }
});
