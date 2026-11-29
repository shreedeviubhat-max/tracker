// Embeddings generator & vector similarity for LifeTrace
// Supports hybrid semantic search combining:
// 1. Text token / character n-gram cosine similarity (semantic embedding vector)
// 2. Keyword token matching & BM25-style frequency scoring
// 3. Synonym / concept expansion for domain terms (e.g., DBMS, normalization, 1NF/2NF/3NF/BCNF, database design, notes, guides)

const CONCEPT_MAP = {
  "3nf": ["third normal form", "normalization", "dbms", "database design", "database notes", "relational database"],
  "2nf": ["second normal form", "normalization", "dbms", "database design", "database notes"],
  "1nf": ["first normal form", "normalization", "dbms", "database design", "database notes"],
  "bcnf": ["boyce codd normal form", "normalization", "dbms", "database design", "database notes"],
  "normalization": ["dbms", "normal forms", "database design", "1nf", "2nf", "3nf", "bcnf", "relational database", "schema design"],
  "dbms": ["database", "database management system", "sql", "normalization", "relational", "tables", "schema"],
  "database": ["dbms", "sql", "data storage", "relational", "schema", "tables"],
  "design": ["architecture", "schema", "normalization", "structure", "model"],
  "material": ["notes", "study", "slides", "documentation", "guide", "reference"],
  "notes": ["material", "study", "lecture", "guide", "reference", "summary"],
  "studying": ["study", "notes", "revision", "exam", "learning"],
  "study": ["studying", "notes", "revision", "material", "learning"]
};

// Simple hashing vectorizer with concept enrichment to produce deterministic dense embeddings
function generateEmbedding(text, dimensions = 128) {
  if (!text || typeof text !== 'string') return new Array(dimensions).fill(0);

  const cleanText = text.toLowerCase();
  const tokens = cleanText.match(/\b[a-z0-9_-]+\b/g) || [];
  const vector = new Array(dimensions).fill(0);

  // Expanded tokens using concept map
  const allTokens = [...tokens];
  for (const token of tokens) {
    if (CONCEPT_MAP[token]) {
      for (const synonym of CONCEPT_MAP[token]) {
        const subTokens = synonym.split(/\s+/);
        allTokens.push(...subTokens);
      }
    }
  }

  // Generate n-grams and token hashes
  allTokens.forEach((token, index) => {
    // Single token hash
    let hash = 0;
    for (let i = 0; i < token.length; i++) {
      hash = (hash << 5) - hash + token.charCodeAt(i);
      hash |= 0;
    }
    const bucket = Math.abs(hash) % dimensions;
    vector[bucket] += 1.0;

    // Substrings / character n-grams for typo resilience & partial matching
    if (token.length > 3) {
      for (let i = 0; i <= token.length - 3; i++) {
        const trigram = token.slice(i, i + 3);
        let triHash = 0;
        for (let j = 0; j < 3; j++) {
          triHash = (triHash << 5) - triHash + trigram.charCodeAt(j);
          triHash |= 0;
        }
        const triBucket = Math.abs(triHash) % dimensions;
        vector[triBucket] += 0.3;
      }
    }
  });

  // Normalize to unit vector
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    norm += vector[i] * vector[i];
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dimensions; i++) {
      vector[i] /= norm;
    }
  }

  return vector;
}

function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

module.exports = {
  generateEmbedding,
  cosineSimilarity,
  CONCEPT_MAP
};
