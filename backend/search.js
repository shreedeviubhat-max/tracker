const db = require('./database');
const { generateEmbedding, cosineSimilarity } = require('./embeddings');

/**
 * Perform intelligent search over user's files:
 * 1. Original file name
 * 2. User-written description
 * 3. Extracted text from PDFs and supported documents
 * 4. AI-generated embeddings of description and extracted content (semantic cosine search)
 * 5. User-defined tags
 * 
 * Strict privacy: Only search files belonging to userId
 */
function searchFiles(userId, query, limit = 20) {
  if (!userId) return [];
  if (!query || !query.trim()) {
    // Return most recent files for this user
    const stmt = db.prepare(`
      SELECT id, user_id, original_filename, storage_path, mime_type, file_size,
             user_description, extracted_text, tags, created_at, updated_at
      FROM files
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `);
    const rows = stmt.all(userId, limit);
    return rows.map(r => ({
      ...r,
      tags: JSON.parse(r.tags || '[]'),
      score: 1.0,
      matchSource: 'Recent Files',
      snippet: r.user_description || (r.extracted_text ? r.extracted_text.slice(0, 160) + '...' : '')
    }));
  }

  const cleanQuery = query.trim().toLowerCase();
  const queryTokens = cleanQuery.match(/\b[a-z0-9_-]+\b/g) || [];
  const queryVector = generateEmbedding(cleanQuery);

  // Fetch all user's files to compute multi-factor scores and semantic similarity
  const stmt = db.prepare(`
    SELECT id, user_id, original_filename, storage_path, mime_type, file_size,
           user_description, extracted_text, tags, embedding, created_at, updated_at
    FROM files
    WHERE user_id = ?
  `);
  const files = stmt.all(userId);

  const scoredFiles = [];

  for (const file of files) {
    const filenameLower = (file.original_filename || '').toLowerCase();
    const descLower = (file.user_description || '').toLowerCase();
    const extractedLower = (file.extracted_text || '').toLowerCase();
    const tags = JSON.parse(file.tags || '[]');
    const tagsLower = tags.map(t => String(t).toLowerCase());
    const fileVector = JSON.parse(file.embedding || '[]');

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

    // 2. User-written description match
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

    // 3. User tags match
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

    // 4. Extracted document text match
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

    // 5. Semantic / vector similarity
    let semanticScore = 0;
    if (fileVector && fileVector.length > 0) {
      semanticScore = cosineSimilarity(queryVector, fileVector);
      if (semanticScore > 0.25) {
        matchSources.push(`Semantic Match (${Math.round(semanticScore * 100)}%)`);
      }
    }

    // Combined score: keyword boosts + weighted semantic cosine similarity
    const totalScore = keywordScore + (semanticScore * 6.0);

    // Keep if either semantic similarity is strong OR keyword hit occurred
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
        tags: tags,
        created_at: file.created_at,
        updated_at: file.updated_at,
        score: totalScore,
        semanticScore: semanticScore,
        matchSources: matchSources.length > 0 ? matchSources : ['Semantic Context'],
        snippet: relevantSnippet
      });
    }
  }

  // Rank by highest relevance score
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
