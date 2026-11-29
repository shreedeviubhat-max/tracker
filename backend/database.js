const path = require('path');
const fs = require('fs');

let db = null;

try {
  const Database = require('better-sqlite3');
  // In serverless environments like Vercel or AWS Lambda, the project directory is read-only.
  // Only /tmp is writable.
  const isServerless = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NODE_ENV === 'production';
  const dataDir = isServerless ? '/tmp' : path.join(__dirname, '..', 'data');

  if (!fs.existsSync(dataDir)) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
    } catch (e) {
      console.warn('Could not create data dir:', e.message);
    }
  }

  const dbPath = path.join(dataDir, 'lifetrace.db');
  db = new Database(dbPath);

  try {
    db.pragma('journal_mode = WAL');
  } catch (e) {
    // WAL might fail on some serverless shared filesystems, continue with standard
  }

  // Initialize tables
  db.exec(`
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

    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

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

    CREATE INDEX IF NOT EXISTS idx_files_user_id ON files(user_id);
    CREATE INDEX IF NOT EXISTS idx_files_created_at ON files(created_at);
  `);
} catch (err) {
  console.error('SQLite initialization fallback (in-memory store):', err.message);

  // In-memory mock if native SQLite binary cannot be compiled in certain serverless environments
  const memoryUsers = new Map();
  const memoryFiles = new Map();

  db = {
    prepare: (query) => {
      const q = query.toLowerCase();

      return {
        run: (...args) => {
          if (q.includes('insert into users') || q.includes('insert or replace into users')) {
            const [id, name, email, phone, password_hash, photo_path, email_verified, created_at, updated_at] = args;
            memoryUsers.set(email.toLowerCase(), { id, name, email, phone, password_hash, photo_path, email_verified, created_at, updated_at });
          } else if (q.includes('insert into files') || q.includes('insert or replace into files')) {
            const [id, user_id, original_filename, storage_path, mime_type, file_size, user_description, extracted_text, tags, embedding, created_at, updated_at] = args;
            memoryFiles.set(id, { id, user_id, original_filename, storage_path, mime_type, file_size, user_description, extracted_text, tags, embedding, created_at, updated_at });
          } else if (q.includes('update files')) {
            const [user_description, tags, embedding, updated_at, id, user_id] = args;
            const item = memoryFiles.get(id);
            if (item) {
              item.user_description = user_description;
              item.tags = tags;
              item.embedding = embedding;
              item.updated_at = updated_at;
            }
          } else if (q.includes('delete from files')) {
            const [id] = args;
            memoryFiles.delete(id);
          }
          return { changes: 1 };
        },
        get: (...args) => {
          if (q.includes('from users where email = ?')) {
            return memoryUsers.get(args[0].toLowerCase()) || null;
          }
          if (q.includes('from files where id = ?')) {
            return memoryFiles.get(args[0]) || null;
          }
          return null;
        },
        all: (...args) => {
          if (q.includes('from files where user_id = ?')) {
            const uid = args[0];
            return Array.from(memoryFiles.values()).filter(f => f.user_id === uid);
          }
          return Array.from(memoryFiles.values());
        }
      };
    },
    exec: () => {}
  };
}

module.exports = db;
