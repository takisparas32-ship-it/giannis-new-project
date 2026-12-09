import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const origin = Deno.env.get("APP_ORIGIN");
  if (!supabaseUrl || !anonKey || !serviceKey || !origin) return json({ error: "Workspace invitations are not configured." }, 503);

  const authorization = request.headers.get("Authorization");
  if (!authorization) return json({ error: "Sign in to continue." }, 401);
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Your session is invalid. Sign in again." }, 401);

  let workspaceId: string;
  let email: string;
  let role: "admin" | "member";
  let invalidRole = false;
  try {
    const body = await request.json();
    workspaceId = String(body.workspaceId ?? "");
    email = String(body.email ?? "").trim().toLowerCase();
    invalidRole = body.role !== undefined && body.role !== "admin" && body.role !== "member";
    role = body.role === "admin" ? "admin" : "member";
  } catch {
    return json({ error: "A valid workspace invitation is required." }, 400);
  }
  if (invalidRole) return json({ error: "Choose a valid workspace role." }, 400);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId) ||
      email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: "Enter a valid company workspace and email address." }, 400);
  }
  if (email === user.email?.toLowerCase()) return json({ error: "You are already a member of this workspace." }, 409);

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: membership, error: membershipError } = await admin.from("workspace_members")
    .select("role").eq("workspace_id", workspaceId).eq("user_id", user.id).maybeSingle();
  if (membershipError) return json({ error: "Could not verify workspace permissions." }, 500);
  if (!membership) return json({ error: "You are not a member of this company workspace." }, 403);
  if (!["owner", "admin"].includes(membership.role)) return json({ error: "Only workspace managers can invite teammates." }, 403);
  if (role === "admin" && membership.role !== "owner") return json({ error: "Only the workspace owner can assign admin access." }, 403);

  const { data: subscription, error: subscriptionError } = await admin.from("subscriptions")
    .select("plan,status").eq("workspace_id", workspaceId).maybeSingle();
  if (subscriptionError) return json({ error: "Could not verify the workspace plan." }, 500);
  if (subscription?.plan !== "PREMIUM" || !["active", "trialing"].includes(subscription.status)) {
    return json({ error: "Team invitations are available on an active Premium plan." }, 403);
  }

  const { data: existingMember, error: existingMemberError } = await admin.from("workspace_members")
    .select("user_id").eq("workspace_id", workspaceId).eq("email", email).maybeSingle();
  if (existingMemberError) return json({ error: "Could not check the workspace member list." }, 500);
  if (existingMember) return json({ error: "That email is already a member of this workspace." }, 409);

  const { data: workspace, error: workspaceError } = await admin.from("workspaces")
    .select("name").eq("id", workspaceId).single();
  if (workspaceError) return json({ error: "Could not load the company workspace." }, 500);

  const { data: invitation, error: invitationError } = await admin.from("workspace_invitations")
    .insert({ workspace_id: workspaceId, workspace_name: workspace.name, email, role, invited_by: user.id })
    .select("id").single();
  if (invitationError) {
    if (invitationError.code === "23505") return json({ error: "An invitation for that email is already pending." }, 409);
    console.error("Could not save workspace invitation", invitationError.message);
    return json({ error: "Could not create the workspace invitation." }, 500);
  }

  const { error: sendError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: origin,
    data: { droppilot_workspace_invite: true },
  });
  if (sendError) {
    if (sendError.code === "email_exists" || sendError.message.toLowerCase().includes("already registered")) {
      return json({ invitationId: invitation.id, sent: false, needsAcceptance: true });
    }
    await admin.from("workspace_invitations").delete().eq("id", invitation.id);
    console.error("Could not send workspace invitation", sendError.message);
    return json({ error: "Could not send the invitation email. Check Supabase Auth email settings." }, 502);
  }

  return json({ invitationId: invitation.id, sent: true, needsAcceptance: false });
});
