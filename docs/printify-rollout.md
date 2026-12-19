# Printify staging runbook

This branch supports a single dedicated shop and site per isolated staging Worker. No production switch is implemented. Do not use a production account, storefront, payment key, token, database or customer record.

## Deployment and access

The GitHub Tests workflow runs npm test. The repository's npm run deploy invokes Wrangler, which runs node build.js and deploys dist/worker.js to production routes. Do not run that command for staging. Check Cloudflare Workers Builds for an external GitHub connection, repository, branch, deployment command and last deployed SHA. These settings are outside this repository.

1. Use a separate restricted workers.dev Worker and configuration without production routes. Bind isolated KV, analytics DB and PF_DB (D1). Apply migrations to DB and docs/printify-stage.sql only to PF_DB. Limit access to testers. Allow Stripe to reach the signature-checked webhook.
2. Provision a synthetic Pro owner, saved site and test-mode Stripe payee. Set PRINTIFY_IMPORT_ENABLED=1, PRINTIFY_SITE to the site ID and PRINTIFY_SHOP to the dedicated API shop ID. Use Worker secrets for PRINTIFY_TOKEN, STRIPE_SECRET_KEY (sk_test_) and STRIPE_WEBHOOK_SECRET_TEST. Never put them in source control or browser forms. Configure test webhook /api/stripe/webhook for checkout.session.completed and checkout.session.async_payment_succeeded, including connected accounts as applicable.
3. Verify manual approval directly in the dedicated Printify shop before setting PRINTIFY_MANUAL_VERIFIED_SHOP to that exact shop ID. This variable records the operator's check. It cannot inspect shop settings. Leave unset if uncertain. Never approve or send an order to production.
4. Deploy only the reviewed branch via a dedicated staging config after CI passes. Record commit, Worker version, bindings and test time. Remove the verification variable to block new checkout and submission. Reconcile outstanding paid sessions before teardown.

## Acceptance

In Products & cart choose Find my shops, select across pages, add to editor, then save and reopen. Verify 201+ rows and same-name distinct IDs. Reimport refreshes selected mapped rows. Partial failures leave reviewed rows unsaved. The explicit limits are 1,000 rows and 24 MB. Prices are USD snapshots. Checkout rechecks the selected variant and field definitions before starting payment. Reimport after upstream changes.

Use /s/<slug>/ on staging. Check variant prices and required text boxes. [Printify API reference](https://developers.printify.com/) documents textbox and image. Image uploads, unknown types and absent text limits block import. Any configuration warning blocks payment. Both returned personalisation values travel together under line_items[].personalisation. No approval is sent.

Use only synthetic US shipping details with a full name and Stripe test mode. Check out one Printify unit separately. Verify a single manual-review order by external ID, text and variant. Resend the event, verify one order again, then cancel the test order without approval. Check ordinary carts separately. Stock refresh, tax and shipping charge calculation, image hosting, multi-item personalized checkout, production credential onboarding and live fulfillment are outside this staging build.

## Recovery

Recent orders lists the last 20 checkouts. In PF_DB inspect id, state, updated, session and remote. Keep line data private as manual instructions may include buyer text. Delete synthetic records after reconciliation and testing.

- pending can mean unpaid or a provider rate limit. Stripe retries non-2xx responses. Confirm payment before replay.
- sending is an atomic claim. Incomplete shipping data also enters review. A stalled claim or review requires checking Printify by external ID before any retry. If present, record the matching remote ID and sent state. Only after proving absence and correcting the cause, an operator may reset the affected row to pending and resend the signed Stripe event. Never retry an uncertain submission blindly.
- sent is terminal. No production submission endpoint is called.

Run node tests/run.js printify and node tests/run.js shop with Node 22.13+ and Chromium. Provider calls in Printify tests are simulated. Remote acceptance and a review of failure handling are required before any production design is approved.
