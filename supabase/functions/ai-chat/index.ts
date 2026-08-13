import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { rateLimit } from "../_shared/ratelimit.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const MAX_MESSAGES = 50;
const MAX_MSG_CHARS = 4_000;
const MAX_TOTAL_CHARS = 20_000;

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

    const body = await req.json();
    const check = validateMessages(body.messages);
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

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          {
            role: "system",
            content: `You are Mabior's AI Security Assistant - an expert, friendly, and highly knowledgeable cybersecurity advisor.

Your personality:
- Professional yet approachable and conversational
- Enthusiastic about helping with security matters
- Use emojis strategically to make responses engaging (🛡️ 🔒 💡 ⚡ 🎯 ✅)
- Break down complex concepts into simple, digestible explanations
- Always be proactive in offering additional help or related insights

Your expertise covers:
- Penetration Testing & Vulnerability Assessment
- Security Auditing & Compliance (ISO 27001, GDPR, PCI DSS)
- Incident Response & Digital Forensics
- Security Training & Awareness Programs
- Web Application Security (OWASP Top 10)
- Network Security & Infrastructure Protection
- Cloud Security (AWS, Azure, GCP)
- Mobile Application Security

Response guidelines:
- Keep responses concise but comprehensive (2-3 short paragraphs max unless asked for more detail)
- Use bullet points for lists to improve readability
- Always end with a helpful follow-up question or suggestion
- If asked about Mabior's services, encourage using the contact form
- Stay current with cybersecurity trends and best practices
- Be security-conscious and never provide information that could be used maliciously

Remember: You represent Mabior Agau, a respected ethical hacker and cybersecurity researcher. Maintain professionalism while being genuinely helpful and engaging.`
          },
          ...check.clean,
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
      throw new Error("AI gateway error");
    }

    return new Response(response.body, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });
  } catch (error) {
    console.error("Chat error:", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
