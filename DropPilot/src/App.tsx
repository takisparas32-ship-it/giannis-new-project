import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight, ArrowUpRight, Bell, Box, CalendarDays, Check, ChevronDown,
  ChevronRight, CircleHelp, ClipboardList, CreditCard, FileText, Filter,
  LayoutDashboard, LockKeyhole, LogOut, Menu, MoreHorizontal, Package, Plus, Search, Settings, Shirt,
  ShoppingBag, Sparkles, Sprout, Tag, Truck, Users, Wallet, WandSparkles,
  X, type LucideIcon,
} from "lucide-react";
import { cloudConfigured, supabase } from "./lib/supabase";

type Section = "Overview" | "Products" | "Collections" | "Inventory" | "Launch Calendar" | "Tasks" | "Sales" | "Suppliers" | "AI Copy Studio" | "Settings";
type Item = { id: string; type: string; data: Record<string, string>; user_id?: string; updated_at?: string };
type Plan = "FREE" | "PRO" | "PREMIUM";
type Toast = { message: string; kind: "success" | "error" | "info" };
type WorkspaceRole = "owner" | "admin" | "member";
type Workspace = { id: string; name: string; role: WorkspaceRole };
type WorkspaceMember = { user_id: string; email: string; role: WorkspaceRole; created_at: string };
type WorkspaceInvitation = { id: string; workspace_id: string; workspace_name: string; email: string; role: "admin" | "member"; expires_at: string; accepted_at: string | null };
const requiredPlan: Partial<Record<Section, Plan>> = {
  Collections: "PRO", Tasks: "PRO", Sales: "PRO", Suppliers: "PRO", "AI Copy Studio": "PRO",
};

type SectionConfig = { icon: LucideIcon; title: string; description: string; columns: string[]; fields: string[] };

const navigation: { name: Section; icon: LucideIcon }[] = [
  { name: "Overview", icon: LayoutDashboard },
  { name: "Products", icon: Shirt },
  { name: "Collections", icon: Tag },
  { name: "Inventory", icon: Package },
  { name: "Launch Calendar", icon: CalendarDays },
  { name: "Tasks", icon: ClipboardList },
  { name: "Sales", icon: Wallet },
  { name: "Suppliers", icon: Truck },
  { name: "AI Copy Studio", icon: WandSparkles },
  { name: "Settings", icon: Settings },
];

const configs: Partial<Record<Section, SectionConfig>> = {
  Products: { icon: Shirt, title: "Products", description: "Every piece, from first sketch to final drop.", columns: ["Product", "SKU", "Price", "Status"], fields: ["name", "sku", "price", "status"] },
  Collections: { icon: Tag, title: "Collections", description: "Bring your next story together, piece by piece.", columns: ["Collection", "Season", "Launch date", "Status"], fields: ["name", "season", "launchDate", "status"] },
  Inventory: { icon: Package, title: "Inventory", description: "Keep every size, color, and location in check.", columns: ["Product", "SKU", "On hand", "Reorder at"], fields: ["name", "sku", "quantity", "reorderAt"] },
  "Launch Calendar": { icon: CalendarDays, title: "Launch Calendar", description: "Make every drop a moment worth showing up for.", columns: ["Launch", "Date", "Channel", "Status"], fields: ["name", "date", "channel", "status"] },
  Tasks: { icon: ClipboardList, title: "Tasks", description: "Keep the whole drop moving in the right direction.", columns: ["Task", "Due date", "Owner", "Status"], fields: ["name", "dueDate", "owner", "status"] },
  Sales: { icon: Wallet, title: "Sales", description: "A clear view of what's moving your brand forward.", columns: ["Order", "Channel", "Amount", "Date"], fields: ["name", "channel", "amount", "date"] },
  Suppliers: { icon: Truck, title: "Suppliers", description: "The people and partners behind every great piece.", columns: ["Supplier", "Category", "Contact", "Lead time"], fields: ["name", "category", "contact", "leadTime"] },
};

const planFeatures: Record<Plan, string[]> = {
  FREE: ["Basic dashboard", "Up to 25 products", "Basic inventory management", "Basic launch calendar"],
  PRO: ["Expanded product catalog", "Advanced inventory & sales analytics", "Collections & supplier management", "AI writing tools"],
  PREMIUM: ["Everything in Pro", "Team collaboration", "Automatic low-stock restock tasks"],
};
const plans: { name: Plan; price: string; tagline: string }[] = [
  { name: "FREE", price: "€0", tagline: "Find your flow." },
  { name: "PRO", price: "€29", tagline: "Make every drop count." },
  { name: "PREMIUM", price: "€79", tagline: "Build what's next." },
];

function readLocalItems(): Item[] {
  return JSON.parse(localStorage.getItem("droppilot-items") ?? "[]") as Item[];
}

function makeId(): string { return crypto.randomUUID(); }

