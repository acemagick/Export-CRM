# Export CRM

Built on a copy of Acemagick CRM. The original CRM repo and its database are not used or changed.

## Run
- `npm install`, then `npm run build`, then open `dist/index.html`
- Test: `npm test` (needs Playwright and Chrome)

## Hosting (Cloudflare Workers)
- Worker name: `export-crm`
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Every push to `main` updates the live link once the repo is connected.

## Files
- `src/config.js` - database settings. Empty means demo mode (data stays in the browser).
- `src/localdb.js` - demo-mode database and sample data
- `src/documents.jsx` - lead products, quotations, PI, invoices, PDF, company details
- `src/customfields.jsx` - fields made by the admin (used by Products now, other sections later)
- `src/products.jsx` - product list, product picker, Excel import
- `src/app.jsx` - all other screens from the original CRM

## Module status
1. Framework: PI and invoices - ready for demo
   - Products with custom fields - ready for demo (first part of module 2)
2. Custom Entities: Purchases and Expenses - not started
3. Tally Integration - not started
4. Purchase scanning - not started
5. Expense scanning - not started
6. Voice - not started
7. Reports - not started
8. Email and WhatsApp - not started

## Before going live
- Create a NEW Supabase project (never the original one) with the original tables,
  security rules, and four new tables: `proformas`, `products`, `custom_fields` and `company_profile`.
- Document numbers are made in the browser. With many users, the database must
  make them, so two people cannot get the same number.
