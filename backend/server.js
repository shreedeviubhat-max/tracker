const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { v4: uuidv4 } = require('uuid');

const db = require('./database');
const { extractDocumentText } = require('./extractor');
const { generateEmbedding } = require('./embeddings');
const { searchFiles } = require('./search');
const { supabaseAdmin, supabasePublic } = require('./supabase');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Uploads storage directory (uses /tmp on serverless environments like Vercel)
const isServerless = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NODE_ENV === 'production';
const uploadsDir = isServerless ? path.join('/tmp', 'uploads') : path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  try {
    fs.mkdirSync(uploadsDir, { recursive: true });
  } catch (e) {
    console.warn('Could not create uploads directory:', e.message);
  }
}

// Multer storage configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, `${uniqueSuffix}${ext}`);
  }
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB limit
});

// Public healthcheck endpoint for hosting providers
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    isServerless: !!isServerless
  });
});

// Serve static frontend files
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Serve raw uploads safely
app.use('/uploads', express.static(uploadsDir));

// Rate limiting map for OTP requests in memory
const otpRateLimitMap = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 60 seconds per email request

// In-memory pending registrations before OTP verification
// Map: email -> { name, phone, passwordHash, photoPath, timestamp }
const pendingRegistrations = new Map();

// Helper: validate standard email
function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email.trim().toLowerCase());
}

// Helper: extract user token and return user ID safely
async function resolveAuthUser(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    const client = supabaseAdmin || supabasePublic;
    if (client) {
      try {
        const { data: { user }, error } = await client.auth.getUser(token);
        if (user && !error) {
          return { id: user.id, email: user.email };
        }
      } catch (e) {
        // Fall back to token string or body user_id
      }
    }
  }

  const reqUserId = req.body?.user_id || req.query?.user_id || req.headers['x-user-id'] || 'default_user';
  return { id: reqUserId, email: req.headers['x-user-email'] || reqUserId };
}

// Compute unified embedding
function computeFileEmbedding(description, extractedText, tags = []) {
  const combinedText = [
    description || '',
    extractedText || '',
    Array.isArray(tags) ? tags.join(' ') : ''
  ].filter(Boolean).join(' ');

  if (!combinedText.trim()) {
    return [];
  }
  return generateEmbedding(combinedText);
}

// ==========================================
// AUTHENTICATION & OTP ENDPOINTS
// ==========================================

/**
 * Public config endpoint for frontend
 */
app.get('/api/auth/config', (req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || ''
  });
});

/**
 * 1. Registration Initiation:
 * Fields: name, email, phone, password, photo (optional)
 * Validates uniqueness, stores pending registration, and sends 6-digit OTP via Supabase
 */
