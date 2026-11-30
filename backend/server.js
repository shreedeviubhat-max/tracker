const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { v4: uuidv4 } = require('uuid');

const { getIsMongoConnected, sqliteDb } = require('./database');
const { User, File } = require('./models');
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
    database: getIsMongoConnected() ? 'MongoDB Atlas' : 'SQLite Local',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Serve static frontend files
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Serve raw uploads safely
app.use('/uploads', express.static(uploadsDir));

// ==========================================
// DIRECT AUTHENTICATION (MONGODB ATLAS + SQLITE FALLBACK)
// ==========================================

/**
 * 1. Direct Registration:
 * Saves new user to MongoDB Atlas (or SQLite fallback)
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
    const photoPath = req.file ? req.file.path : '';
    const passwordHash = await bcrypt.hash(password, 10);
    const now = new Date().toISOString();

    let createdUser = null;

    // A. If MongoDB Atlas is active
    if (getIsMongoConnected()) {
      const existingUser = await User.findOne({ email: cleanEmail });
      if (existingUser) {
        return res.status(400).json({ error: 'This email is already registered. Please go to Sign In.' });
      }

      const doc = await User.create({
        name: name.trim(),
        email: cleanEmail,
        phone: phone.trim(),
        password_hash: passwordHash,
        photo_path: photoPath,
        email_verified: true
      });

      createdUser = {
        id: doc._id.toString(),
        name: doc.name,
        email: doc.email,
        phone: doc.phone,
        photo_url: photoPath ? `/uploads/${path.basename(photoPath)}` : null,
        created_at: doc.created_at
      };
    }

    // B. SQLite Fallback if Mongo not configured
    if (!createdUser && sqliteDb) {
      const existing = sqliteDb.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
      if (existing) {
        return res.status(400).json({ error: 'This email is already registered. Please go to Sign In.' });
      }

      const userId = uuidv4();
      sqliteDb.prepare(`
        INSERT INTO users (id, name, email, phone, password_hash, photo_path, email_verified, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(userId, name.trim(), cleanEmail, phone.trim(), passwordHash, photoPath, now, now);

      createdUser = {
        id: userId,
        name: name.trim(),
        email: cleanEmail,
        phone: phone.trim(),
        photo_url: photoPath ? `/uploads/${path.basename(photoPath)}` : null,
        created_at: now
      };
    }

    res.status(201).json({
      message: 'Account created successfully!',
      session: {
        access_token: 'lifetrace_token_' + createdUser.id + '_' + Date.now()
      },
      user: createdUser
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Failed to create account: ' + err.message });
  }
});

/**
 * 2. Direct Login:
 * Authenticates user against MongoDB Atlas (or SQLite fallback)
 */
