const { getIsMongoConnected, sqliteDb } = require('./database');
const { File } = require('./models');
const { generateEmbedding, cosineSimilarity } = require('./embeddings');

/**
 * Intelligent search:
 * Strictly prioritizes:
 * 1. User-written description
 * 2. User-given keywords / tags
 * 3. Semantic AI embeddings of description & content
 * (Filename is only considered as a fallback when description/tags do not match)
 */
async function searchFiles(userId, query, limit = 30) {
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

  // If no query entered, return all recent files in upload order
  if (!query || !query.trim()) {
    return rawFiles.slice(0, limit).map(r => ({
      ...r,
      score: 1.0,
      matchSource: 'Uploaded File',
      snippet: r.user_description || (r.extracted_text ? r.extracted_text.slice(0, 160) + '...' : '')
    }));
  }

  const cleanQuery = query.trim().toLowerCase();
  const queryTokens = cleanQuery.match(/\b[a-z0-9_-]+\b/g) || [];
  const queryVector = generateEmbedding(cleanQuery);

  const scoredFiles = [];

  for (const file of rawFiles) {
    const descLower = (file.user_description || '').toLowerCase();
    const tagsLower = (file.tags || []).map(t => String(t).toLowerCase());
    const extractedLower = (file.extracted_text || '').toLowerCase();
    const filenameLower = (file.original_filename || '').toLowerCase();
    const fileVector = file.embedding || [];

    let descScore = 0;
    let tagScore = 0;
    let matchSources = [];
    let relevantSnippet = '';

    // 1. PRIMARY MATCH: User Description
    if (descLower.includes(cleanQuery)) {
      descScore += 10.0;
      matchSources.push('Description Match');
      relevantSnippet = highlightSnippet(file.user_description, cleanQuery);
    } else {
      for (const t of queryTokens) {
        if (descLower.includes(t)) {
          descScore += 3.5;
          if (!matchSources.includes('Description Match')) matchSources.push('Description Match');
          if (!relevantSnippet) relevantSnippet = highlightSnippet(file.user_description, t);
        }
      }
    }

    // 2. PRIMARY MATCH: User Keywords / Tags
    for (const tag of tagsLower) {
      if (tag === cleanQuery || cleanQuery.includes(tag)) {
        tagScore += 8.0;
        matchSources.push(`Tag: #${tag}`);
      } else {
        for (const t of queryTokens) {
          if (tag.includes(t)) {
            tagScore += 3.0;
            if (!matchSources.includes(`Tag: #${tag}`)) matchSources.push(`Tag: #${tag}`);
          }
        }
      }
    }

    // 3. Extracted Document Content Match
    let contentScore = 0;
    if (extractedLower.includes(cleanQuery)) {
      contentScore += 4.0;
      matchSources.push('Content Match');
      if (!relevantSnippet) relevantSnippet = highlightSnippet(file.extracted_text, cleanQuery);
    } else {
      for (const t of queryTokens) {
        if (extractedLower.includes(t)) {
          contentScore += 1.5;
          if (!matchSources.includes('Content Match')) matchSources.push('Content Match');
          if (!relevantSnippet) relevantSnippet = highlightSnippet(file.extracted_text, t);
        }
      }
    }

    // 4. Semantic AI Embedding Cosine Match
    let semanticScore = 0;
    if (fileVector && fileVector.length > 0) {
      semanticScore = cosineSimilarity(queryVector, fileVector);
      if (semanticScore > 0.25) {
        matchSources.push(`Semantic Match (${Math.round(semanticScore * 100)}%)`);
      }
    }

    // 5. LOW-PRIORITY FALLBACK: Filename (only if no description/tags hit, gives minor boost)
    let filenameScore = 0;
    if (filenameLower.includes(cleanQuery)) {
      filenameScore += 1.5;
      if (matchSources.length === 0) matchSources.push('Filename');
    }

    // Combined score: heavily weights description and keywords
    const totalScore = descScore + tagScore + contentScore + (semanticScore * 6.0) + filenameScore;

    // Must match either description, tags, extracted text, semantic meaning, or fallback filename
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
        matchSources: matchSources.length > 0 ? matchSources : ['Context Match'],
        snippet: relevantSnippet
      });
    }
  }

  // Highest relevance score first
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
