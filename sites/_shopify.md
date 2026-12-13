# Shopify shops (checked 2026-12-11 on a Shopify shop)
- Login / customer accounts (account.<shop>/…): email field → "Continue" → a 6-digit code is emailed (subject "<code> is your code").
  The code field is one input with autocomplete=one-time-code: `browse type <id> 123456`.
- Checkout (one page): contact, address, delivery, discount code, payment. Discount: type the code into "Discount code or gift card",
  then `browse key Enter` (the Apply button may ignore clicks). An invalid code shows "Enter a valid discount code".
- Paying = asking the user first (safety rules). Order status: account.<shop>/orders → order page shows fulfillment status;
  "Order fulfilled" emails from invoice apps (avadainvoice) are not proof of shipping: check the status there.
- The chat widget (Shopify Inbox, `shopify-chat`) is an AI bot in nested shadow roots; to reach people use the shop's Contact page.
- Discount pop-ups ("Get 10% off") cover the page on first visit: close them ("No, thanks" / Escape) before clicking.