app.post('/api/auth/login', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!password) {
      return res.status(400).json({ error: 'Please enter your password.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    let user = null;

    // A. Check MongoDB Atlas
    if (getIsMongoConnected()) {
      user = await User.findOne({ email: cleanEmail }).lean();
      if (user) {
        user.id = user._id.toString();
      }
    }

    // B. Check SQLite Fallback
    if (!user && sqliteDb) {
      user = sqliteDb.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
    }

    if (!user) {
      return res.status(404).json({
        error: 'No account found with this email. Please create an account first.'
      });
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Incorrect password. Please try again.' });
    }

    // Optional phone check
    const storedPhone = (user.phone || '').replace(/[^0-9]/g, '');
    const enteredPhone = (phone || '').replace(/[^0-9]/g, '');
    if (storedPhone && enteredPhone && storedPhone !== enteredPhone) {
      return res.status(401).json({ error: 'Phone number does not match registered account records.' });
    }

    const photoUrl = user.photo_path ? `/uploads/${path.basename(user.photo_path)}` : null;

    res.json({
      message: 'Sign In successful!',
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
        tags = req.body.tags.split(',').map(t => t.trim().replace(/^#/, '')).filter(Boolean);
      }
    }

    // Extract document text if supported (PDF, text, code, etc.)
    const extractedText = await extractDocumentText(storagePath, mimeType);

    // Generate embeddings combining description, extracted text, and tags
    const embedding = computeFileEmbedding(userDescription, extractedText, tags);

    const now = new Date().toISOString();
    let savedFile = null;

    // A. Save to MongoDB Atlas
    if (getIsMongoConnected()) {
      const doc = await File.create({
        user_id: userId,
        original_filename: originalFilename,
        storage_path: storagePath,
        mime_type: mimeType,
        file_size: fileSize,
        user_description: userDescription,
        extracted_text: extractedText,
        tags: tags,
        embedding: embedding
      });

      savedFile = {
        id: doc._id.toString(),
        user_id: doc.user_id,
        original_filename: doc.original_filename,
        storage_path: doc.storage_path,
        mime_type: doc.mime_type,
        file_size: doc.file_size,
        user_description: doc.user_description,
        extracted_text: doc.extracted_text,
        tags: doc.tags,
        created_at: doc.created_at,
        updated_at: doc.updated_at
      };
    }

    // B. Save to SQLite Fallback
    if (!savedFile && sqliteDb) {
      const fileId = uuidv4();
      sqliteDb.prepare(`
        INSERT INTO files (
          id, user_id, original_filename, storage_path, mime_type, file_size,
          user_description, extracted_text, tags, embedding, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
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

      savedFile = {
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
    }

    res.status(201).json({
      message: 'File saved successfully with context and embeddings',
      file: savedFile
    });
  } catch (err) {
    console.error('Upload error:', err);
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

    let updatedDescription = req.body.user_description !== undefined ? req.body.user_description.trim() : null;
    let updatedTags = null;
    if (req.body.tags !== undefined) {
      if (Array.isArray(req.body.tags)) {
        updatedTags = req.body.tags;
      } else if (typeof req.body.tags === 'string') {
        updatedTags = req.body.tags.split(',').map(t => t.trim().replace(/^#/, '')).filter(Boolean);
      }
    }

    let updatedFile = null;

    // A. Update in MongoDB Atlas
    if (getIsMongoConnected()) {
      const doc = await File.findOne({ _id: id, user_id: userId });
      if (doc) {
        if (updatedDescription !== null) doc.user_description = updatedDescription;
        if (updatedTags !== null) doc.tags = updatedTags;
        doc.embedding = computeFileEmbedding(doc.user_description, doc.extracted_text, doc.tags);
        await doc.save();

        updatedFile = {
          id: doc._id.toString(),
          user_id: doc.user_id,
          original_filename: doc.original_filename,
          user_description: doc.user_description,
          extracted_text: doc.extracted_text,
          tags: doc.tags,
          updated_at: doc.updated_at
        };
      }
    }

    // B. Update in SQLite
    if (!updatedFile && sqliteDb) {
      const file = sqliteDb.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, userId);
      if (file) {
        const desc = updatedDescription !== null ? updatedDescription : file.user_description;
        const tags = updatedTags !== null ? updatedTags : JSON.parse(file.tags || '[]');
        const embedding = computeFileEmbedding(desc, file.extracted_text, tags);
        const now = new Date().toISOString();

        sqliteDb.prepare(`
          UPDATE files SET user_description = ?, tags = ?, embedding = ?, updated_at = ?
          WHERE id = ? AND user_id = ?
        `).run(desc, JSON.stringify(tags), JSON.stringify(embedding), now, id, userId);

        updatedFile = {
          id: file.id,
          user_id: file.user_id,
          original_filename: file.original_filename,
          user_description: desc,
          extracted_text: file.extracted_text,
          tags: tags,
          updated_at: now
        };
      }
    }

    if (!updatedFile) {
      return res.status(404).json({ error: 'File not found or access denied' });
    }

    res.json({
      message: 'File description and embeddings updated successfully',
      file: updatedFile
    });
  } catch (err) {
    console.error('Update file error:', err);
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

    const results = await searchFiles(userId, query);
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

    let file = null;
    if (getIsMongoConnected()) {
      file = await File.findOne({ _id: id, user_id: userId }).lean();
    }
    if (!file && sqliteDb) {
      file = sqliteDb.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, userId);
    }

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

    let file = null;
    if (getIsMongoConnected()) {
      file = await File.findOneAndDelete({ _id: id, user_id: userId });
    }
    if (!file && sqliteDb) {
      file = sqliteDb.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, userId);
      if (file) {
        sqliteDb.prepare('DELETE FROM files WHERE id = ? AND user_id = ?').run(id, userId);
      }
    }

    if (!file) {
      return res.status(404).json({ error: 'File not found or permission denied' });
    }

    if (fs.existsSync(file.storage_path)) {
      fs.unlinkSync(file.storage_path);
    }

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
