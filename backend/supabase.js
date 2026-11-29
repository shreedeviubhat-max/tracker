const path = require('path');
// Ensure .env from root directory is loaded properly
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { createClient } = require('@supabase/supabase-js');

// Support standard Supabase naming conventions as well as publishable/secret key naming
const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

// Server-side Supabase client with admin capabilities (used only securely in backend)
let supabaseAdmin = null;
if (supabaseUrl && (supabaseServiceKey || supabaseAnonKey)) {
  supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey || supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

// Public client for user-level token verification
let supabasePublic = null;
if (supabaseUrl && supabaseAnonKey) {
  supabasePublic = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: false
    }
  });
}

/**
 * Authentication Middleware:
 * Validates JWT Bearer token via Supabase Auth.
 * Secures account-level endpoints and respects user privacy across all devices.
 */
async function authenticateUser(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    if (!supabaseAdmin && !supabasePublic) {
      // In development if keys are placeholder, decode payload or reject
      return res.status(500).json({ error: 'Supabase auth client is not configured with valid credentials.' });
    }

    const client = supabaseAdmin || supabasePublic;
    const { data: { user }, error } = await client.auth.getUser(token);

    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired session. Please log in again with OTP.' });
    }

    // Attach validated user information to request
    req.user = {
      id: user.id,
      email: user.email,
      created_at: user.created_at
    };

    next();
  } catch (err) {
    console.error('Error during token verification:', err);
    return res.status(401).json({ error: 'Token verification failed: ' + err.message });
  }
}

module.exports = {
  supabaseAdmin,
  supabasePublic,
  authenticateUser,
  supabaseConfig: {
    url: supabaseUrl,
    anonKey: supabaseAnonKey
  }
};
