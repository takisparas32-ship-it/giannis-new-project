import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const aiKey = Deno.env.get("OPENAI_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey || !aiKey) return json({ error: "Secure AI generation is not configured." }, 503);

  const authorization = request.headers.get("Authorization");
  if (!authorization) return json({ error: "Sign in to use AI writing." }, 401);
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Your session is invalid. Sign in again." }, 401);

  const admin = createClient(supabaseUrl, serviceKey);
  let input: { kind?: string; product?: string; tone?: string; workspaceId?: string };
  try { input = await request.json(); } catch { return json({ error: "A valid writing brief is required." }, 400); }
  if (typeof input.workspaceId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.workspaceId)) {
    return json({ error: "Choose a valid company workspace." }, 400);
  }
  const { data: membership, error: membershipError } = await admin.from("workspace_members")
    .select("workspace_id").eq("workspace_id", input.workspaceId).eq("user_id", user.id).maybeSingle();
  if (membershipError) return json({ error: "Could not verify workspace membership." }, 500);
  if (!membership) return json({ error: "You are not a member of this company workspace." }, 403);
  const { data: subscription, error: planError } = await admin.from("subscriptions")
    .select("plan,status").eq("workspace_id", input.workspaceId).maybeSingle();
  if (planError) return json({ error: "Could not verify your plan." }, 500);
  if (!subscription || !["PRO", "PREMIUM"].includes(subscription.plan) || !["active", "trialing"].includes(subscription.status)) {
    return json({ error: "An active Pro or Premium subscription is required for AI writing." }, 403);
  }

  const allowedKinds = ["Product description", "Social caption", "Collection story", "Email announcement"];
  const allowedTones = ["Confident", "Playful", "Minimal", "Editorial"];
  if (!allowedKinds.includes(input.kind ?? "") || !allowedTones.includes(input.tone ?? "") ||
      typeof input.product !== "string" || input.product.trim().length < 3 || input.product.length > 2000) {
    return json({ error: "Check the writing type, voice, and brief (3–2000 characters)." }, 400);
  }

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${aiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      temperature: 0.75,
      max_tokens: 350,
      messages: [
        { role: "system", content: "You are a concise, original copywriter for independent streetwear and fashion labels. Return only useful draft copy. Do not invent product materials, performance claims, or sustainability facts not provided by the user." },
        { role: "user", content: `Write a ${input.kind} in a ${input.tone.toLowerCase()} brand voice. Use only these details; do not make unsupported factual claims:\n${input.product.trim()}` },
      ],
    }),
  });
  if (!response.ok) {
    console.error("Secure AI provider returned an error", { status: response.status });
    return json({ error: "The writing service is temporarily unavailable." }, 502);
  }
  const result = await response.json();
  const text = result.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) return json({ error: "The writing service returned no draft." }, 502);
  return json({ text: text.trim() });
});
