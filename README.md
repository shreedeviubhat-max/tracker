# LifeTrace - User-Written Descriptions, Context Search & Email OTP Auth

This repository implements **Feature 18** (User-Written Descriptions and Context-Based Memory Search) along with a **Production-Ready Email OTP Authentication System** powered by **Supabase Auth**.

---

## Architecture Overview

- **`frontend/`**:
  - `index.html`: Responsive passwordless email OTP verification screen (6 individual input boxes with auto-focus jump, full-code paste support, countdown timer, resend button) & LifeTrace dashboard.
  - `app.js`: Authentication state management, session persistence (`localStorage` for multi-device support), real-time search, and file uploads.
  - `style.css`: Professional UI styling, animated OTP input focus states, badge feedback, and responsive layout.

- **`backend/`**:
  - `server.js`: Express REST API managing secure OTP dispatching (`signInWithOtp`), verification (`verifyOtp`), rate limiting (60s cooldowns), file indexing, and semantic search.
  - `supabase.js`: Backend Supabase client & token verification middleware ensuring that private service keys are never exposed to the frontend.
  - `supabase_schema.sql`: PostgreSQL schema with **Row Level Security (RLS)** policies ensuring user data isolation across all devices.
  - `database.js`: Persistent database storage isolating original filenames, multi-sentence user descriptions, document text, and vector embeddings.
  - `search.js` & `embeddings.js`: Multi-source semantic search engine combining filename, description, document content, tags, and AI vector cosine similarity.
  - `extractor.js`: Document parser extracting text from PDFs and text files.

---

## Supabase & Custom SMTP Configuration Guide

To ensure reliable, production-ready email delivery to real email addresses without relying on Supabase's default rate-limited testing service:

### 1. Get Supabase Credentials
1. Go to your [Supabase Dashboard](https://supabase.com/dashboard).
2. Open your project, then navigate to **Project Settings** $\rightarrow$ **API**.
3. Copy your **Project URL**, **Anon (public) Key**, and **Service Role (secret) Key**.
4. Update your `.env` file:
   ```env
   SUPABASE_URL=https://your-project-id.supabase.co
   SUPABASE_ANON_KEY=your_publishable_anon_key
   SUPABASE_SERVICE_ROLE_KEY=your_secret_service_role_key
   PORT=3000
   ```

### 2. Configure Custom SMTP in Supabase
1. In the Supabase Dashboard, go to **Project Settings** $\rightarrow$ **Auth** $\rightarrow$ **SMTP Settings**.
2. Toggle **Enable Custom SMTP** to **ON**.
3. Fill in your SMTP provider details (e.g. Resend, SendGrid, Brevo, AWS SES):
   - **Sender email**: `auth@yourdomain.com` (or your verified domain address)
   - **Sender name**: `LifeTrace Security`
   - **Host**: e.g., `smtp.resend.com` (or `smtp.sendgrid.net`, `smtp-relay.brevo.com`)
   - **Port number**: `587` (TLS) or `465` (SSL)
   - **Username**: e.g., `resend` (or `apikey`)
   - **Password**: Your SMTP API Key / Password
4. Click **Save Changes**.

### 3. Customize the OTP Email Template
1. In Supabase Dashboard, go to **Authentication** $\rightarrow$ **Email Templates** $\rightarrow$ **Magic Link / OTP**.
2. Set the subject: `Your LifeTrace Verification Code`
3. Use a clean, professional email body:
   ```html
   <h2>LifeTrace Security Verification</h2>
   <p>You requested a one-time passcode to access your LifeTrace account.</p>
   <p style="font-size: 28px; font-weight: bold; letter-spacing: 5px; color: #2563eb;">
     {{ .Token }}
   </p>
   <p>This code will expire in 10 minutes. If you did not request this, you can safely ignore this email.</p>
   ```
4. Set OTP Expiration: In **Auth** $\rightarrow$ **Rate Limits / Expiry**, ensure token expiry is set appropriately (default: 600s / 10 minutes).

### 4. Enable Row Level Security (RLS) in Database
Run the provided SQL script in your Supabase SQL Editor:
- Open [`backend/supabase_schema.sql`](file:///c:/Users/Dell/OneDrive/Documents/MY_PROJECTS/Tracker/backend/supabase_schema.sql)
- Paste it into **Supabase Dashboard $\rightarrow$ SQL Editor $\rightarrow$ New Query** and click **Run**.
- This enforces account isolation so users only access their own uploaded files and memory archives.

---

## How to Run

### 1. Start the Application
```bash
npm start
```
Access the application at:
👉 **[http://localhost:3000](http://localhost:3000)**

### 2. Run the Verification Tests
- **Authentication & Rate-limiting tests**:
  ```bash
  node test_auth.js
  ```
- **Feature 18 Context & Semantic Search tests**:
  ```bash
  npm test
  ```

---

## Security Highlights
- **No Client Credential Leaks**: Supabase service role keys and SMTP configurations are kept strictly on the server or in Supabase's secure vault.
- **Rate-Limiting**: Cooldown of 60 seconds enforced between OTP dispatch requests per email address (HTTP 429).
- **Multi-Device Sync**: Sessions persist securely in `localStorage` across page reloads and devices with account-level isolation.