app.post('/api/auth/register', upload.single('photo'), async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Please enter your full name.' });
    }
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!phone || !phone.trim()) {
      return res.status(400).json({ error: 'Please enter your phone number.' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const cleanEmail = email.trim().toLowerCase();

    // Check if user is already registered in local database
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      return res.status(400).json({
        error: 'This email is already registered. Please go to Log In instead.'
      });
    }

    // Rate limit check
    const lastRequestTime = otpRateLimitMap.get(cleanEmail);
    const now = Date.now();
    if (lastRequestTime && (now - lastRequestTime) < RATE_LIMIT_WINDOW_MS) {
      const waitSeconds = Math.ceil((RATE_LIMIT_WINDOW_MS - (now - lastRequestTime)) / 1000);
      return res.status(429).json({
        error: `Email rate limit: please wait ${waitSeconds} seconds before requesting a new OTP.`
      });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);
    const photoPath = req.file ? req.file.path : '';

    // Save to pending registrations
    pendingRegistrations.set(cleanEmail, {
      name: name.trim(),
      email: cleanEmail,
      phone: phone.trim(),
      passwordHash: passwordHash,
      photoPath: photoPath,
      timestamp: now
    });

    // Send OTP via Supabase Auth
    const client = supabaseAdmin || supabasePublic;
    if (client) {
      const { error } = await client.auth.signInWithOtp({
        email: cleanEmail,
        options: { shouldCreateUser: true }
      });
      if (error) {
        console.error('Supabase OTP send error:', error);
        if (error.message && error.message.toLowerCase().includes('rate limit')) {
          return res.status(429).json({
            error: 'Supabase email rate limit exceeded. Please wait a few minutes or configure custom SMTP in Supabase settings.'
          });
        }
        return res.status(400).json({ error: error.message });
      }
    }

    otpRateLimitMap.set(cleanEmail, now);

    res.json({
      message: 'Account details saved! A 6-digit OTP has been sent to your email for verification.',
      email: cleanEmail,
      mode: 'register'
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Failed to initiate registration: ' + err.message });
  }
});

/**
 * 2. Login Initiation:
 * Fields: name, email, phone, password
 * Validates credentials against stored user profile, then sends 6-digit OTP to registered email
 */
app.post('/api/auth/login', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Please enter your name.' });
    }
    if (!phone || !phone.trim()) {
      return res.status(400).json({ error: 'Please enter your phone number.' });
    }
    if (!password) {
      return res.status(400).json({ error: 'Please enter your password.' });
    }

    const cleanEmail = email.trim().toLowerCase();

    // Find registered user in database
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
    if (!user) {
      return res.status(404).json({
        error: 'No account found with this email. Please register first.'
      });
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Incorrect password. Please try again.' });
    }

    // Verify phone match (flexible match)
    if (user.phone.replace(/[^0-9]/g, '') !== phone.trim().replace(/[^0-9]/g, '')) {
      return res.status(401).json({ error: 'Phone number does not match your registered records.' });
    }

    // Rate limit check
    const lastRequestTime = otpRateLimitMap.get(cleanEmail);
    const now = Date.now();
    if (lastRequestTime && (now - lastRequestTime) < RATE_LIMIT_WINDOW_MS) {
      const waitSeconds = Math.ceil((RATE_LIMIT_WINDOW_MS - (now - lastRequestTime)) / 1000);
      return res.status(429).json({
        error: `Email rate limit: please wait ${waitSeconds} seconds before requesting a new OTP.`
      });
    }

    // Send OTP via Supabase Auth
    const client = supabaseAdmin || supabasePublic;
    if (client) {
      const { error } = await client.auth.signInWithOtp({
        email: cleanEmail,
        options: { shouldCreateUser: false }
      });
      if (error) {
        console.error('Supabase OTP send error:', error);
        if (error.message && error.message.toLowerCase().includes('rate limit')) {
          return res.status(429).json({
            error: 'Supabase email rate limit exceeded. Please wait a few minutes or configure custom SMTP in Supabase settings.'
          });
        }
        return res.status(400).json({ error: error.message });
      }
    }

    otpRateLimitMap.set(cleanEmail, now);

    res.json({
      message: 'Credentials verified! A 6-digit OTP has been sent to your email.',
      email: cleanEmail,
      mode: 'login'
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to process login: ' + err.message });
  }
});

/**
 * 3. Verify 6-Digit Email OTP (for both Register and Login):
 * Finalizes account creation on registration, or logs in returning user.
 */
app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const { email, token, mode } = req.body;
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email address.' });
    }

    const cleanToken = (token || '').toString().trim();
    if (!cleanToken || cleanToken.length !== 6 || !/^\d{6}$/.test(cleanToken)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit OTP code.' });
    }

    const cleanEmail = email.trim().toLowerCase();

    // Supabase verifyOtp
    const client = supabaseAdmin || supabasePublic;
    let authUser = null;
    let sessionData = null;

    if (client) {
      const { data, error } = await client.auth.verifyOtp({
        email: cleanEmail,
        token: cleanToken,
        type: 'email'
      });

      if (error) {
        console.error('OTP verification failed:', error);
        return res.status(400).json({ error: error.message || 'Invalid or expired OTP code.' });
      }
      authUser = data.user;
      sessionData = data.session;
    }

    const now = new Date().toISOString();

    // If registration mode: save new user to database
    if (mode === 'register' || pendingRegistrations.has(cleanEmail)) {
      const pending = pendingRegistrations.get(cleanEmail);
      const userId = authUser?.id || uuidv4();

      if (pending) {
        db.prepare(`
          INSERT OR REPLACE INTO users (id, name, email, phone, password_hash, photo_path, email_verified, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
        `).run(
          userId,
          pending.name,
          cleanEmail,
          pending.phone,
          pending.passwordHash,
          pending.photoPath,
          now,
          now
        );
        pendingRegistrations.delete(cleanEmail);
      }
    }

    // Fetch user details from database
    const userRecord = db.prepare('SELECT id, name, email, phone, photo_path, created_at FROM users WHERE email = ?').get(cleanEmail) || {
      id: authUser?.id || cleanEmail,
      name: cleanEmail.split('@')[0],
      email: cleanEmail,
      phone: '',
      photo_path: ''
    };

    res.json({
      message: 'Authentication successful',
      session: {
        access_token: sessionData?.access_token || 'local_session_' + Date.now(),
        refresh_token: sessionData?.refresh_token,
        expires_at: sessionData?.expires_at
      },
      user: {
        id: userRecord.id,
        name: userRecord.name,
        email: userRecord.email,
        phone: userRecord.phone,
        photo_url: userRecord.photo_path ? `/uploads/${path.basename(userRecord.photo_path)}` : null,
        created_at: userRecord.created_at
      }
    });
  } catch (err) {
    console.error('Error verifying OTP:', err);
    res.status(500).json({ error: 'OTP verification failed: ' + err.message });
  }
});

