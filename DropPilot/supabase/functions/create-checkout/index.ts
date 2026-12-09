import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Stripe from "https://esm.sh/stripe@14?target=deno";
import { corsHeaders, json } from "../_shared/cors.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!stripeKey || !supabaseUrl || !anonKey || !serviceKey) return json({ error: "Billing is not configured." }, 503);

  const authorization = request.headers.get("Authorization");
  if (!authorization) return json({ error: "Sign in to continue." }, 401);
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Your session is invalid. Sign in again." }, 401);

  let plan: string;
  let workspaceId: string;
  try {
    const body = await request.json();
    plan = body.plan;
    workspaceId = body.workspaceId;
  } catch {
    return json({ error: "A valid plan and company workspace are required." }, 400);
  }
  if (plan !== "PRO" && plan !== "PREMIUM") return json({ error: "Choose a paid plan." }, 400);
  if (typeof workspaceId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return json({ error: "Choose a valid company workspace." }, 400);
  }

  const price = Deno.env.get(plan === "PRO" ? "STRIPE_PRO_PRICE_ID" : "STRIPE_PREMIUM_PRICE_ID");
  if (!price) return json({ error: `The ${plan} Stripe price is not configured.` }, 503);
  const origin = Deno.env.get("APP_ORIGIN");
  if (!origin || new URL(origin).protocol !== "https:" && new URL(origin).hostname !== "localhost") {
    return json({ error: "Set APP_ORIGIN to your trusted application URL." }, 503);
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: membership, error: membershipError } = await admin.from("workspace_members")
    .select("role").eq("workspace_id", workspaceId).eq("user_id", user.id).maybeSingle();
  if (membershipError) return json({ error: "Could not verify workspace billing permissions." }, 500);
  if (membership?.role !== "owner") return json({ error: "Only the company workspace owner can start billing." }, 403);
  const { data: existing, error: lookupError } = await admin.from("subscriptions")
    .select("stripe_customer_id,status").eq("workspace_id", workspaceId).maybeSingle();
  if (lookupError) return json({ error: "Could not retrieve billing details." }, 500);
  if (existing && ["active", "trialing", "past_due", "unpaid", "incomplete"].includes(existing.status)) {
    return json({ error: "You already have a subscription to manage. Use the billing portal to change your plan or payment method." }, 409);
  }

  const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });
  try {
    const customer = existing?.stripe_customer_id
      ? existing.stripe_customer_id
      : (await stripe.customers.create({ email: user.email, metadata: { supabase_user_id: user.id, workspace_id: workspaceId } })).id;
    const checkout = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer,
      line_items: [{ price, quantity: 1 }],
      success_url: `${origin}/?billing=processing`,
      cancel_url: `${origin}/?billing=cancelled`,
      client_reference_id: user.id,
      metadata: { user_id: user.id, workspace_id: workspaceId, plan },
      subscription_data: { metadata: { user_id: user.id, workspace_id: workspaceId, plan } },
      allow_promotion_codes: true,
    });
    if (!checkout.url) return json({ error: "Stripe did not return a checkout URL." }, 502);
    return json({ url: checkout.url });
  } catch (error) {
    console.error("Stripe checkout session creation failed", error);
    return json({ error: "Could not start secure checkout. Please try again." }, 502);
  }
});
