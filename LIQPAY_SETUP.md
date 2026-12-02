# LiqPay sandbox

1. Copy `.env.example` to `.env` and put in the two test keys from the LiqPay merchant dashboard. Both keys must start with `sandbox_`.
2. Run `npm start` (Node.js 18 or newer), then open `http://localhost:8765`.
3. Create a demo route, choose a car, then press **Оплатити … ₴** in the selected car card. Checkout is signed on the server and includes `sandbox: 1`.
4. To receive and verify payment callbacks, expose this server through a public HTTPS address and set `LIQPAY_CALLBACK_URL` to `https://your-domain/api/liqpay/callback`. Localhost alone cannot receive LiqPay server callbacks. After the return, the page checks the server-side order status; it does not treat the browser redirect as proof of payment.

Test keys are required. The server deliberately refuses non-sandbox keys, and no real charge can be made through this integration. The current demo keeps orders in memory, so restart clears them. Deploying the API separately (for example, on a Node host) is required for GitHub Pages; static Pages cannot run this server.

Official docs: [LiqPay Checkout](https://www.liqpay.ua/doc/api/internet_acquiring/checkout), [Sandbox testing](https://www.liqpay.ua/doc/api/testing), [Callback signature verification](https://www.liqpay.ua/doc/api/callback).
