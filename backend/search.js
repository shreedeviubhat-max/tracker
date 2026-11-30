const { getIsMongoConnected, sqliteDb } = require('./database');
const { File } = require('./models');
const { generateEmbedding, cosineSimilarity } = require('./embeddings');

/**
 * Multi-source intelligent search supporting both MongoDB Atlas & local database
 */
async function searchFiles(userId, query, limit = 20) {
  if (!userId) return [];

  // 1. Fetch files belonging to this user
  let rawFiles = [];
  if (getIsMongoConnected()) {
    try {
      const docs = await File.find({ user_id: userId }).sort({ created_at: -1 }).lean();
      rawFiles = docs.map(d => ({
        id: d._id.toString(),
        user_id: d.user_id,
        original_filename: d.original_filename,
        storage_path: d.storage_path,
        mime_type: d.mime_type,
        file_size: d.file_size,
        user_description: d.user_description,
        extracted_text: d.extracted_text,
        tags: d.tags || [],
        embedding: d.embedding || [],
        created_at: d.created_at,
        updated_at: d.updated_at
      }));
    } catch (e) {
      console.warn('Mongo search fallback to sqlite:', e.message);
    }
  }

  // Fallback to SQLite if Mongo not connected or returned empty
  if (rawFiles.length === 0 && sqliteDb) {
    try {
      const rows = sqliteDb.prepare('SELECT * FROM files WHERE user_id = ? ORDER BY created_at DESC').all(userId);
      rawFiles = rows.map(r => ({
        ...r,
        tags: typeof r.tags === 'string' ? JSON.parse(r.tags || '[]') : (r.tags || []),
        embedding: typeof r.embedding === 'string' ? JSON.parse(r.embedding || '[]') : (r.embedding || [])
      }));
    } catch (e) {}
  }

  // If no query string, return recent files
  if (!query || !query.trim()) {
    return rawFiles.slice(0, limit).map(r => ({
      ...r,
      score: 1.0,
      matchSource: 'Recent Files',
      snippet: r.user_description || (r.extracted_text ? r.extracted_text.slice(0, 160) + '...' : '')
    }));
  }

  const cleanQuery = query.trim().toLowerCase();
  const queryTokens = cleanQuery.match(/\b[a-z0-9_-]+\b/g) || [];
  const queryVector = generateEmbedding(cleanQuery);

  const scoredFiles = [];

  for (const file of rawFiles) {
    const filenameLower = (file.original_filename || '').toLowerCase();
    const descLower = (file.user_description || '').toLowerCase();
    const extractedLower = (file.extracted_text || '').toLowerCase();
    const tagsLower = (file.tags || []).map(t => String(t).toLowerCase());
    const fileVector = file.embedding || [];

    let keywordScore = 0;
    let matchSources = [];
    let relevantSnippet = '';

    // 1. Filename match
    if (filenameLower.includes(cleanQuery)) {
      keywordScore += 4.0;
      matchSources.push('File Name');
    } else {
      for (const t of queryTokens) {
        if (filenameLower.includes(t)) {
          keywordScore += 1.5;
          if (!matchSources.includes('File Name')) matchSources.push('File Name');
        }
      }
    }

    // 2. User description match
    if (descLower.includes(cleanQuery)) {
      keywordScore += 5.0;
      matchSources.push('User Description');
      relevantSnippet = highlightSnippet(file.user_description, cleanQuery);
    } else {
      for (const t of queryTokens) {
        if (descLower.includes(t)) {
          keywordScore += 2.0;
          if (!matchSources.includes('User Description')) matchSources.push('User Description');
          if (!relevantSnippet) relevantSnippet = highlightSnippet(file.user_description, t);
        }
      }
    }

    // 3. Tags match
    for (const tag of tagsLower) {
      if (tag === cleanQuery || cleanQuery.includes(tag)) {
        keywordScore += 3.5;
        matchSources.push(`Tag (#${tag})`);
      } else {
        for (const t of queryTokens) {
          if (tag.includes(t)) {
            keywordScore += 1.5;
            if (!matchSources.includes(`Tag (#${tag})`)) matchSources.push(`Tag (#${tag})`);
          }
        }
      }
    }

    // 4. Extracted document text
    if (extractedLower.includes(cleanQuery)) {
      keywordScore += 3.5;
      matchSources.push('Extracted Content');
      if (!relevantSnippet) relevantSnippet = highlightSnippet(file.extracted_text, cleanQuery);
    } else {
      for (const t of queryTokens) {
        if (extractedLower.includes(t)) {
          keywordScore += 1.2;
          if (!matchSources.includes('Extracted Content')) matchSources.push('Extracted Content');
          if (!relevantSnippet) relevantSnippet = highlightSnippet(file.extracted_text, t);
        }
      }
    }

    // 5. Semantic Cosine Vector Similarity
    let semanticScore = 0;
    if (fileVector && fileVector.length > 0) {
      semanticScore = cosineSimilarity(queryVector, fileVector);
      if (semanticScore > 0.25) {
        matchSources.push(`Semantic Match (${Math.round(semanticScore * 100)}%)`);
      }
    }

    const totalScore = keywordScore + (semanticScore * 6.0);

    if (totalScore > 0.6 || semanticScore > 0.28) {
      if (!relevantSnippet) {
        relevantSnippet = file.user_description || (file.extracted_text ? file.extracted_text.slice(0, 160) + '...' : '');
      }

      scoredFiles.push({
        id: file.id,
        user_id: file.user_id,
        original_filename: file.original_filename,
        storage_path: file.storage_path,
        mime_type: file.mime_type,
        file_size: file.file_size,
        user_description: file.user_description,
        extracted_text: file.extracted_text,
        tags: file.tags,
        created_at: file.created_at,
        updated_at: file.updated_at,
        score: totalScore,
        semanticScore: semanticScore,
        matchSources: matchSources.length > 0 ? matchSources : ['Semantic Context'],
        snippet: relevantSnippet
      });
    }
  }

  scoredFiles.sort((a, b) => b.score - a.score);
  return scoredFiles.slice(0, limit);
}

function highlightSnippet(text, queryWord, windowSize = 140) {
  if (!text) return '';
  const idx = text.toLowerCase().indexOf(queryWord.toLowerCase());
  if (idx === -1) {
    return text.slice(0, windowSize) + (text.length > windowSize ? '...' : '');
  }
  const start = Math.max(0, idx - 40);
  const end = Math.min(text.length, idx + queryWord.length + 80);
  let snippet = text.slice(start, end);
  if (start > 0) snippet = '...' + snippet;
  if (end < text.length) snippet = snippet + '...';
  return snippet;
}

module.exports = {
  searchFiles
};
