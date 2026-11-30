const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');

const mongoUri = process.env.MONGODB_URI;
let isMongoConnected = false;

// 1. Connect to MongoDB Atlas if MONGODB_URI is provided
if (mongoUri) {
  mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000
  }).then(() => {
    isMongoConnected = true;
    console.log('✔ Successfully connected to MongoDB Atlas (Permanent Cloud Database)');
  }).catch((err) => {
    console.warn('MongoDB Atlas connection failed, falling back to local SQLite:', err.message);
  });
}

// 2. Local SQLite initialization as instant fallback
let sqliteDb = null;
try {
  const Database = require('better-sqlite3');
  const isServerless = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NODE_ENV === 'production';
  const dataDir = isServerless ? '/tmp' : path.join(__dirname, '..', 'data');

  if (!fs.existsSync(dataDir)) {
    try { fs.mkdirSync(dataDir, { recursive: true }); } catch (e) {}
  }

  const dbPath = path.join(dataDir, 'lifetrace.db');
  sqliteDb = new Database(dbPath);

  try { sqliteDb.pragma('journal_mode = WAL'); } catch (e) {}

  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      photo_path TEXT DEFAULT '',
      email_verified INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      user_description TEXT DEFAULT '',
      extracted_text TEXT DEFAULT '',
      tags TEXT DEFAULT '[]',
      embedding TEXT DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
} catch (e) {
  console.warn('SQLite init note:', e.message);
}

// Export sqliteDb as default/direct export for legacy compatibility with prepare()
if (sqliteDb) {
  sqliteDb.getIsMongoConnected = () => isMongoConnected && mongoose.connection.readyState === 1;
  sqliteDb.sqliteDb = sqliteDb;
  sqliteDb.mongoose = mongoose;
  module.exports = sqliteDb;
} else {
  module.exports = {
    getIsMongoConnected: () => isMongoConnected && mongoose.connection.readyState === 1,
    sqliteDb,
    mongoose
  };
}
