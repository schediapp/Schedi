# Schedi on Even Hub

Even Hub app for the business owner. It lists booking requests that are waiting for a yes or no, and accepts or denies them on Even G2 glasses. The phone screen is where you paste a Schedi glasses token. The lenses are the list.

This talks to `https://schedi.app/api/glasses/*` on the `schedi-email-worker`. Those routes are in this repo. They are not live until that worker is deployed. Do not deploy from this app.

## Create the token

No Schedi account yet? Sign up free at [https://schedi.app/signup](https://schedi.app/signup).

1. Sign in to Schedi at [https://schedi.app/login](https://schedi.app/login).
2. Open **Emails**.
3. Under **Even glasses**, choose **Create glasses token**.
4. Copy the token. Schedi shows it once. It starts with `sch_`.
5. Paste it into this app and choose **Save token**.

The token is for one business. It is stored as a hash. **Revoke** on the Emails page stops the glasses immediately. You can have three active tokens. Create a new one if you lose the phone.

Free-plan bookings confirm on their own, so the glasses have nothing to approve. Starter and Pro requests stay pending until you accept or deny.

## What the glasses do

- **Scroll** moves through waiting requests (client, service, and the time already stored in the business timezone).
- **Tap** opens the one you are on.
- **New booking** is the first row. Tap it, say the client, service, and time, then tap to stop. The glasses show a draft. Double-tap reviews it, and double-tap again books it as a confirmed visit. A single tap cancels. The microphone is on only while that screen says it is listening.
- **Double-tap** on the list, or on the setup screen, asks the glasses to exit. That is the system exit dialog, not a deny.
- **Tap** again asks to accept. **Double-tap** asks to deny.
- On that confirm screen, **double-tap** sends it and **tap** cancels. A stray single tap does not deny anyone.
- Accept and deny use the same save as the portal roster. The client gets the same confirmation or "Request not accepted" email. A text goes out on accept when SMS is on. If a deposit is still unpaid, the visit is accepted and the confirmation email waits, same as the portal. Deny does not refund a payment. The email tells the client to contact the business if they already paid. The public slot updates, so that time opens when you deny.

The phone page shows the same words in a green preview so you can try the taps without the glasses.

## Widget and notifications

`public/widget/` is the Dashboard card (how many requests are waiting) and the notification feed (new request, new booking, cancellation). The Even app polls Schedi. It does not read phone notifications.

Notification pop-ups need Even app 2.5.0 or newer, a packaged install, and the glasses notification switches on. A QR preview does not deliver notification polls. See [Even Hub notifications](https://hub.evenrealities.com/docs/build/notifications).

Saving the token writes `schediGlassesToken` into Even Hub storage so the widget can send it. The notification poll uses the glasses recipient id that the widget request binds. It does not put the token in the notification URL.

## Local dev

Install the Even Hub CLI and simulator once (see [Get started](https://hub.evenrealities.com/docs/get-started/overview)):

```bash
npm install -g @evenrealities/evenhub-cli @evenrealities/evenhub-simulator
```

Then, in this folder:

```bash
npm install
npm run dev
```

Vite stays on port 5173. In another terminal:

```bash
evenhub-simulator http://localhost:5173
```

The simulator opens a 576×288 green canvas. The phone controls under the preview send the same tap, double-tap, and scroll events.

To point the preview at a worker that is not production, open `http://localhost:5173/?api=https://your-worker.example`. Adding `&token=sch_…` saves that token for the session. The token is then in the address bar, so use that only on your own machine. The packaged app's network permission only allows `https://schedi.app` and `https://www.schedi.app`.

## Sideload with a QR code

The phone and the computer need to be on the same network. Developer mode in the Even app has to show **Scan QR**.

```bash
hostname -I | awk '{print $1}'
evenhub qr --url "http://<LAN-IP>:5173"
```

Scan the code in the Even app. The glasses load this dev server. Edits reload without a new scan. If the phone cannot connect, check the firewall and that the phone can open `http://<LAN-IP>:5173` in a browser.

Widget preview is separate: Even Hub → profile → Developer hub → Widget preview, and scan a QR for the same URL. Until a token is saved, the card says "Connect Schedi" / "Set up on phone".

## Package

```bash
npm run build
evenhub pack
```

`app.json` is the manifest (`com.schedi.glasses`, SDK `0.0.16`). It has no icon field. The 24×24 store icon is `icon.png` in this folder. Attach it in the developer portal, or with `evenhub update --icon icon.png`. A private or beta install does not need store review. Public listing does. This folder does not submit or deploy.
