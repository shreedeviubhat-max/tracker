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

// Helper: validate standard email
function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email.trim().toLowerCase());
}

// Helper: extract user identity safely from request headers/body
function resolveAuthUser(req) {
  const reqUserId = req.headers['x-user-id'] || req.body?.user_id || req.query?.user_id || 'default_user';
  const reqEmail = req.headers['x-user-email'] || req.body?.user_email || reqUserId;
  return { id: reqUserId, email: reqEmail };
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

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Serve static frontend files
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Serve raw uploads safely
app.use('/uploads', express.static(uploadsDir));

// ==========================================
// DIRECT AUTHENTICATION ENDPOINTS (NO OTP)
// ==========================================

/**
 * 1. Direct Registration:
 * Fields: name, email, phone, password, photo (optional)
 * Validates uniqueness, hashes password, saves user immediately to database and logs in!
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

    // Check if user is already registered
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      return res.status(400).json({
        error: 'This email is already registered. Please go to Log In instead.'
      });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);
    const photoPath = req.file ? req.file.path : '';
    const userId = uuidv4();
    const now = new Date().toISOString();

    // Save directly to database
    db.prepare(`
      INSERT INTO users (id, name, email, phone, password_hash, photo_path, email_verified, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      userId,
      name.trim(),
      cleanEmail,
      phone.trim(),
      passwordHash,
      photoPath,
      now,
      now
    );

    const photoUrl = photoPath ? `/uploads/${path.basename(photoPath)}` : null;

    res.status(201).json({
      message: 'Account created successfully!',
      session: {
        access_token: 'lifetrace_token_' + userId + '_' + Date.now()
      },
      user: {
        id: userId,
        name: name.trim(),
        email: cleanEmail,
        phone: phone.trim(),
        photo_url: photoUrl,
        created_at: now
      }
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Failed to create account: ' + err.message });
  }
});

/**
 * 2. Direct Login:
 * Fields: name, email, phone, password
 * Validates credentials directly and logs the user in immediately!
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

    // Verify phone match (digits only comparison)
    const storedPhoneClean = (user.phone || '').replace(/[^0-9]/g, '');
    const enteredPhoneClean = phone.trim().replace(/[^0-9]/g, '');
    if (storedPhoneClean && enteredPhoneClean && storedPhoneClean !== enteredPhoneClean) {
      return res.status(401).json({ error: 'Phone number does not match registered account records.' });
    }

    const photoUrl = user.photo_path ? `/uploads/${path.basename(user.photo_path)}` : null;

    res.json({
      message: 'Login successful!',
      session: {
        access_token: 'lifetrace_token_' + user.id + '_' + Date.now()
      },
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        photo_url: photoUrl,
        created_at: user.created_at
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to process login: ' + err.message });
  }
});

/**
 * 3. Logout API
 */
app.post('/api/auth/logout', (req, res) => {
  res.json({ message: 'Logged out successfully' });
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

    const authUser = resolveAuthUser(req);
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
    const authUser = resolveAuthUser(req);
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
    const authUser = resolveAuthUser(req);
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
    const authUser = resolveAuthUser(req);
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
    const authUser = resolveAuthUser(req);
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
