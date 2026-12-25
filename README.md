# ⚔️ Zoro FF Store — Free Fire ID Selling Website

Professional dark gaming theme wali **asli website** — public link se sabke paas jayegi.
Buyer ID dekhega, Buy dabayega, QR/UPI se pay karega, email + UTR ID + screenshot bhejega.
Order **pending** rahega. Owner Admin panel (PIN se) mein payment check karke **Approve** karega,
tabhi buyer ko ID & password milega.

## Features

- 🎮 Public storefront — ID listings (title, level, rank, details, price, cover photo), category filter, amount wala **BUY** button
- 💳 Checkout — QR scanner + UPI ID (Admin se set hota hai), phir email (`Enter your email ID for notification`), UTR/Transaction ID, payment screenshot upload
- 🔐 Admin panel — pehli baar owner apna 6–8 digit PIN banata hai (PIN hashed save hota hai, plain text kabhi nahi). Sirf PIN wala hi listing add/edit/delete, QR/UPI set, aur order approve/reject kar sakta hai. 5 galat PIN = 15 minute lock.
- 🛡️ Delivery ID/password listing ke saath chhupa save hota hai — public page/API mein kabhi nahi dikhta, sirf payment **approve** hone ke baad buyer ko milta hai (order code + email se "My Order" page par)
- 📩 Email notification **optional** hai — SMTP set kiya to approve par ID/password email par jayega. Set nahi kiya to koi jhootha "email gaya" nahi dikhega; buyer My Order page se le lega.
- 📱 Mobile-first premium dark gaming design

## Apne computer par chalana (Local Test)

Node.js 22.5 ya usse naya chahiye (https://nodejs.org).

```bash
cd zoro-ff-store-web
npm install
npm start
```

Browser mein kholo: **http://localhost:3000**
Admin panel: **http://localhost:3000/#admin** — pehli baar apna PIN banao, phir QR/UPI lagao aur pehli ID list karo.

## Public Link Ke Liye Deploy Karna (Render — step by step)

> ⚠️ **Sabse zaroori baat:** Database aur uploaded photo (QR, screenshot) server ki disk par save hote hain.
> Free hosting par disk aksar restart par saaf ho jati hai — matlab listing/order gayab ho sakte hain.
> Isliye **persistent disk** wala plan lo (Render par chhota paid disk, ya Railway/Fly.io volume).
> Bina persistent disk ke ye store asli business ke liye mat chalao.

1. **GitHub account banao** (github.com) aur is folder ko ek nayi repository mein upload karo.
   (`data/` folder aur `.env` upload mat karna — `.gitignore` mein pehle se hai.)
2. **Render account banao** (render.com) — GitHub se sign up kar sakte ho.
3. Render dashboard → **New → Web Service** → apni GitHub repo chuno.
4. Settings:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** jo plan persistent disk deta ho
5. **Persistent Disk add karo:** service settings → Disks → Add Disk
   - Mount Path: `/var/data` (size 1 GB kaafi hai)
6. **Environment Variables** add karo:
   - `DATA_DIR` = `/var/data`
   - (Optional email ke liye) `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` — `.env.example` dekho.
     Gmail ke liye Google Account → Security → **App Passwords** se app password banao.
7. **Deploy** dabao. 2–5 minute mein link mil jayega, jaise `https://zoro-ff-store.onrender.com`
   — yahi link sabko bhejo (WhatsApp, Instagram bio/story, YouTube).
8. Link kholo → `#admin` par jao → apna PIN banao → QR/UPI lagao → pehli ID list karo. Bas, dukaan chalu! 🎉

### Dusre hosting options

- **Railway** (railway.app) — repo connect karo, Volume add karke mount path `DATA_DIR` mein do.
- **Fly.io** — volume ke saath deploy hota hai, thoda technical hai.
- **VPS** (Hostinger/DigitalOcean aadi) — Node.js lagao, `npm install && npm start`, domain jodo.
- Aage chalke traffic badhe to SQLite se **Postgres** par shift kar sakte ho (database ka structure simple hai).

## Roz Ka Kaam (Owner ke liye)

1. Nayi ID bechni hai → Admin → listing bharo (delivery ID/password bhi) → Save.
2. Order aaya → Admin → Orders mein screenshot + UTR dekho → apne phone/UPI app mein payment check karo.
3. Payment sahi hai → **✅ Done / Approve** dabao. Buyer ko ID/password mil jayega (email set hai to email par bhi).
4. Payment galat/fake hai → **Reject** dabao, ID phir available ho jayegi.
5. QR ya UPI badalna hai → Admin → Payment Settings.

## Security Notes

- Admin PIN kisi ko mat do. PIN bhool gaye to server par `data/store.db` mein `settings` table se
  `admin_pin_hash` wali row delete karni hogi, phir naya PIN banega.
- Delivery password database mein save hota hai — isliye hosting account aur disk surakshit rakho,
  aur buyer ko ID dene ke baad use password badalne ko bolo (site par likha bhi aata hai).
- Payment screenshot sirf Admin login se khulta hai, public link se nahi.

## Tech

Node.js (built-in `http` + `node:sqlite`) + vanilla HTML/CSS/JS. Sirf ek optional dependency: `nodemailer` (email ke liye).
