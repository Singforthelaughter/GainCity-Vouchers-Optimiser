# GainCity Vouchers Optimiser

**Live app:** https://gaincity-vouchers-optimiser.vercel.app

A free tool for homeowners in Singapore doing a **BTO group buy** at Gain City. When you group-buy appliances, Gain City splits your purchase across two invoices: one gets a straight discount plus rebate, the other lets you redeem the rebate vouchers earned. Which items go on which invoice changes how much you actually save, and working that out by hand (or guessing) usually leaves money on the table.

This app takes your item list and promo terms (discount %, rebate %, voucher value, redemption block, minimum spend) and brute-forces every possible way to split the items between the two invoices, picking the split that maximises your total savings. You can also override the split manually, save/compare multiple runs, and everything is kept in your browser (via `localStorage`) so it survives a page reload.

## Disclaimer

- **Not affiliated with, endorsed by, or connected to Gain City in any way.** This is an independent, unofficial tool built by a homeowner for other homeowners doing a BTO group buy, nothing more.
- The calculation logic is a **best-effort reverse-engineering** of Gain City's group-buy discount/voucher scheme, based on observation. It is **not guaranteed to be accurate or up to date**.
- Gain City can change their discount rates, rebate rates, voucher values, minimum spend requirements, redemption rules, or eligibility criteria **at their own discretion, at any time, without notice**; this tool has no way of knowing when that happens.
- **Always verify the final numbers with Gain City staff or your actual invoice before making a purchase decision.** Treat this as a rough guide to help you think through the split, not a guarantee of actual pricing, savings, or eligibility.
- If you spot a mismatch between this tool's output and Gain City's real sheet, use the "Submit a photo of the Gain City sheet" link at the bottom of the app; it helps keep the calculation logic accurate for everyone.

## Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

The production build is output to `dist/`.

## Deploy your own copy

This is a static Vite + React app, no backend or environment variables needed, so it can be deployed anywhere that serves static files. To deploy on [Vercel](https://vercel.com):

**Option A: Vercel dashboard**
1. Fork or clone this repo to your own GitHub account.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repo.
3. Vercel auto-detects the Vite framework preset (Build Command: `npm run build`, Output Directory: `dist`), no configuration needed.
4. Click Deploy.

**Option B: Vercel CLI**
```bash
npm install -g vercel
vercel login
vercel --prod
```

Any other static host (Netlify, Cloudflare Pages, GitHub Pages, etc.) works the same way: build with `npm run build` and serve the `dist/` folder.
