# Deploying LoopRoom 24/7 for Free (Render + Turso + UptimeRobot + Cloudflare)

## 1. Create a Free Turso Database (Persistent SQLite)
1. Sign up at https://turso.tech (free tier).
2. Create a database named `looproom`.
3. Copy your **Database URL** (`libsql://looproom-....turso.io`) and generate an **Auth Token**.

## 2. Push to GitHub & Deploy on Render
1. Push this `looproom` folder to a GitHub repository.
2. Go to https://render.com -> **New -> Blueprint** (or **Web Service**) and select your repo.
   - Render will auto-read `render.yaml` (`npm install && npm run build` and `npm start`).
3. In Render **Environment**, add:
   - `TURSO_DATABASE_URL` = your Turso `libsql://...` URL
   - `TURSO_AUTH_TOKEN` = your Turso token
   - `ALLOWED_ORIGINS` = `https://your-app.onrender.com` (or your custom Cloudflare domain `https://yourdomain.com`)
   - Optional Ko-fi: `KOFI_VERIFICATION_TOKEN` and `VITE_KOFI_URL`
   - Optional Cloudflare Turnstile: `TURNSTILE_SECRET_KEY` and `VITE_TURNSTILE_SITE_KEY`
4. Click **Deploy**.

## 3. Keep Render Awake 24/7 (UptimeRobot)
1. Sign up free at https://uptimerobot.com.
2. Add an **HTTP(s) Monitor** pointing to `https://your-app.onrender.com/api/health` with a **5-minute** interval.

## 4. Free Cloudflare (Custom Domain + SSL + Turnstile)
1. Add your domain in Cloudflare and point DNS `CNAME` (`@` or `app`) to `your-app.onrender.com` with **Proxied (orange cloud)** enabled.
2. Set `ALLOWED_ORIGINS=https://yourdomain.com` in Render.
3. For Ko-fi + PayPal: connect PayPal in Ko-fi Payment Settings and set Ko-fi's Webhook URL to `https://yourdomain.com/api/webhooks/kofi`.
