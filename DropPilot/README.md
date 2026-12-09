# DropPilot

DropPilot is a responsive company workspace for independent clothing brands. It includes products, collections, inventory, launches, tasks, sales, suppliers, AI copywriting, company accounts with shared team access, and FREE, PRO, and PREMIUM plans.

## Play immediately (no install or credentials)

After cloning the repository, open `DropPilot/index.html` in a browser, or open `DropPilot/browser-only.html` directly, then choose **Continue to the dashboard**. This standalone preview needs no Node.js, npm, API keys, or network connection. It saves demo workspace records in that browser's local storage only; it does not provide company login, shared cloud workspaces, AI generation, or payment processing.

## Run the React app locally

```powershell
cd DropPilot
npm install
npm run dev
```

Without Supabase credentials, the React app also runs in local-preview mode and saves workspace items in this browser on this device. It does not simulate payments or subscriptions. Configure Supabase to enable company registration, email/password sign-in, password recovery, shared workspaces, cloud persistence, provider-verified billing, and server-side AI writing. Pro (€29/month) and Premium (€79/month) are starter price points; configure matching recurring Stripe prices for your market.

If `npm install` returns `E401`, npm is reaching a registry that requires authorization. Restore access through your organization’s approved package-registry process, or use another registry only if your organization permits it. The browser-only preview does not require npm.

## Supabase setup

1. Create a Supabase project and copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from the project API settings.
3. Apply all migrations in order: `supabase/migrations/202612090001_droppilot.sql`, `supabase/migrations/202612090002_workspaces.sql`, then `supabase/migrations/202612090003_paid_feature_write_access.sql`. The workspace migration creates a company workspace for each existing user and enables shared memberships and invitation acceptance. The final migration enforces active Pro or Premium access for collection, task, sales, and supplier writes at the database layer.
4. Configure Supabase Auth email confirmation, password recovery, invitation email delivery (use a production SMTP provider), and allowed redirect URLs for your app origin.
5. Add Supabase Edge Function secrets: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_PRICE_ID`, `STRIPE_PREMIUM_PRICE_ID`, `APP_ORIGIN`, and `OPENAI_API_KEY`. The Supabase platform supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions.
6. Deploy `create-checkout`, `billing-portal`, `invite-member`, `stripe-webhook`, and `generate-copy`. Keep the service-role, Stripe, and AI secrets server-side; never add them to the Vite environment. Keep JWT verification enabled for authenticated functions, including `invite-member`; deploy only `stripe-webhook` with JWT verification disabled because Stripe authenticates it with its signed webhook payload.
7. Register a Stripe webhook for the deployed `stripe-webhook` function URL. Subscribe to `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, and `customer.subscription.resumed`.
8. Configure Stripe Billing Portal settings and create recurring Stripe prices for Pro and Premium. Set their price IDs as Edge Function secrets. Use Stripe test mode before enabling production billing.
9. Deploy the Vite app to a trusted HTTPS host, set the two `VITE_SUPABASE_*` values for that deployment, and add its URL to Supabase Auth redirect allowlists and `APP_ORIGIN`. Test registration, email confirmation, password recovery, company invitations, membership removal, and billing in test mode before onboarding customers.

New registrations ask for a company/brand name and create an owner workspace. On active Premium, owners and admins can invite teammates; owners alone can grant admin access. New users receive a Supabase invitation email, while existing account holders can accept a pending invitation from Settings. Workspace membership and role checks are enforced by row-level security and server-side functions. Only the workspace owner can start or manage billing. Subscription access is read from the database, and subscription rows can only be written by the signature-verified Stripe webhook using the service role. Checkout redirects do not grant paid access. AI copy requests verify the signed-in user’s membership and the selected workspace’s active plan before calling the AI provider; the API key remains server-side. On active Premium, saving inventory at or below its reorder point creates a restock task in that workspace, with duplicate open tasks suppressed. Advanced AI/business analytics and human priority support are not implemented yet; do not market these as available until the product and support operation are in place.
