const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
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

// Uploads storage directory
const uploadsDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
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

// Serve static frontend files
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Serve raw uploads safely
app.use('/uploads', express.static(uploadsDir));

// Rate limiting map for OTP requests in memory
const otpRateLimitMap = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 60 seconds per email request

// Helper: validate standard email
function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email.trim().toLowerCase());
}

// Helper: check if a user is already registered in local records / supabase
async function checkUserRegistered(email) {
  // Check in SQLite database first
  const existingInFiles = db.prepare('SELECT 1 FROM files WHERE user_id = ? LIMIT 1').get(email);
  if (existingInFiles) return true;

  if (supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers();
      if (!error && data && data.users) {
        return data.users.some(u => (u.email || '').toLowerCase() === email.toLowerCase());
      }
    } catch (e) {
      // Ignore admin lookup if service key is mock/local
    }
  }
  return false;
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
        // Fall back to token string or body user_id for dev/offline testing
      }
    }
  }

  // Fallback to request user_id / email header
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
    // If a file has no description or extracted text, do not invent its contents.
    return [];
  }
  return generateEmbedding(combinedText);
}

// ==========================================
// SUPABASE EMAIL OTP AUTHENTICATION ENDPOINTS
// ==========================================

/**
 * Public configuration endpoint for frontend client initialization
 */
app.get('/api/auth/config', (req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || ''
  });
});

/**
 * 1. Send 6-Digit Email OTP
 * Supports mode: 'register' | 'login'
 * If mode === 'login': user must be already registered.
 * If mode === 'register': registers new account.
 */
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { email, mode } = req.body;
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const isLoginMode = mode === 'login';

    // Check rate limit: 1 OTP request every 60 seconds
    const lastRequestTime = otpRateLimitMap.get(cleanEmail);
    const now = Date.now();
    if (lastRequestTime && (now - lastRequestTime) < RATE_LIMIT_WINDOW_MS) {
      const waitSeconds = Math.ceil((RATE_LIMIT_WINDOW_MS - (now - lastRequestTime)) / 1000);
      return res.status(429).json({
        error: `Please wait ${waitSeconds} seconds before requesting a new OTP.`
      });
    }

    // Set rate limit timestamp immediately
    otpRateLimitMap.set(cleanEmail, now);

    const client = supabaseAdmin || supabasePublic;
    if (!client) {
      return res.status(500).json({
        error: 'Supabase client is not configured. Please verify SUPABASE_URL and SUPABASE_ANON_KEY in .env.'
      });
    }

    // For login mode: shouldCreateUser is false
    // For register mode: shouldCreateUser is true
    const { data, error } = await client.auth.signInWithOtp({
      email: cleanEmail,
      options: {
        shouldCreateUser: !isLoginMode
      }
    });

    if (error) {
      console.error('Supabase OTP send error:', error);
      // Helpful feedback if user is trying to log in but isn't registered yet
      if (isLoginMode && (error.message.includes('Signups not allowed') || error.message.includes('not found') || error.status === 400)) {
        return res.status(400).json({
          error: 'This email is not registered yet. Please click Register to create an account.'
        });
      }
      return res.status(400).json({ error: error.message });
    }

    res.json({
      message: `A 6-digit OTP has been sent to your email address for ${isLoginMode ? 'Login' : 'Registration'}.`,
      email: cleanEmail,
      mode: isLoginMode ? 'login' : 'register'
    });
  } catch (err) {
    console.error('Error sending OTP:', err);
    res.status(500).json({ error: 'Failed to send OTP: ' + err.message });
  }
});

/**
 * 2. Verify 6-Digit Email OTP
 */
app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const { email, token } = req.body;
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email address.' });
    }

    const cleanToken = (token || '').toString().trim();
    if (!cleanToken || cleanToken.length !== 6 || !/^\d{6}$/.test(cleanToken)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit OTP code.' });
    }

    const client = supabaseAdmin || supabasePublic;
    if (!client) {
      return res.status(500).json({ error: 'Supabase client is not configured.' });
    }

    const { data, error } = await client.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: cleanToken,
      type: 'email'
    });

    if (error) {
      console.error('OTP verification failed:', error);
      return res.status(400).json({ error: error.message || 'Invalid or expired OTP code.' });
    }

    res.json({
      message: 'Authentication successful',
      session: {
        access_token: data.session?.access_token,
        refresh_token: data.session?.refresh_token,
        expires_at: data.session?.expires_at
      },
      user: {
        id: data.user?.id || email.trim().toLowerCase(),
        email: data.user?.email || email.trim().toLowerCase(),
        created_at: data.user?.created_at
      }
    });
  } catch (err) {
    console.error('Error verifying OTP:', err);
    res.status(500).json({ error: 'OTP verification failed: ' + err.message });
  }
});

/**
 * 3. Logout API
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

    // Recalculate embeddings with new description and tags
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