function App() {
  const [section, setSection] = useState<Section>("Overview");
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<Toast | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [dialog, setDialog] = useState<"item" | "auth" | "profile" | "help" | "workspace" | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Item | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [session, setSession] = useState<{ user: { id: string; email?: string } } | null>(null);
  const [authReady, setAuthReady] = useState(!cloudConfigured);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([]);
  const [workspaceInvitations, setWorkspaceInvitations] = useState<WorkspaceInvitation[]>([]);
  const [plan, setPlan] = useState<Plan>("FREE");
  const [brandName, setBrandName] = useState(() => localStorage.getItem("droppilot-brand") || "Your brand");
  const [authMode, setAuthMode] = useState<"signIn" | "signUp" | "resetPassword" | "updatePassword">("signIn");
  const [working, setWorking] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const authUserId = useRef<string | null>(null);

  const notify = useCallback((message: string, kind: Toast["kind"] = "success") => {
    setToast({ message, kind });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const loadWorkspaces = useCallback(async (preferredId?: string) => {
    if (!supabase || !session) {
      setWorkspaces([]);
      setActiveWorkspace(null);
      setWorkspaceMembers([]);
      setWorkspaceInvitations([]);
      return;
    }
    const { data, error } = await supabase.from("workspace_members")
      .select("workspace_id,role,workspace:workspaces(name)")
      .eq("user_id", session.user.id);
    if (error) {
      notify("Could not load your company workspaces.", "error");
      return;
    }
    const available = ((data ?? []) as Array<{ workspace_id: string; role: WorkspaceRole; workspace: { name: string } | null }>)
      .filter((entry) => Boolean(entry.workspace))
      .map((entry) => ({ id: entry.workspace_id, name: entry.workspace!.name, role: entry.role }));
    setWorkspaces(available);
    const savedId = preferredId ?? localStorage.getItem("droppilot-workspace-id");
    const selected = available.find((workspace) => workspace.id === savedId) ?? available.find((workspace) => workspace.role === "owner") ?? available[0] ?? null;
    setActiveWorkspace(selected);
    if (selected) {
      localStorage.setItem("droppilot-workspace-id", selected.id);
      setBrandName(selected.name);
    } else {
      notify("Your account is not connected to a company workspace. Contact your workspace owner or administrator.", "error");
    }
  }, [session, notify]);

  const loadTeam = useCallback(async () => {
    if (!supabase || !session || !activeWorkspace) {
      setWorkspaceMembers([]);
      setWorkspaceInvitations([]);
      return;
    }
    const { data: members, error: memberError } = await supabase.from("workspace_members")
      .select("user_id,email,role,created_at")
      .eq("workspace_id", activeWorkspace.id)
      .order("created_at", { ascending: true });
    if (memberError) {
      notify("Could not load company members.", "error");
      return;
    }
    const manager = activeWorkspace.role === "owner" || activeWorkspace.role === "admin";
    const memberInviteQuery = manager
      ? supabase.from("workspace_invitations").select("id,workspace_id,workspace_name,email,role,expires_at,accepted_at").eq("workspace_id", activeWorkspace.id).is("accepted_at", null).gt("expires_at", new Date().toISOString())
      : Promise.resolve({ data: [], error: null });
    const receivedInviteQuery = session.user.email
      ? supabase.from("workspace_invitations").select("id,workspace_id,workspace_name,email,role,expires_at,accepted_at").eq("email", session.user.email.toLowerCase()).is("accepted_at", null).gt("expires_at", new Date().toISOString())
      : Promise.resolve({ data: [], error: null });
    const [managerInvites, receivedInvites] = await Promise.all([memberInviteQuery, receivedInviteQuery]);
    if (managerInvites.error || receivedInvites.error) {
      notify("Could not load workspace invitations.", "error");
      return;
    }
    const uniqueInvites = new Map<string, WorkspaceInvitation>();
    for (const invite of [...(managerInvites.data ?? []), ...(receivedInvites.data ?? [])] as WorkspaceInvitation[]) uniqueInvites.set(invite.id, invite);
    setWorkspaceMembers((members ?? []) as WorkspaceMember[]);
    setWorkspaceInvitations([...uniqueInvites.values()]);
  }, [session, activeWorkspace, notify]);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      if (supabase && session && activeWorkspace) {
        const { data, error } = await supabase.from("workspace_items").select("id,type,data,updated_at,user_id").eq("workspace_id", activeWorkspace.id).order("updated_at", { ascending: false });
        if (error) throw error;
        setItems((data ?? []) as Item[]);
      } else if (!cloudConfigured) {
        setItems(readLocalItems());
      } else {
        setItems([]);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load workspace data.", "error");
    } finally { setLoading(false); }
  }, [session, activeWorkspace, notify]);

  const loadPlan = useCallback(async () => {
    if (!supabase || !session || !activeWorkspace) { setPlan("FREE"); return; }
    setPlan("FREE");
    const { data, error } = await supabase.from("subscriptions").select("plan,status").eq("workspace_id", activeWorkspace.id).maybeSingle();
    if (error) { notify("Could not verify your subscription with the payment provider.", "error"); return; }
    setPlan(data?.status === "active" || data?.status === "trialing" ? (data.plan as Plan) : "FREE");
  }, [session, activeWorkspace, notify]);

  useEffect(() => {
    if (!supabase) { setLoading(false); setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) notify("Could not restore your sign-in session.", "error");
      authUserId.current = data.session?.user.id ?? null;
      setSession(data.session ? { user: { id: data.session.user.id, email: data.session.user.email } } : null);
      if (typeof data.session?.user.user_metadata?.brand_name === "string") setBrandName(data.session.user.user_metadata.brand_name);
      setAuthReady(true);
    }).catch((error: unknown) => {
      notify(error instanceof Error ? error.message : "Could not restore your sign-in session.", "error");
      setAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, current) => {
      const nextUserId = current?.user.id ?? null;
      if (authUserId.current !== nextUserId) {
        authUserId.current = nextUserId;
        setWorkspaces([]);
        setActiveWorkspace(null);
        setWorkspaceMembers([]);
        setWorkspaceInvitations([]);
        setItems([]);
        setPlan("FREE");
      }
      setSession(current ? { user: { id: current.user.id, email: current.user.email } } : null);
      setAuthReady(true);
      if (typeof current?.user.user_metadata?.brand_name === "string") setBrandName(current.user.user_metadata.brand_name);
      if (event === "SIGNED_IN" && current?.user.user_metadata?.droppilot_workspace_invite === true &&
          current.user.user_metadata?.droppilot_password_set !== true) {
        setAuthMode("updatePassword");
        setDialog("auth");
      }
      if (event === "PASSWORD_RECOVERY") {
        setAuthMode("updatePassword");
        setDialog("auth");
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [notify]);

  useEffect(() => { void loadWorkspaces(); }, [loadWorkspaces]);
  useEffect(() => { void loadTeam(); }, [loadTeam]);
  useEffect(() => { void loadItems(); void loadPlan(); }, [loadItems, loadPlan]);
  useEffect(() => {
    const billingResult = new URLSearchParams(window.location.search).get("billing");
    if (!billingResult) return;
    notify(billingResult === "processing"
      ? "Returned from Stripe. Your plan updates only after Stripe verifies the subscription."
      : "Checkout was cancelled. No subscription was created.", "info");
    window.history.replaceState({}, "", window.location.pathname);
  }, [notify]);
  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".global-search input")?.focus();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const sectionItems = useMemo(() => items.filter((item) => item.type === section.toLowerCase()), [items, section]);
  const globalResults = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? items.filter((item) => Object.values(item.data).some((value) => value.toLowerCase().includes(needle))).slice(0, 6) : [];
  }, [items, query]);
  const filteredItems = useMemo(() => sectionItems.filter((item) => {
    const matchesText = Object.values(item.data).some((value) => value.toLowerCase().includes(query.toLowerCase()));
    return matchesText && (statusFilter === "All" || item.data.status === statusFilter);
  }), [sectionItems, query, statusFilter]);
  const products = items.filter((item) => item.type === "products");
  const inventory = items.filter((item) => item.type === "inventory");
  const tasks = items.filter((item) => item.type === "tasks");
  const upcoming = items.filter((item) => item.type === "launch calendar").sort((a, b) => (a.data.date ?? "").localeCompare(b.data.date ?? "")).slice(0, 3);
  const totalUnits = inventory.reduce((sum, item) => sum + (Number(item.data.quantity) || 0), 0);

  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const data = Object.fromEntries([...formData.entries()].map(([key, value]) => [key, String(value).trim()]));
    if (Object.values(data).some((value) => !value)) { notify("Please complete every field."); return; }
    if (section === "Products" && plan === "FREE" && !editing && products.length >= 25) {
      notify("The Free catalog includes up to 25 products. Explore Pro to expand it.", "info");
      setDialog(null); setSection("Settings"); return;
    }
    const type = section.toLowerCase();
    const nextItem: Item = { id: editing?.id ?? makeId(), type, data };
    setWorking(true);
    try {
      if (supabase && session && activeWorkspace) {
        const { error } = await supabase.from("workspace_items").upsert({
          ...nextItem,
          user_id: editing?.user_id ?? session.user.id,
          workspace_id: activeWorkspace.id,
        });
        if (error) throw error;
      } else if (cloudConfigured) {
        throw new Error("Sign in and select a company workspace before saving.");
      } else {
        const next = editing ? items.map((item) => item.id === editing.id ? nextItem : item) : [nextItem, ...items];
        localStorage.setItem("droppilot-items", JSON.stringify(next));
      }
      if (supabase && session && activeWorkspace) await loadItems();
      else setItems((current) => editing ? current.map((item) => item.id === editing.id ? nextItem : item) : [nextItem, ...current]);
      setDialog(null); setEditing(null); notify(editing ? "Changes saved." : "Added to your workspace.");
    } catch (error) { notify(error instanceof Error ? error.message : "Could not save your changes.", "error"); }
    finally { setWorking(false); }
  }

  async function removeItem(item: Item) {
    setWorking(true);
    try {
      if (supabase && session && activeWorkspace) {
        const { error } = await supabase.from("workspace_items").delete().eq("id", item.id);
        if (error) throw error;
      } else if (cloudConfigured) {
        throw new Error("Sign in and select a company workspace before deleting.");
      } else {
        const next = items.filter((entry) => entry.id !== item.id);
        localStorage.setItem("droppilot-items", JSON.stringify(next));
      }
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setConfirmDelete(null); notify("Item deleted.");
    } catch (error) { notify(error instanceof Error ? error.message : "Could not delete the item.", "error"); }
    finally { setWorking(false); }
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) { notify("Add your Supabase URL and anon key to enable authentication."); return; }
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    if (authMode === "resetPassword") {
      setWorking(true);
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
        if (error) throw error;
        setDialog(null);
        setAuthMode("signIn");
        notify("If an account exists for that email, a password reset link is on its way.", "info");
      } catch (error) {
        notify(error instanceof Error ? error.message : "Could not request a password reset.", "error");
      } finally { setWorking(false); }
      return;
    }
    const password = String(form.get("password"));
    if (authMode === "updatePassword") {
      setWorking(true);
      try {
        const { error } = await supabase.auth.updateUser({ password, data: { droppilot_password_set: true } });
        if (error) throw error;
        setDialog(null);
        setAuthMode("signIn");
        notify("Your password has been updated.");
      } catch (error) {
        notify(error instanceof Error ? error.message : "Could not update your password.", "error");
      } finally { setWorking(false); }
      return;
    }
    const companyName = String(form.get("brandName") ?? "").trim();
    if (authMode === "signUp" && (companyName.length < 2 || companyName.length > 80)) {
      notify("Company or brand name must be between 2 and 80 characters.", "error");
      return;
    }
    setWorking(true);
    try {
      const result = authMode === "signUp"
        ? await supabase.auth.signUp({ email, password, options: { data: { brand_name: companyName } } })
        : await supabase.auth.signInWithPassword({ email, password });
      if (result.error) { notify(result.error.message, "error"); return; }
      if (authMode === "signUp" && !result.data.session) {
        setDialog(null);
        setAuthMode("signIn");
        notify("Company workspace created. Check your inbox to confirm your email, then sign in.", "info");
      }
      else { setDialog(null); setAuthMode("signIn"); notify(authMode === "signUp" ? "Account created." : "Welcome back."); }
    } catch (error) { notify(error instanceof Error ? error.message : "Could not sign in.", "error"); }
    finally { setWorking(false); }
  }

  async function signOut() {
    if (!supabase) return;
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      notify("Signed out.");
    } catch (error) { notify(error instanceof Error ? error.message : "Could not sign out.", "error"); }
  }

  async function subscribe(nextPlan: Plan) {
    if (nextPlan === "FREE") { notify("You’re already on Free. Cancel any paid plan in the billing portal."); return; }
    if (!supabase || !session || !activeWorkspace) { setDialog("auth"); notify("Sign in to start a subscription."); return; }
    if (activeWorkspace.role !== "owner") { notify("Only the company workspace owner can start a subscription.", "error"); return; }
    setWorking(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", { body: { plan: nextPlan, workspaceId: activeWorkspace.id } });
      if (error || !data?.url) { notify(error?.message ?? "Could not start secure checkout. Check Stripe setup.", "error"); return; }
      window.location.assign(data.url as string);
    } catch (error) { notify(error instanceof Error ? error.message : "Could not start secure checkout.", "error"); }
    finally { setWorking(false); }
  }

  async function openBillingPortal() {
    if (!supabase || !session || !activeWorkspace) { setDialog("auth"); notify("Sign in to manage billing."); return; }
    if (activeWorkspace.role !== "owner") { notify("Only the company workspace owner can manage billing.", "error"); return; }
    setWorking(true);
    try {
      const { data, error } = await supabase.functions.invoke("billing-portal", { body: { workspaceId: activeWorkspace.id } });
      if (error || !data?.url) { notify(error?.message ?? "Billing portal is not available yet.", "error"); return; }
      window.location.assign(data.url as string);
    } catch (error) { notify(error instanceof Error ? error.message : "Could not open billing management.", "error"); }
    finally { setWorking(false); }
  }

  async function saveBrandName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const nextName = String(formData.get("brandName") ?? "").trim();
    if (nextName.length < 2 || nextName.length > 80) { notify("Company or brand name must be between 2 and 80 characters.", "error"); return; }
    setWorking(true);
    try {
      if (supabase && session && activeWorkspace) {
        if (!["owner", "admin"].includes(activeWorkspace.role)) throw new Error("Ask the company owner or an administrator to rename this workspace.");
        const { error } = await supabase.from("workspaces").update({ name: nextName }).eq("id", activeWorkspace.id).select("id").single();
        if (error) throw error;
      } else if (cloudConfigured) {
        throw new Error("Sign in and select a company workspace before editing its profile.");
      } else {
        localStorage.setItem("droppilot-brand", nextName);
      }
      if (activeWorkspace) {
        const renamed = { ...activeWorkspace, name: nextName };
        setActiveWorkspace(renamed);
        setWorkspaces((current) => current.map((workspace) => workspace.id === renamed.id ? renamed : workspace));
      }
      setBrandName(nextName); setDialog(null); notify("Workspace profile updated.");
    } catch (error) { notify(error instanceof Error ? error.message : "Could not update your workspace profile.", "error"); }
    finally { setWorking(false); }
  }

  function switchWorkspace(workspace: Workspace) {
    if (activeWorkspace?.id !== workspace.id) {
      setItems([]);
      setWorkspaceMembers([]);
      setWorkspaceInvitations([]);
      setPlan("FREE");
    }
    setActiveWorkspace(workspace);
    setBrandName(workspace.name);
    localStorage.setItem("droppilot-workspace-id", workspace.id);
    setDialog(null);
    setMobileMenu(false);
  }

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !session || !activeWorkspace) { notify("Sign in and select a company workspace first.", "error"); return; }
    if (plan !== "PREMIUM" || !["owner", "admin"].includes(activeWorkspace.role)) {
      notify("An active Premium plan and workspace manager access are required to invite teammates.", "error");
      return;
    }
    const formElement = event.currentTarget;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    const role = String(form.get("role") ?? "member");
    if (!email || (role !== "member" && role !== "admin")) { notify("Enter a valid teammate email and role.", "error"); return; }
    setWorking(true);
    try {
      const { data, error } = await supabase.functions.invoke("invite-member", {
        body: { workspaceId: activeWorkspace.id, email, role },
      });
      if (error || !data?.invitationId) throw new Error(error?.message ?? "Could not create the workspace invitation.");
      await loadTeam();
      notify(data.needsAcceptance
        ? "Invitation saved. Ask this person to sign in and accept it in Settings."
        : "Invitation email sent. They’ll join after accepting it.", data.needsAcceptance ? "info" : "success");
      formElement.reset();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not invite this teammate.", "error");
    } finally { setWorking(false); }
  }

  async function acceptInvitation(invitation: WorkspaceInvitation) {
    if (!supabase) return;
    setWorking(true);
    try {
      const { data, error } = await supabase.rpc("accept_workspace_invitation", { p_invitation_id: invitation.id });
      if (error) throw error;
      setItems([]);
      setWorkspaceMembers([]);
      setWorkspaceInvitations([]);
      setPlan("FREE");
      await loadWorkspaces(typeof data === "string" ? data : invitation.workspace_id);
      setDialog(null);
      notify(`You joined ${invitation.workspace_name}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not accept this invitation.", "error");
    } finally { setWorking(false); }
  }

  async function removeMember(member: WorkspaceMember) {
    if (!supabase || !activeWorkspace || member.role === "owner") return;
    if (!window.confirm(`Remove ${member.email} from ${activeWorkspace.name}? They will lose access to this company workspace.`)) return;
    setWorking(true);
    try {
      const { error } = await supabase.rpc("remove_workspace_member", {
        p_workspace_id: activeWorkspace.id,
        p_user_id: member.user_id,
      });
      if (error) throw error;
      await loadTeam();
      notify("Workspace member removed.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not remove this workspace member.", "error");
    } finally { setWorking(false); }
  }

  async function cancelInvitation(invitation: WorkspaceInvitation) {
    if (!supabase) return;
    if (!window.confirm(`Cancel the pending invitation for ${invitation.email}?`)) return;
    setWorking(true);
    try {
      const { error } = await supabase.rpc("cancel_workspace_invitation", { p_invitation_id: invitation.id });
      if (error) throw error;
      await loadTeam();
      notify("Invitation cancelled.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not cancel this invitation.", "error");
    } finally { setWorking(false); }
  }

  function chooseSection(next: Section) { setSection(next); setQuery(""); setStatusFilter("All"); setMobileMenu(false); }
  function startItem(target: Section) {
    if (target === "Products" && plan === "FREE" && products.length >= 25) {
      notify("The Free catalog includes up to 25 products. Explore Pro to expand it.", "info");
      setSection("Settings"); return;
    }
    setSection(target); setEditing(null); setDialog("item");
  }
  function addNew() {
    if (!configs[section]) { startItem("Products"); return; }
    startItem(section);
  }

  const lockedSection = requiredPlan[section];
  const locked = Boolean(lockedSection && planRank(plan) < planRank(lockedSection));

  if (cloudConfigured && !authReady) {
    return <main className="auth-entry-loading" role="status"><span className="auth-entry-spinner" /><p>Checking your secure session…</p></main>;
  }
  if (cloudConfigured && authReady && !session) {
    return <main className="auth-entry">
      <section className="auth-entry-story">
        <a className="auth-entry-brand" href="#" aria-label="DropPilot">
          <span><Sprout size={19} /></span><strong>drop<span>pilot</span><small>APPAREL BRAND OS</small></strong>
        </a>
        <div className="auth-entry-message">
          <p className="eyebrow"><span className="live-dot" /> YOUR BRAND, IN MOTION</p>
          <h1>Make room for<br />what’s <em>next.</em></h1>
          <p>Products, stock, launches, and the details behind your next great drop—all in one considered workspace.</p>
          <div className="auth-entry-promise"><Sparkles size={17} /><span><strong>One workspace. Your whole drop.</strong><small>Plan thoughtfully. Keep the moving parts moving.</small></span></div>
        </div>
        <p className="auth-entry-slogan">DROP SMARTER. BUILD YOUR CULTURE.</p>
      </section>
      <section className="auth-entry-form">
        <AuthDialog fullPage mode={authMode} working={working} onMode={setAuthMode} onClose={() => undefined} onSubmit={authenticate} />
        <p className="auth-entry-footer">Private company workspaces · Secure sign-in</p>
      </section>
    </main>;
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}>
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); chooseSection("Overview"); }}>
          <span className="brand-mark"><Sprout size={19} strokeWidth={2.2} /></span>
          <span className="brand-name">drop<span>pilot</span></span>
          <button className="icon-btn sidebar-close" aria-label="Close menu" onClick={() => setMobileMenu(false)}><X size={18} /></button>
        </a>
        <button className="workspace-switch" onClick={() => cloudConfigured && session ? setDialog("workspace") : cloudConfigured ? setDialog("auth") : setDialog("profile")}><span className="workspace-avatar">{brandName.slice(0, 1).toUpperCase()}</span><span className="workspace-copy"><strong>{brandName}</strong><small>{activeWorkspace ? `${activeWorkspace.role} workspace` : "Independent brand"}</small></span><ChevronDown size={15} /></button>
        <p className="nav-label">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {navigation.map(({ name, icon: Icon }) => (
            <button key={name} className={`nav-item ${section === name ? "active" : ""}`} aria-current={section === name ? "page" : undefined} onClick={() => chooseSection(name)}>
              <Icon size={17} strokeWidth={1.8} /><span>{name}</span>{name === "Tasks" && tasks.filter((item) => item.data.status !== "Done").length > 0 && <span className="nav-count">{tasks.filter((item) => item.data.status !== "Done").length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="plan-card">
            <span className="plan-icon"><Sparkles size={15} /></span>
            <p><strong>{plan} plan</strong><small>{plan === "FREE" ? "Your next big thing starts here." : "Your brand is in good hands."}</small></p>
            {plan !== "PREMIUM" && <button onClick={() => chooseSection("Settings")}>Explore plans <ArrowRight size={13} /></button>}
          </div>
          <div className="account-actions">
          <button className="profile-button" onClick={() => session ? setDialog("profile") : setDialog("auth")}>
            <span className="profile-avatar">{session?.user.email?.slice(0, 1).toUpperCase() ?? brandName.slice(0, 1).toUpperCase()}</span>
            <span className="profile-copy"><strong>{session?.user.email ?? brandName}</strong><small>{cloudConfigured ? session ? "Cloud workspace" : "Sign in to sync" : "Saved on this device"}</small></span>
            {session ? <Settings size={15} /> : <ChevronDown size={15} />}
          </button>
          {session && <button className="icon-btn signout-button" aria-label="Sign out" onClick={() => void signOut()}><LogOut size={15} /></button>}
          </div>
        </div>
      </aside>
      {mobileMenu && <button className="scrim" aria-label="Close navigation" onClick={() => setMobileMenu(false)} />}
      <main className="main-area">
        <header className="topbar">
          <button className="icon-btn mobile-menu-button" aria-label="Open menu" onClick={() => setMobileMenu(true)}><Menu size={20} /></button>
          <div className="breadcrumbs"><span>{brandName}</span><ChevronRight size={14} /><strong>{section}</strong></div>
          <div className="top-actions">
            <div className="search-wrap"><label className="global-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search anything..." aria-label="Search workspace" /><kbd>⌘ K</kbd></label>{query.trim() && <div className="global-results" role="listbox" aria-label="Search results">{globalResults.length ? globalResults.map((item) => <button key={item.id} role="option" onClick={() => { const destination = sectionForType(item.type); setSection(destination); setQuery(item.data.name || query); setMobileMenu(false); }}><span className="search-result-icon"><Search size={13} /></span><span><strong>{item.data.name || "Untitled item"}</strong><small>{sectionForType(item.type)}</small></span><ArrowRight size={14} /></button>) : <p>No matching items yet.</p>}</div>}</div>
            <button className="icon-btn notification-btn" aria-label="Notifications" onClick={() => notify("You’re all caught up.")}><Bell size={18} /><i /></button>
            {!cloudConfigured && <button className="button button-outline top-signin" onClick={() => setDialog("help")}>Connect cloud</button>}
            {cloudConfigured && !session && <button className="button button-dark top-signin" onClick={() => setDialog("auth")}>Sign in</button>}
          </div>
        </header>
        <div className="content">
          {locked ? <UpgradeGate section={section} plan={lockedSection!} onUpgrade={() => chooseSection("Settings")} /> : null}
          {!locked && section === "Overview" && <Dashboard items={items} brandName={brandName} productCount={products.length} totalUnits={totalUnits} upcoming={upcoming} tasks={tasks} onNavigate={chooseSection} onAdd={() => startItem("Products")} onEditWorkspace={() => setDialog("profile")} query={query} />}
          {!locked && section === "AI Copy Studio" && <AiStudio plan={plan} workspaceId={activeWorkspace?.id ?? null} onUpgrade={() => chooseSection("Settings")} notify={notify} />}
          {!locked && section === "Settings" && <SettingsPage plan={plan} session={session} workspace={activeWorkspace} members={workspaceMembers} invitations={workspaceInvitations} onSubscribe={subscribe} onBilling={openBillingPortal} onEditProfile={() => setDialog("profile")} onInvite={inviteMember} onAcceptInvitation={acceptInvitation} onRemoveMember={removeMember} onCancelInvitation={cancelInvitation} working={working} />}
          {!locked && configs[section] && <EntityPage key={section} config={configs[section]!} items={filteredItems} allItems={sectionItems} loading={loading} query={query} onQuery={setQuery} statusFilter={statusFilter} onFilter={setStatusFilter} onAdd={addNew} onEdit={(item) => { setEditing(item); setDialog("item"); }} onDelete={setConfirmDelete} plan={plan} />}
        </div>
        <footer className="page-footer"><span>© {new Date().getFullYear()} DropPilot</span><span>DROP SMARTER. BUILD YOUR CULTURE.</span><button onClick={() => setDialog("help")}><CircleHelp size={14} /> Help center</button></footer>
      </main>
      {dialog === "item" && configs[section] && <ItemDialog config={configs[section]!} editing={editing} working={working} onClose={() => { setDialog(null); setEditing(null); }} onSubmit={saveItem} />}
      {dialog === "auth" && <AuthDialog mode={authMode} working={working} onMode={setAuthMode} onClose={() => { setDialog(null); setAuthMode("signIn"); }} onSubmit={authenticate} />}
      {dialog === "profile" && <ProfileDialog brandName={brandName} working={working} onClose={() => setDialog(null)} onSubmit={saveBrandName} />}
      {dialog === "workspace" && <WorkspaceDialog workspaces={workspaces} activeId={activeWorkspace?.id ?? ""} onSelect={switchWorkspace} onClose={() => setDialog(null)} />}
      {dialog === "help" && <HelpDialog onClose={() => setDialog(null)} />}
      {confirmDelete && <div className="modal-backdrop" role="presentation"><section className="dialog confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-title"><span className="confirm-icon"><LockKeyhole size={20} /></span><h2 id="delete-title">Delete this item?</h2><p>This can’t be undone. The item will be removed from your workspace.</p><div className="dialog-actions"><button className="button button-outline" onClick={() => setConfirmDelete(null)}>Keep item</button><button className="button button-danger" disabled={working} onClick={() => void removeItem(confirmDelete)}>{working ? "Deleting…" : "Delete item"}</button></div></section></div>}
      {toast && <div className={`toast toast-${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"}>{toast.kind === "error" ? <X size={16} /> : toast.kind === "info" ? <CircleHelp size={16} /> : <Check size={16} />}{toast.message}</div>}
    </div>
  );
}

function Dashboard({ items, brandName, productCount, totalUnits, upcoming, tasks, onNavigate, onAdd, onEditWorkspace, query }: {
  items: Item[]; brandName: string; productCount: number; totalUnits: number; upcoming: Item[]; tasks: Item[];
  onNavigate: (section: Section) => void; onAdd: () => void; onEditWorkspace: () => void; query: string;
}) {
  const openTasks = tasks.filter((task) => task.data.status !== "Done").length;
  const lowStock = items.filter((item) => item.type === "inventory" && Number(item.data.quantity) <= Number(item.data.reorderAt)).length;
  const firstName = "there";
  return (
    <>
      <div className="welcome-row">
        <div><p className="eyebrow"><span className="live-dot" /> YOUR BRAND, IN MOTION</p><h1>Good morning, {firstName}<span className="wave">✳</span></h1><p className="welcome-sub">Here’s what’s happening with {brandName} today.</p></div>
        <button className="button button-dark" onClick={onAdd}><Plus size={16} /> New product</button>
      </div>
      <div className="launch-banner">
        <div className="launch-copy"><span className="launch-pill"><Sparkles size={12} /> YOUR NEXT DROP STARTS HERE</span><h2>Make your next move<br /><em>your best one yet.</em></h2><p>Bring your products, people, and plans together in one place.</p><button className="button button-light" onClick={() => onNavigate("Launch Calendar")}>Plan a launch <ArrowRight size={15} /></button></div>
        <div className="banner-art" aria-hidden="true"><div className="art-ring ring-one" /><div className="art-ring ring-two" /><div className="art-disc"><span>{brandName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</span></div><div className="art-label">YOUR<br />BRAND <span>✳</span></div><div className="art-small-card"><span>DROP 01</span><strong>IN MOTION</strong><i>MADE TO MOVE</i></div></div>
        <span className="banner-index">01 — 03</span>
      </div>
      <section className="metrics-grid" aria-label="Workspace overview">
        <MetricCard title="Products" value={productCount.toString()} note={productCount ? "In your catalog" : "Start your catalog"} icon={ShoppingBag} trend={productCount ? "Catalog is taking shape" : "Add your first product"} tone="green" onClick={() => onNavigate("Products")} />
        <MetricCard title="Units in stock" value={totalUnits.toLocaleString()} note={lowStock ? `${lowStock} need a restock` : "Across your inventory"} icon={Box} trend={lowStock ? "Check low stock" : "Inventory looks good"} tone="violet" onClick={() => onNavigate("Inventory")} />
        <MetricCard title="Open tasks" value={openTasks.toString()} note={openTasks ? "Ready for your focus" : "Room to make a plan"} icon={ClipboardList} trend={openTasks ? "Keep your momentum" : "Add your first task"} tone="amber" onClick={() => onNavigate("Tasks")} />
        <MetricCard title="Next launch" value={upcoming[0] ? formatDate(upcoming[0].data.date) : "—"} note={upcoming[0]?.data.name ?? "No launch planned yet"} icon={CalendarDays} trend={upcoming.length ? `${upcoming.length} on your calendar` : "Your calendar is open"} tone="blue" onClick={() => onNavigate("Launch Calendar")} />
      </section>
      {productCount === 0 && <section className="first-drop"><div><p className="eyebrow">YOUR FIRST DROP</p><h2>Get your brand moving</h2><p>Three small steps bring your first release into focus.</p></div><div className="first-drop-steps"><button onClick={onEditWorkspace}><span>01</span><strong>Name your workspace</strong><small>Make this home for your brand</small><ArrowRight size={14} /></button><button onClick={onAdd}><span>02</span><strong>Add your first product</strong><small>Start shaping your catalog</small><ArrowRight size={14} /></button><button onClick={() => onNavigate("Launch Calendar")}><span>03</span><strong>Set a launch date</strong><small>Give the next drop a moment</small><ArrowRight size={14} /></button></div></section>}
      <div className="dashboard-columns">
        <section className="panel launch-panel">
          <div className="panel-heading"><div><p className="eyebrow">UP NEXT</p><h2>Upcoming launches</h2></div><button className="text-button" onClick={() => onNavigate("Launch Calendar")}>View calendar <ArrowRight size={14} /></button></div>
          {query && <p className="search-hint">Searching your workspace for “{query}”</p>}
          {upcoming.length === 0 ? <EmptyState icon={CalendarDays} title="Your next big moment starts here." text="Add a launch date to bring your next collection into focus." action="Plan your first launch" onClick={() => onNavigate("Launch Calendar")} /> :
            <div className="launch-list">{upcoming.map((launch, index) => <button className="launch-row" key={launch.id} onClick={() => onNavigate("Launch Calendar")}><span className={`launch-date launch-date-${index}`}><strong>{datePart(launch.data.date).day}</strong><small>{datePart(launch.data.date).month}</small></span><span className="launch-details"><strong>{launch.data.name}</strong><small>{launch.data.channel || "Launch"} · {launch.data.status || "Planned"}</small></span><span className={`status-chip ${statusTone(launch.data.status)}`}>{launch.data.status || "Planned"}</span><ArrowRight size={15} className="row-arrow" /></button>)}</div>}
        </section>
        <section className="panel task-panel">
          <div className="panel-heading"><div><p className="eyebrow">ON YOUR LIST</p><h2>Focus for today</h2></div><button className="icon-btn" aria-label="Go to tasks" onClick={() => onNavigate("Tasks")}><MoreHorizontal size={19} /></button></div>
          {tasks.filter((task) => task.data.status !== "Done").slice(0, 4).length === 0
            ? <EmptyState icon={ClipboardList} title="Clear head, open calendar." text="Add a task when you’re ready to get moving." action="Create a task" onClick={() => onNavigate("Tasks")} />
            : <div className="focus-list">{tasks.filter((task) => task.data.status !== "Done").slice(0, 4).map((task) => <button key={task.id} className="focus-row" onClick={() => onNavigate("Tasks")}><span className={`task-check ${task.data.status === "In progress" ? "task-progress" : ""}`}>{task.data.status === "In progress" && <i />}</span><span><strong>{task.data.name}</strong><small>{task.data.dueDate ? `Due ${formatDate(task.data.dueDate)}` : "No due date"}</small></span><ArrowRight size={14} className="row-arrow" /></button>)}</div>}
          <button className="panel-bottom-link" onClick={() => onNavigate("Tasks")}>Open task board <ArrowRight size={14} /></button>
        </section>
      </div>
      <section className="bottom-cta"><div className="cta-icon"><Sparkles size={18} /></div><div><strong>Every great drop starts with a good story.</strong><p>Find the words that make people stop scrolling.</p></div><button className="button button-outline" onClick={() => onNavigate("AI Copy Studio")}>Meet your copy studio <ArrowRight size={14} /></button></section>
    </>
  );
}

function MetricCard({ title, value, note, icon: Icon, trend, tone, onClick }: { title: string; value: string; note: string; icon: LucideIcon; trend: string; tone: string; onClick: () => void }) {
  return <button className="metric-card" onClick={onClick}><div className="metric-top"><span>{title}</span><i className={`metric-icon ${tone}`}><Icon size={17} /></i></div><strong className="metric-value">{value}</strong><span className="metric-note">{note}</span><span className="metric-trend"><ArrowUpRight size={13} />{trend}</span></button>;
}

function UpgradeGate({ section, plan, onUpgrade }: { section: Section; plan: Plan; onUpgrade: () => void }) {
  return <section className="upgrade-gate"><span className="upgrade-lock"><LockKeyhole size={21} /></span><p className="eyebrow">MORE ROOM TO GROW</p><h1>{section} is part of {plan}.</h1><p>Bring more of your brand into one place with the tools built for your next chapter.</p><ul>{planFeatures[plan].map((feature) => <li key={feature}><Check size={14} />{feature}</li>)}</ul><button className="button button-dark" onClick={onUpgrade}>Explore plans <ArrowRight size={15} /></button></section>;
}

function EntityPage({ config, items, allItems, loading, query, onQuery, statusFilter, onFilter, onAdd, onEdit, onDelete, plan }: {
  config: SectionConfig; items: Item[]; allItems: Item[]; loading: boolean; query: string; onQuery: (value: string) => void; statusFilter: string;
  onFilter: (value: string) => void; onAdd: () => void; onEdit: (item: Item) => void; onDelete: (item: Item) => void; plan: Plan;
}) {
  const Icon = config.icon;
  const hasStatus = ["Products", "Collections", "Launch Calendar", "Tasks"].includes(config.title);
  return (
    <section className="entity-page">
      <div className="page-heading"><div><div className="page-icon"><Icon size={19} /></div><p className="eyebrow">YOUR WORKSPACE</p><h1>{config.title}</h1><p>{config.description}</p></div><button className="button button-dark" onClick={onAdd}><Plus size={16} /> Add {singular(config.title)}</button></div>
      {config.title === "Sales" && <SalesAnalytics items={allItems} plan={plan} />}
      <div className="table-toolbar"><label className="table-search"><Search size={16} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder={`Search ${config.title.toLowerCase()}...`} /></label><div className="toolbar-right">{hasStatus && <label className="filter-select"><Filter size={15} /><select value={statusFilter} onChange={(event) => onFilter(event.target.value)} aria-label="Filter by status"><option>All</option><option>Planned</option><option>In progress</option><option>Active</option><option>Done</option></select></label>}<span className="result-count">{items.length} {items.length === 1 ? "item" : "items"}</span></div></div>
      <div className="table-wrap">
        {loading ? <div className="loading-state"><span className="spinner" /> Loading your {config.title.toLowerCase()}…</div> : items.length === 0 ?
          <EmptyState icon={Icon} title={`Your ${config.title.toLowerCase()} live here.`} text={`Nothing here yet. Add your first ${singular(config.title)} and keep your brand moving.`} action={`Add ${singular(config.title)}`} onClick={onAdd} /> :
          <table><thead><tr>{config.columns.map((column) => <th key={column}>{column}</th>)}<th aria-label="Actions" /></tr></thead><tbody>{items.map((item) => <tr key={item.id}>{config.fields.map((field, index) => <td key={field}>{index === 0 ? <span className="table-primary"><span className="row-product-icon"><Icon size={15} /></span>{item.data[field] || "—"}</span> : field === "status" ? <span className={`status-chip ${statusTone(item.data[field])}`}>{item.data[field]}</span> : field.toLowerCase().includes("date") ? formatDate(item.data[field]) : field.toLowerCase().includes("price") || field.toLowerCase().includes("amount") ? currency(item.data[field]) : item.data[field] || "—"}</td>)}<td><div className="row-actions"><button aria-label={`Edit ${item.data[config.fields[0]]}`} onClick={() => onEdit(item)}><FileText size={15} /></button><button aria-label={`Delete ${item.data[config.fields[0]]}`} onClick={() => onDelete(item)}><X size={15} /></button></div></td></tr>)}</tbody></table>}
      </div>
    </section>
  );
}

function SalesAnalytics({ items, plan }: { items: Item[]; plan: Plan }) {
  const revenue = items.reduce((total, item) => total + (Number(item.data.amount) || 0), 0);
  const channels = new Map<string, number>();
  const months = new Map<string, number>();
  for (const item of items) {
    const channel = item.data.channel || "Other";
    channels.set(channel, (channels.get(channel) ?? 0) + (Number(item.data.amount) || 0));
    const date = item.data.date ? new Date(`${item.data.date}T12:00:00`) : null;
    if (date && !Number.isNaN(date.getTime())) {
      const month = date.toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
      months.set(month, (months.get(month) ?? 0) + (Number(item.data.amount) || 0));
    }
  }
  const monthlySales = [...months.entries()].slice(-6);
  const peak = Math.max(...monthlySales.map(([, amount]) => amount), 0);
  const topChannel = [...channels.entries()].sort((a, b) => b[1] - a[1])[0];
  return <section className="sales-analytics">
    <div className="sales-kpis"><div className="sales-kpi"><span>Total revenue</span><strong>{currency(String(revenue))}</strong><small>Across {items.length} recorded orders</small></div><div className="sales-kpi"><span>Orders recorded</span><strong>{items.length}</strong><small>Added to your workspace</small></div><div className="sales-kpi"><span>Average order</span><strong>{currency(String(items.length ? revenue / items.length : 0))}</strong><small>Revenue per recorded order</small></div>{plan === "PREMIUM" && <div className="sales-kpi"><span>Top channel</span><strong>{topChannel?.[0] ?? "—"}</strong><small>{topChannel ? currency(String(topChannel[1])) + " revenue" : "No channel data yet"}</small></div>}</div>
    <div className="sales-chart"><div className="chart-heading"><div><p className="eyebrow">{plan === "PREMIUM" ? "PREMIUM BUSINESS ANALYTICS" : "PRO SALES ANALYTICS"}</p><h2>Revenue by month</h2></div><span className="chart-total">{currency(String(revenue))}</span></div>{monthlySales.length ? <div className="bar-chart" aria-label="Revenue by month">{monthlySales.map(([month, amount]) => <div className="bar-column" key={month}><span className="bar-value">{currency(String(amount))}</span><span className="bar-track"><i style={{ height: `${peak ? Math.max(8, amount / peak * 100) : 0}%` }} /></span><small>{month}</small></div>)}</div> : <p className="chart-empty">Add sales with a date to start building your revenue trend.</p>}</div>
  </section>;
}

function ItemDialog({ config, editing, working, onClose, onSubmit }: { config: SectionConfig; editing: Item | null; working: boolean; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="item-dialog-title"><div className="dialog-heading"><div><p className="eyebrow">{editing ? "MAKE IT JUST RIGHT" : "ADD TO YOUR WORKSPACE"}</p><h2 id="item-dialog-title">{editing ? "Edit" : "New"} {singular(config.title)}</h2></div><button className="icon-btn" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div><form onSubmit={onSubmit}><div className="form-grid">{config.fields.map((field, index) => {
    const label = config.columns[index];
    const inputType = field.toLowerCase().includes("date") ? "date" : ["price", "amount", "quantity", "reorderAt"].includes(field) ? "number" : "text";
    return <label className={index === 0 ? "form-full" : ""} key={field}>{label}<input required name={field} type={inputType} min={inputType === "number" ? "0" : undefined} step={["price", "amount"].includes(field) ? "0.01" : "1"} defaultValue={editing?.data[field] ?? ""} placeholder={placeholders[field] ?? `Add ${label.toLowerCase()}`} /></label>;
  })}</div><div className="dialog-actions"><button className="button button-outline" type="button" onClick={onClose}>Cancel</button><button className="button button-dark" type="submit" disabled={working}>{working ? "Saving…" : editing ? "Save changes" : `Add ${singular(config.title)}`}</button></div></form></section></div>;
}

const placeholders: Record<string, string> = { name: "e.g. Studio heavyweight tee", sku: "e.g. SOL-TEE-01", price: "0.00", amount: "0.00", season: "e.g. Spring / Summer 25", launchDate: "", date: "", dueDate: "", channel: "e.g. Online store", status: "e.g. Planned", quantity: "0", reorderAt: "0", owner: "e.g. Alex", category: "e.g. Cut & sew", contact: "name@email.com", leadTime: "e.g. 3 weeks" };

function AiStudio({ plan, workspaceId, onUpgrade, notify }: { plan: Plan; workspaceId: string | null; onUpgrade: () => void; notify: (message: string, kind?: Toast["kind"]) => void }) {
  const [kind, setKind] = useState("Product description");
  const [product, setProduct] = useState("");
  const [tone, setTone] = useState("Confident");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!product.trim()) { notify("Add a product or collection detail first.", "error"); return; }
    if (plan === "FREE") { onUpgrade(); notify("AI writing tools are included with Pro."); return; }
    if (!cloudConfigured || !supabase || !workspaceId) { notify("Sign in to a company workspace and configure a secure AI provider to enable generation.", "info"); return; }
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("generate-copy", { body: { kind, product, tone, workspaceId } });
      if (error || !data?.text) { notify(error?.message ?? "The secure AI service is not configured.", "error"); return; }
      setResult(data.text as string);
    } catch (error) { notify(error instanceof Error ? error.message : "Could not generate copy.", "error"); }
    finally { setBusy(false); }
  }
  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true); window.setTimeout(() => setCopied(false), 2000);
    } catch (error) { notify(error instanceof Error ? error.message : "Could not copy the draft.", "error"); }
  }
  return <section className="ai-page"><div className="page-heading"><div><div className="page-icon ai-page-icon"><Sparkles size={18} /></div><p className="eyebrow">WORDS WITH YOUR NAME ON THEM</p><h1>AI Copy Studio</h1><p>Find the words that make people stop scrolling.</p></div><span className="ai-plan-tag"><Sparkles size={13} /> {plan} PLAN</span></div>
    <div className="ai-layout"><form className="panel ai-form" onSubmit={(event) => void generate(event)}><p className="eyebrow">START WITH THE DETAILS</p><h2>What are we writing?</h2><p className="form-intro">Give your story a starting point. You bring the ideas, we’ll help find the words.</p><label>What do you need?<select value={kind} onChange={(event) => setKind(event.target.value)}><option>Product description</option><option>Social caption</option><option>Collection story</option><option>Email announcement</option></select></label><label>Tell us about it<textarea value={product} onChange={(event) => setProduct(event.target.value)} placeholder="A heavyweight organic cotton tee in washed black, inspired by late nights and early trains..." rows={5} /></label><label>Brand voice<select value={tone} onChange={(event) => setTone(event.target.value)}><option>Confident</option><option>Playful</option><option>Minimal</option><option>Editorial</option></select></label><button className="button button-dark generate-button" type="submit" disabled={busy}><Sparkles size={16} />{busy ? "Finding the words…" : "Write my first draft"}</button><p className="ai-privacy"><LockKeyhole size={13} /> Your brand details stay yours.</p></form>
      <div className="ai-output"><div className="output-top"><span className="output-spark"><WandSparkles size={17} /></span><span><strong>Your first draft</strong><small>A little inspiration goes a long way.</small></span></div>{result ? <div className="generated-copy"><p>{result}</p><button className="button button-outline" onClick={() => void copyDraft()}>{copied ? <Check size={14} /> : <FileText size={14} />}{copied ? "Copied" : "Copy draft"}</button></div> : <div className="output-empty"><div className="output-stars">✳ <span>✴</span></div><h3>Your next great line<br />is just around the corner.</h3><p>Give us a few details to get started. Your voice stays yours — every draft is yours to shape.</p><span className="output-note">MADE FOR THE MOMENT</span></div>}</div>
    </div></section>;
}

