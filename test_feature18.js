// Automated verification script for Feature 18
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const db = require('./backend/database');
const { searchFiles } = require('./backend/search');
const { generateEmbedding, cosineSimilarity } = require('./backend/embeddings');
const { extractDocumentText } = require('./backend/extractor');

async function runTests() {
  console.log('--- Starting LifeTrace Feature 18 Automated Verification ---');

  // Clear previous test records
  db.prepare("DELETE FROM files WHERE user_id LIKE 'test_%'").run();

  const userId = 'test_user_alice';
  const otherUserId = 'test_user_bob';

  // 1. Requirement check: Store file with separate description, tags, filename
  const testFile1 = {
    id: 'f1-test-dbms',
    user_id: userId,
    original_filename: 'IMG_2026_11_29.jpg',
    storage_path: 'C:\\Users\\Dell\\OneDrive\\Documents\\MY_PROJECTS\\Tracker\\uploads\\test_img.jpg',
    mime_type: 'image/jpeg',
    file_size: 1048576,
    user_description: 'These are my DBMS notes about normalization, including 1NF, 2NF, 3NF and BCNF. I saved them for studying.',
    extracted_text: '', // image without OCR
    tags: JSON.stringify(['dbms', 'normalization', 'notes', 'exams']),
    created_at: '2026-11-29T10:00:00.000Z',
    updated_at: '2026-11-29T10:00:00.000Z'
  };

  const embedding1 = generateEmbedding([testFile1.user_description, ...JSON.parse(testFile1.tags)].join(' '));
  testFile1.embedding = JSON.stringify(embedding1);

  const insert = db.prepare(`
    INSERT INTO files (id, user_id, original_filename, storage_path, mime_type, file_size,
                       user_description, extracted_text, tags, embedding, created_at, updated_at)
    VALUES (@id, @user_id, @original_filename, @storage_path, @mime_type, @file_size,
            @user_description, @extracted_text, @tags, @embedding, @created_at, @updated_at)
  `);
  insert.run(testFile1);

  console.log('✔ Test 1: File successfully stored with isolated filename and multi-sentence description');
  const stored = db.prepare('SELECT * FROM files WHERE id = ?').get(testFile1.id);
  assert.strictEqual(stored.original_filename, 'IMG_2026_11_29.jpg', 'Original filename must remain unchanged');
  assert.strictEqual(stored.user_description, testFile1.user_description, 'Description stored separately');

  // 2. Test semantic search queries from user requirement:
  // - "Where are my 3NF notes?"
  // - "Find my DBMS normalization material."
  // - "Show the notes I saved about database design."
  const q1 = "Where are my 3NF notes?";
  const res1 = await searchFiles(userId, q1);
  console.log(`\nQuery: "${q1}"`);
  console.log(`Matched: ${res1.length} results. Top: ${res1[0]?.original_filename} (score: ${res1[0]?.score.toFixed(2)}, sources: ${res1[0]?.matchSources.join(', ')})`);
  assert(res1.length > 0 && res1[0].id === testFile1.id, 'Query 1 must find the normalization file');

  const q2 = "Find my DBMS normalization material.";
  const res2 = await searchFiles(userId, q2);
  console.log(`\nQuery: "${q2}"`);
  console.log(`Matched: ${res2.length} results. Top: ${res2[0]?.original_filename} (score: ${res2[0]?.score.toFixed(2)}, sources: ${res2[0]?.matchSources.join(', ')})`);
  assert(res2.length > 0 && res2[0].id === testFile1.id, 'Query 2 must find the normalization file');

  const q3 = "Show the notes I saved about database design.";
  const res3 = await searchFiles(userId, q3);
  console.log(`\nQuery: "${q3}"`);
  console.log(`Matched: ${res3.length} results. Top: ${res3[0]?.original_filename} (score: ${res3[0]?.score.toFixed(2)}, sources: ${res3[0]?.matchSources.join(', ')})`);
  assert(res3.length > 0 && res3[0].id === testFile1.id, 'Query 3 (semantic concept) must find the normalization file');

  // 3. Test Privacy & Account Isolation:
  const bobResults = await searchFiles(otherUserId, q1);
  console.log(`\nAccount Isolation Test (Bob searching for Alice's files): ${bobResults.length} results returned`);
  assert.strictEqual(bobResults.length, 0, 'User Bob must NOT see files belonging to Alice');

  // 4. Test Uninvented Content:
  // "If a file has no description or extracted text, do not invent its contents."
  const emptyFile = {
    id: 'f2-empty-screenshot',
    user_id: userId,
    original_filename: 'Screenshot_unknown.png',
    storage_path: 'C:\\Users\\Dell\\OneDrive\\Documents\\MY_PROJECTS\\Tracker\\uploads\\screenshot.png',
    mime_type: 'image/png',
    file_size: 20480,
    user_description: '',
    extracted_text: '',
    tags: '[]',
    embedding: '[]',
    created_at: '2026-11-29T10:05:00.000Z',
    updated_at: '2026-11-29T10:05:00.000Z'
  };
  insert.run(emptyFile);

  const resEmptySearch = await searchFiles(userId, "database design");
  const containsEmpty = resEmptySearch.some(r => r.id === emptyFile.id);
  assert(!containsEmpty, 'Empty file without description or extracted text must not match unrelated queries');
  console.log('✔ Test 4: Files without description or extracted content do not invent contents');

  // 5. Test Description Edit & Dynamic Vector Re-indexing
  console.log('\nTesting post-upload description editing and vector update...');
  const updatedDesc = 'Updated DBMS notes specifically covering Boyce-Codd normal form (BCNF) proofs.';
  const newVec = generateEmbedding(updatedDesc);
  db.prepare(`
    UPDATE files SET user_description = ?, embedding = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(updatedDesc, JSON.stringify(newVec), new Date().toISOString(), testFile1.id, userId);

  const resAfterEdit = await searchFiles(userId, 'Boyce-Codd proofs');
  assert(resAfterEdit.length > 0 && resAfterEdit[0].id === testFile1.id, 'Updated description must be searchable immediately');
  console.log(`✔ Test 5: Description edited and successfully re-indexed into search.`);

  console.log('\n--- ALL FEATURE 18 TESTS PASSED SUCCESSFULLY! ---');
}

runTests().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
