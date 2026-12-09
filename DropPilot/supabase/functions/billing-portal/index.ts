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
  const origin = Deno.env.get("APP_ORIGIN");
  if (!stripeKey || !supabaseUrl || !anonKey || !serviceKey || !origin) return json({ error: "Billing is not configured." }, 503);

  const authorization = request.headers.get("Authorization");
  if (!authorization) return json({ error: "Sign in to continue." }, 401);
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Your session is invalid. Sign in again." }, 401);

  let workspaceId: string;
  try {
    const body = await request.json();
    workspaceId = body.workspaceId;
  } catch {
    return json({ error: "Choose a company workspace to manage billing." }, 400);
  }
  if (typeof workspaceId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return json({ error: "Choose a valid company workspace." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: membership, error: membershipError } = await admin.from("workspace_members")
    .select("role").eq("workspace_id", workspaceId).eq("user_id", user.id).maybeSingle();
  if (membershipError) return json({ error: "Could not verify workspace billing permissions." }, 500);
  if (membership?.role !== "owner") return json({ error: "Only the company workspace owner can manage billing." }, 403);
  const { data, error } = await admin.from("subscriptions").select("stripe_customer_id").eq("workspace_id", workspaceId).maybeSingle();
  if (error) return json({ error: "Could not retrieve billing details." }, 500);
  if (!data?.stripe_customer_id) return json({ error: "There is no Stripe customer for this account yet." }, 404);

  try {
    const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });
    const portal = await stripe.billingPortal.sessions.create({ customer: data.stripe_customer_id, return_url: origin });
    return json({ url: portal.url });
  } catch (error) {
    console.error("Stripe billing portal session creation failed", error);
    return json({ error: "Could not open billing management. Please try again." }, 502);
  }
});