function SettingsPage({ plan, session, workspace, members, invitations, onSubscribe, onBilling, onEditProfile, onInvite, onAcceptInvitation, onRemoveMember, onCancelInvitation, working }: {
  plan: Plan; session: { user: { email?: string } } | null; workspace: Workspace | null; members: WorkspaceMember[]; invitations: WorkspaceInvitation[];
  onSubscribe: (plan: Plan) => void; onBilling: () => void; onEditProfile: () => void;
  onInvite: (event: FormEvent<HTMLFormElement>) => void; onAcceptInvitation: (invitation: WorkspaceInvitation) => void;
  onRemoveMember: (member: WorkspaceMember) => void; onCancelInvitation: (invitation: WorkspaceInvitation) => void; working: boolean;
}) {
  return <section className="settings-page"><div className="page-heading"><div><div className="page-icon"><Settings size={19} /></div><p className="eyebrow">MAKE IT YOURS</p><h1>Settings</h1><p>Your workspace, your way.</p></div></div>
    <div className="settings-section"><div className="settings-title"><div><p className="eyebrow">MADE TO GROW WITH YOU</p><h2>Pick your pace.</h2><p>Start free. Find your footing. Grow when it feels right.</p></div><span className="secure-label"><LockKeyhole size={14} /> Secure billing by Stripe</span></div>
      <div className="plan-grid">{plans.map((item) => <article key={item.name} className={`plan-option ${item.name === plan ? "plan-current" : ""} ${item.name === "PRO" ? "plan-featured" : ""}`}><div className="plan-option-top"><span className={`plan-name plan-${item.name.toLowerCase()}`}>{item.name}</span>{item.name === plan && <span className="current-label"><Check size={12} /> YOUR PLAN</span>}{item.name === "PRO" && plan !== "PRO" && <span className="popular-label">MOST LOVED</span>}</div><p className="plan-price">{item.price}<small> / month</small></p><p className="plan-tagline">{item.tagline}</p><ul>{planFeatures[item.name].map((feature) => <li key={feature}><Check size={14} />{feature}</li>)}</ul>{item.name === plan ? <button className="button button-outline plan-action" disabled={working || item.name === "FREE" || workspace?.role !== "owner"} onClick={onBilling}>{item.name === "FREE" ? "Your current plan" : working ? "Opening portal…" : workspace?.role === "owner" ? "Manage subscription" : "Owner manages billing"}</button> : plan === "FREE" ? <button className={`button plan-action ${item.name === "PRO" ? "button-dark" : "button-outline"}`} disabled={working || workspace?.role !== "owner"} onClick={() => onSubscribe(item.name)}>{working ? "Connecting to Stripe…" : workspace?.role === "owner" ? `Choose ${item.name.toLowerCase()}` : "Owner manages billing"}</button> : <button className="button button-outline plan-action" disabled={working || workspace?.role !== "owner"} onClick={onBilling}>{working ? "Opening portal…" : workspace?.role === "owner" ? "Change in billing portal" : "Owner manages billing"}</button>}</article>)}</div>
      <p className="billing-footnote"><LockKeyhole size={13} /> Payments are securely processed by Stripe. Your plan only changes after Stripe confirms your subscription.</p>
    </div>
    <TeamPanel plan={plan} workspace={workspace} session={session} members={members} invitations={invitations} onInvite={onInvite} onAcceptInvitation={onAcceptInvitation} onRemoveMember={onRemoveMember} onCancelInvitation={onCancelInvitation} working={working} />
    <div className="settings-lower"><div className="settings-info"><span className="info-icon"><Users size={17} /></span><div><strong>Workspace profile</strong><p>{workspace?.name ?? "Local workspace"}</p><small>{session?.user.email ? `Signed in as ${session.user.email}` : "Your brand home, all in one place."}</small></div><button className="button button-outline small-button" onClick={onEditProfile}>Edit profile</button></div><div className="settings-info"><span className="info-icon"><CreditCard size={17} /></span><div><strong>Payments & billing</strong><p>{plan === "FREE" ? "No active paid subscription" : `${plan} plan · Verified by Stripe`}</p><small>{workspace?.role === "owner" ? "We never store your card details." : "Ask the company owner to manage billing."}</small></div><button className="button button-outline small-button" onClick={onBilling} disabled={!session || plan === "FREE" || workspace?.role !== "owner"}>Manage</button></div><div className="settings-info"><span className="info-icon"><Sparkles size={17} /></span><div><strong>Low-stock automation</strong><p>{plan === "PREMIUM" ? "Active on Premium" : "Included with Premium"}</p><small>When stock reaches its reorder point, DropPilot creates a restock task in your workspace.</small></div>{plan !== "PREMIUM" && <button className="button button-outline small-button" onClick={() => plan === "FREE" ? onSubscribe("PREMIUM") : onBilling()} disabled={!session || workspace?.role !== "owner"}>{workspace?.role === "owner" ? "Upgrade" : "Owner manages plan"}</button>}</div></div>
  </section>;
}