/**
 * 4. Resend OTP
 */
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { email, mode } = req.body;
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const lastRequestTime = otpRateLimitMap.get(cleanEmail);
    const now = Date.now();
    if (lastRequestTime && (now - lastRequestTime) < RATE_LIMIT_WINDOW_MS) {
      const waitSeconds = Math.ceil((RATE_LIMIT_WINDOW_MS - (now - lastRequestTime)) / 1000);
      return res.status(429).json({
        error: `Please wait ${waitSeconds} seconds before requesting a new OTP.`
      });
    }

    const client = supabaseAdmin || supabasePublic;
    if (client) {
      const { error } = await client.auth.signInWithOtp({
        email: cleanEmail,
        options: { shouldCreateUser: mode === 'register' }
      });
      if (error) {
        if (error.message && error.message.toLowerCase().includes('rate limit')) {
          return res.status(429).json({
            error: 'Supabase email rate limit exceeded. Please wait a few minutes or configure custom SMTP in Supabase settings.'
          });
        }
        return res.status(400).json({ error: error.message });
      }
    }

    otpRateLimitMap.set(cleanEmail, now);
    res.json({ message: 'Fresh 6-digit OTP code sent.', email: cleanEmail });
  } catch (err) {
    res.status(500).json({ error: 'Failed to resend OTP: ' + err.message });
  }
});

/**
 * 5. Logout API
 */
app.post('/api/auth/logout', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const client = supabaseAdmin || supabasePublic;
      if (client) {
        await client.auth.admin?.signOut?.(token).catch(() => {});
      }
    }
    res.json({ message: 'Logged out successfully' });
  } catch (err) {
    res.json({ message: 'Logged out' });
  }
});

// ==========================================
// FILE STORAGE & SEMANTIC SEARCH ENDPOINTS
// ==========================================

/**
 * Upload File with Multi-Sentence Description
 */
