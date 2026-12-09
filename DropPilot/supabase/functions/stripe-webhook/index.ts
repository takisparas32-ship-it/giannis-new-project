import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Stripe from "https://esm.sh/stripe@14?target=deno";
import { corsHeaders, json } from "../_shared/cors.ts";

const cryptoProvider = Stripe.createSubtleCryptoProvider();

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!stripeKey || !webhookSecret || !supabaseUrl || !serviceKey) return json({ error: "Webhook is not configured." }, 503);

  const signature = request.headers.get("stripe-signature");
  if (!signature) return json({ error: "Missing Stripe signature." }, 400);
  const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(await request.text(), signature, webhookSecret, undefined, cryptoProvider);
  } catch (error) {
    console.error("Stripe webhook signature verification failed", error);
    return json({ error: "Invalid Stripe signature." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey);
  let subscription: Stripe.Subscription | null = null;
  let userId: string | null = null;
  let workspaceId: string | null = null;
  let plan: string | null = null;
  let customerId: string | null = null;

  if (event.type === "checkout.session.completed") {
    const checkout = event.data.object as Stripe.Checkout.Session;
    if (!checkout.subscription || !checkout.client_reference_id) return json({ received: true });
    subscription = await stripe.subscriptions.retrieve(checkout.subscription as string);
    userId = checkout.metadata?.user_id ?? checkout.client_reference_id;
    workspaceId = checkout.metadata?.workspace_id ?? subscription.metadata.workspace_id ?? null;
    plan = planFromStripePrice(subscription);
    customerId = typeof checkout.customer === "string" ? checkout.customer : checkout.customer?.id ?? null;
  } else if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted" || event.type === "customer.subscription.paused" ||
      event.type === "customer.subscription.resumed") {
    subscription = event.data.object as Stripe.Subscription;
    userId = subscription.metadata.user_id ?? null;
    workspaceId = subscription.metadata.workspace_id ?? null;
    plan = planFromStripePrice(subscription);
    customerId = typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
  } else {
    return json({ received: true });
  }

  if (!workspaceId && userId) {
    const { data: membership, error } = await admin.from("workspace_members")
      .select("workspace_id").eq("user_id", userId).eq("role", "owner").maybeSingle();
    if (error) {
      console.error("Could not locate Stripe billing workspace", { eventId: event.id, message: error.message });
      return json({ error: "Could not locate the subscription workspace." }, 500);
    }
    workspaceId = membership?.workspace_id ?? null;
  }

  if (!subscription || !userId || !workspaceId || !customerId || (plan !== "PRO" && plan !== "PREMIUM")) {
    console.error("Stripe subscription event is missing its account or plan metadata", { eventId: event.id });
    return json({ error: "Subscription metadata is incomplete." }, 400);
  }

  const { error } = await admin.rpc("sync_stripe_subscription", {
    p_user_id: userId,
    p_workspace_id: workspaceId,
    p_customer_id: customerId,
    p_subscription_id: subscription.id,
    p_plan: plan,
    p_status: subscription.status,
    p_event_created: event.created,
  });
  if (error) {
    console.error("Could not save verified Stripe subscription", { eventId: event.id, message: error.message });
    return json({ error: "Could not update subscription status." }, 500);
  }
  return json({ received: true });
});

function planFromStripePrice(subscription: Stripe.Subscription): string | null {
  const priceId = subscription.items.data[0]?.price.id;
  if (priceId && priceId === Deno.env.get("STRIPE_PRO_PRICE_ID")) return "PRO";
  if (priceId && priceId === Deno.env.get("STRIPE_PREMIUM_PRICE_ID")) return "PREMIUM";
  return null;
}