function TeamPanel({ plan, workspace, session, members, invitations, onInvite, onAcceptInvitation, onRemoveMember, onCancelInvitation, working }: {
  plan: Plan; workspace: Workspace | null; session: { user: { email?: string } } | null; members: WorkspaceMember[]; invitations: WorkspaceInvitation[];
  onInvite: (event: FormEvent<HTMLFormElement>) => void; onAcceptInvitation: (invitation: WorkspaceInvitation) => void;
  onRemoveMember: (member: WorkspaceMember) => void; onCancelInvitation: (invitation: WorkspaceInvitation) => void; working: boolean;
}) {
  const canManage = workspace?.role === "owner" || workspace?.role === "admin";
  const received = invitations.filter((invitation) => invitation.email.toLowerCase() === session?.user.email?.toLowerCase());
  const outgoing = invitations.filter((invitation) => invitation.workspace_id === workspace?.id && invitation.email.toLowerCase() !== session?.user.email?.toLowerCase());
  return <section className="team-section">
    <div className="team-heading"><div><p className="eyebrow">YOUR COMPANY</p><h2>Workspace & team</h2><p>Keep your brand’s people and plans together in one shared space.</p></div><span className="team-role">{workspace?.role ?? "Local preview"}</span></div>
    {!workspace ? <div className="team-empty"><Users size={19} /><p>Company accounts are available in the cloud app. Configure Supabase to create a secure workspace.</p></div> : <>
      {received.length > 0 && <div className="invitation-inbox"><div><strong>You’re invited to join a company</strong><p>Accept an invitation to add its workspace to your account.</p></div>{received.map((invitation) => <article key={invitation.id}><span><b>{invitation.workspace_name}</b><small>{invitation.email} · {invitation.role}</small></span><button className="button button-dark small-button" disabled={working} onClick={() => onAcceptInvitation(invitation)}>Accept invitation</button></article>)}</div>}
      {plan !== "PREMIUM" && <div className="team-upgrade"><span className="team-icon"><Users size={17} /></span><p><strong>Bring your team in on the next drop.</strong><small>Team invitations are included with Premium. Upgrade above to share this company workspace.</small></p></div>}
      <div className="team-toolbar"><div><strong>{workspace.name}</strong><small>{members.length} {members.length === 1 ? "person" : "people"} in this workspace</small></div>{workspace.role === "owner" && <span className="owner-tag">BILLING OWNER</span>}</div>
      {plan === "PREMIUM" && canManage && <form className="invite-form" onSubmit={(event) => void onInvite(event)}><label>Invite by email<input type="email" name="email" required maxLength={254} autoComplete="email" placeholder="teammate@yourbrand.com" /></label><label>Access<select name="role" defaultValue="member"><option value="member">Member</option>{workspace.role === "owner" && <option value="admin">Admin</option>}</select></label><button className="button button-dark" disabled={working}><Plus size={15} />{working ? "Sending invite…" : "Invite teammate"}</button></form>}
      <div className="team-list">{members.map((member) => <article key={member.user_id}><span className="member-avatar">{member.email.slice(0, 1).toUpperCase()}</span><span className="member-details"><strong>{member.email}{member.email.toLowerCase() === session?.user.email?.toLowerCase() ? " · You" : ""}</strong><small>Joined {new Date(member.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</small></span><span className={`member-role role-${member.role}`}>{member.role}</span>{canManage && member.role !== "owner" && <button className="member-remove" aria-label={`Remove ${member.email}`} disabled={working} onClick={() => onRemoveMember(member)}><X size={15} /></button>}</article>)}</div>
      {outgoing.length > 0 && <div className="pending-invites"><h3>Pending invitations</h3>{outgoing.map((invitation) => <article key={invitation.id}><span>{invitation.email}<small>{invitation.role} · expires {new Date(invitation.expires_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</small></span>{canManage && <button className="text-button" disabled={working} onClick={() => onCancelInvitation(invitation)}>Cancel</button>}</article>)}</div>}
    </>}
  </section>;
}

function WorkspaceDialog({ workspaces, activeId, onSelect, onClose }: { workspaces: Workspace[]; activeId: string; onSelect: (workspace: Workspace) => void; onClose: () => void }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="dialog workspace-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-title"><div className="dialog-heading"><div><p className="eyebrow">YOUR COMPANIES</p><h2 id="workspace-title">Switch workspace</h2></div><button className="icon-btn" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div><div className="workspace-list">{workspaces.map((workspace) => <button key={workspace.id} className={workspace.id === activeId ? "selected" : ""} onClick={() => onSelect(workspace)}><span className="workspace-avatar">{workspace.name.slice(0, 1).toUpperCase()}</span><span><strong>{workspace.name}</strong><small>{workspace.role}</small></span>{workspace.id === activeId && <Check size={16} />}</button>)}</div><p className="workspace-hint">To join another company, accept its invitation from Settings.</p></section></div>;
}

function AuthDialog({ mode, working, onMode, onClose, onSubmit, fullPage = false }: { mode: "signIn" | "signUp" | "resetPassword" | "updatePassword"; working: boolean; onMode: (mode: "signIn" | "signUp" | "updatePassword" | "resetPassword") => void; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; fullPage?: boolean }) {
  const signIn = mode === "signIn";
  const signUp = mode === "signUp";
  const reset = mode === "resetPassword";
  const updatePassword = mode === "updatePassword";
  return <div className={fullPage ? "auth-page-panel" : "modal-backdrop"} role={fullPage ? undefined : "presentation"}><section className={`dialog auth-dialog ${fullPage ? "auth-page-card" : ""}`} role="dialog" aria-modal="true" aria-labelledby="auth-title">{!fullPage && <button className="icon-btn auth-close" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>}<span className="auth-logo"><Sprout size={21} /></span><p className="eyebrow">YOUR BRAND’S HOME BASE</p><h2 id="auth-title">{signIn ? "Welcome back." : signUp ? "Make room to grow." : updatePassword ? "Choose a new password." : "Reset your password."}</h2><p className="auth-sub">{signIn ? "Sign in and pick up right where your company left off." : signUp ? "Create a secure company workspace for your brand." : updatePassword ? "Set a new password for your DropPilot account." : "We’ll email you a secure password reset link."}</p><form onSubmit={(event) => void onSubmit(event)}>{signUp && <label>Company or brand name<input name="brandName" required minLength={2} maxLength={80} autoComplete="organization" placeholder="e.g. Studio North" /></label>}{!updatePassword && <label>Email address<input name="email" type="email" required autoComplete="email" placeholder="you@yourbrand.com" /></label>}{!reset && <label>{updatePassword ? "New password" : "Password"}<input name="password" type="password" required minLength={8} autoComplete={signIn ? "current-password" : "new-password"} placeholder="At least 8 characters" /></label>}<button className="button button-dark auth-submit" disabled={working}>{working ? "One moment…" : signIn ? "Sign in" : signUp ? "Create company workspace" : reset ? "Send reset link" : "Update password"}<ArrowRight size={15} /></button></form><div className="auth-links">{signIn && <button onClick={() => onMode("resetPassword")}>Forgot password?</button>}{!updatePassword && <p className="auth-switch">{signIn ? "New around here?" : "Already have an account?"} <button onClick={() => onMode(signIn || reset ? "signUp" : "signIn")}>{signIn || reset ? "Create a company account" : "Sign in"}</button></p>}</div><p className="auth-secure"><LockKeyhole size={12} /> Private, secure, and yours.</p></section></div>;
}

function ProfileDialog({ brandName, working, onClose, onSubmit }: { brandName: string; working: boolean; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <div className="modal-backdrop" role="presentation"><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="profile-title"><div className="dialog-heading"><div><p className="eyebrow">YOUR BRAND’S HOME BASE</p><h2 id="profile-title">Workspace profile</h2></div><button className="icon-btn" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div><form onSubmit={(event) => void onSubmit(event)}><label>Company or brand name<input name="brandName" required minLength={2} maxLength={80} defaultValue={brandName} autoFocus /></label><div className="dialog-actions"><button className="button button-outline" type="button" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={working}>{working ? "Saving…" : "Save profile"}</button></div></form></section></div>;
}

function HelpDialog({ onClose }: { onClose: () => void }) {
  return <div className="modal-backdrop" role="presentation"><section className="dialog help-dialog" role="dialog" aria-modal="true" aria-labelledby="help-title"><div className="dialog-heading"><div><p className="eyebrow">A FEW QUICK POINTERS</p><h2 id="help-title">Make yourself at home.</h2></div><button className="icon-btn" aria-label="Close help" onClick={onClose}><X size={19} /></button></div><div className="help-list"><article><strong>Keep your brand moving</strong><p>Use the sidebar to move between products, stock, launches, and the rest of your workspace.</p></article><article><strong>Find something fast</strong><p>Search your workspace from the top bar, or press Ctrl+K (⌘K on Mac) to jump to search.</p></article><article><strong>Connect a company account</strong><p>This local preview saves on this device only. Secure sign-in and shared workspaces require a Supabase project, the workspace migration, and VITE_SUPABASE_URL plus VITE_SUPABASE_ANON_KEY in .env.local.</p></article><article><strong>Manage a paid plan</strong><p>Open Settings to compare plans. Stripe confirms paid access after its signed billing event arrives; local mode never simulates a payment.</p></article></div><div className="dialog-actions"><button className="button button-dark" onClick={onClose}>Got it</button></div></section></div>;
}

function EmptyState({ icon: Icon, title, text, action, onClick }: { icon: LucideIcon; title: string; text: string; action: string; onClick: () => void }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={21} /></span><h3>{title}</h3><p>{text}</p><button className="button button-outline" onClick={onClick}>{action}<ArrowRight size={14} /></button></div>;
}

function singular(section: string): string {
  const names: Record<string, string> = { Products: "product", Collections: "collection", Inventory: "inventory item", "Launch Calendar": "launch", Tasks: "task", Sales: "sale", Suppliers: "supplier" };
  return names[section] ?? "item";
}
function sectionForType(type: string): Section {
  const sections: Record<string, Section> = { products: "Products", collections: "Collections", inventory: "Inventory", "launch calendar": "Launch Calendar", tasks: "Tasks", sales: "Sales", suppliers: "Suppliers" };
  return sections[type] ?? "Overview";
}
function planRank(plan: Plan): number { return plan === "PREMIUM" ? 2 : plan === "PRO" ? 1 : 0; }
function statusTone(value?: string): string { return value?.toLowerCase() === "done" || value?.toLowerCase() === "active" ? "status-green" : value?.toLowerCase() === "in progress" ? "status-blue" : "status-neutral"; }
function formatDate(value?: string): string { if (!value) return "—"; const date = new Date(`${value}T12:00:00`); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); }
function datePart(value?: string) { if (!value) return { day: "—", month: "TBD" }; const date = new Date(`${value}T12:00:00`); if (Number.isNaN(date.getTime())) return { day: "—", month: "TBD" }; return { day: date.toLocaleDateString("en-GB", { day: "2-digit" }), month: date.toLocaleDateString("en-GB", { month: "short" }).toUpperCase() }; }
function currency(value?: string): string { const amount = Number(value); return Number.isFinite(amount) ? new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(amount) : value || "—"; }

export default App;