app.post('/api/files/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const authUser = await resolveAuthUser(req);
    const userId = authUser.id;
    const originalFilename = req.file.originalname;
    const storagePath = req.file.path;
    const mimeType = req.file.mimetype || 'application/octet-stream';
    const fileSize = req.file.size;
    const userDescription = (req.body.user_description || '').trim();
    
    // Process tags
    let tags = [];
    if (req.body.tags) {
      if (Array.isArray(req.body.tags)) {
        tags = req.body.tags;
      } else if (typeof req.body.tags === 'string') {
        tags = req.body.tags
          .split(',')
          .map(t => t.trim().replace(/^#/, ''))
          .filter(Boolean);
      }
    }

    // Extract document text if supported (PDF, text, code, etc.)
    const extractedText = await extractDocumentText(storagePath, mimeType);

    // Generate embeddings combining description, extracted text, and tags
    const embedding = computeFileEmbedding(userDescription, extractedText, tags);

    const now = new Date().toISOString();
    const fileId = uuidv4();

    // Store in SQLite database
    const insertStmt = db.prepare(`
      INSERT INTO files (
        id, user_id, original_filename, storage_path, mime_type, file_size,
        user_description, extracted_text, tags, embedding, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertStmt.run(
      fileId,
      userId,
      originalFilename,
      storagePath,
      mimeType,
      fileSize,
      userDescription,
      extractedText,
      JSON.stringify(tags),
      JSON.stringify(embedding),
      now,
      now
    );

    const savedRecord = {
      id: fileId,
      user_id: userId,
      original_filename: originalFilename,
      storage_path: storagePath,
      mime_type: mimeType,
      file_size: fileSize,
      user_description: userDescription,
      extracted_text: extractedText,
      tags: tags,
      created_at: now,
      updated_at: now
    };

    res.status(201).json({
      message: 'File saved successfully with context and embeddings',
      file: savedRecord
    });
  } catch (err) {
    console.error('Error handling upload:', err);
    res.status(500).json({ error: 'Failed to process file upload: ' + err.message });
  }
});

/**
 * Edit Description and Tags API
 */
app.patch('/api/files/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const authUser = await resolveAuthUser(req);
    const userId = authUser.id;

    const file = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, userId);
    if (!file) {
      return res.status(404).json({ error: 'File not found or access denied' });
    }

    let updatedDescription = file.user_description;
    if (req.body.user_description !== undefined) {
      updatedDescription = req.body.user_description.trim();
    }

    let updatedTags = JSON.parse(file.tags || '[]');
    if (req.body.tags !== undefined) {
      if (Array.isArray(req.body.tags)) {
        updatedTags = req.body.tags;
      } else if (typeof req.body.tags === 'string') {
        updatedTags = req.body.tags
          .split(',')
          .map(t => t.trim().replace(/^#/, ''))
          .filter(Boolean);
      }
    }

    const newEmbedding = computeFileEmbedding(updatedDescription, file.extracted_text, updatedTags);
    const now = new Date().toISOString();

    const updateStmt = db.prepare(`
      UPDATE files
      SET user_description = ?, tags = ?, embedding = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `);

    updateStmt.run(
      updatedDescription,
      JSON.stringify(updatedTags),
      JSON.stringify(newEmbedding),
      now,
      id,
      userId
    );

    res.json({
      message: 'File description and embeddings updated successfully',
      file: {
        id: file.id,
        user_id: file.user_id,
        original_filename: file.original_filename,
        user_description: updatedDescription,
        extracted_text: file.extracted_text,
        tags: updatedTags,
        updated_at: now
      }
    });
  } catch (err) {
    console.error('Error updating file:', err);
    res.status(500).json({ error: 'Failed to update description: ' + err.message });
  }
});

/**
 * Search API
 */
app.get('/api/search', async (req, res) => {
  try {
    const query = req.query.q || '';
    const authUser = await resolveAuthUser(req);
    const userId = authUser.id;

    const results = searchFiles(userId, query);
    res.json({
      query: query,
      total: results.length,
      results: results
    });
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Search failed: ' + err.message });
  }
});

/**
 * Download / View file API
 */
app.get('/api/files/:id/download', async (req, res) => {
  try {
    const { id } = req.params;
    const authUser = await resolveAuthUser(req);
    const userId = authUser.id;

    const file = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, userId);
    if (!file) {
      return res.status(404).json({ error: 'File not found or permission denied' });
    }

    if (!fs.existsSync(file.storage_path)) {
      return res.status(404).json({ error: 'Physical file not found on disk' });
    }

    res.download(file.storage_path, file.original_filename);
  } catch (err) {
    res.status(500).json({ error: 'Error downloading file: ' + err.message });
  }
});

/**
 * Delete file API
 */
app.delete('/api/files/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const authUser = await resolveAuthUser(req);
    const userId = authUser.id;

    const file = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, userId);
    if (!file) {
      return res.status(404).json({ error: 'File not found or permission denied' });
    }

    if (fs.existsSync(file.storage_path)) {
      fs.unlinkSync(file.storage_path);
    }

    db.prepare('DELETE FROM files WHERE id = ? AND user_id = ?').run(id, userId);
    res.json({ message: 'File deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Error deleting file: ' + err.message });
  }
});

// Start Server
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`LifeTrace Core server is running on http://localhost:${PORT}`);
  });
}

module.exports = app;
