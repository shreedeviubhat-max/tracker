// Comprehensive Email OTP Auth & LifeTrace Integration Tests
const assert = require('assert');
const request = require('supertest');
const app = require('./backend/server');
const db = require('./backend/database');

async function runAuthTests() {
  console.log('--- LifeTrace Email OTP Authentication Test Suite ---');

  // Test 1: Email Validation
  console.log('\nTest 1: Email validation on OTP request');
  const invalidEmailRes = await request(app)
    .post('/api/auth/send-otp')
    .send({ email: 'not-an-email' });
  
  assert.strictEqual(invalidEmailRes.status, 400);
  assert(invalidEmailRes.body.error.includes('valid email address'));
  console.log('✔ Correctly rejected malformed email address');

  // Test 2: OTP Format Validation
  console.log('\nTest 2: Reject non-6-digit OTP');
  const shortOtpRes = await request(app)
    .post('/api/auth/verify-otp')
    .send({ email: 'student@example.com', token: '123' });
  
  assert.strictEqual(shortOtpRes.status, 400);
  assert(shortOtpRes.body.error.includes('6-digit OTP'));
  console.log('✔ Correctly rejected OTP with incorrect length');

  // Test 3: Public config exposure safety
  console.log('\nTest 3: Verify client config does NOT leak service role keys');
  const configRes = await request(app).get('/api/auth/config');
  assert.strictEqual(configRes.status, 200);
  assert(!configRes.body.SUPABASE_SERVICE_ROLE_KEY, 'Service role key must NEVER be exposed publicly');
  console.log('✔ Public config is sanitized and safe');

  // Test 4: Rate Limiting Enforcement
  console.log('\nTest 4: Rate limit OTP requests within 60s window');
  // Trigger first request
  await request(app)
    .post('/api/auth/send-otp')
    .send({ email: 'ratelimit@example.com' });
  
  // Trigger second immediate request
  const rateLimitRes = await request(app)
    .post('/api/auth/send-otp')
    .send({ email: 'ratelimit@example.com' });
  
  assert.strictEqual(rateLimitRes.status, 429, 'Excessive OTP requests must trigger HTTP 429');
  assert(rateLimitRes.body.error.includes('Please wait'));
  console.log('✔ Rate limiting prevents spamming OTP requests (HTTP 429 returned)');

  // Test 5: File Isolation across authenticated accounts
  console.log('\nTest 5: Cloud data isolation between multi-device accounts');
  const user1Id = 'user-device-laptop-111';
  const user2Id = 'user-device-phone-222';

  // Seed record for user 1
  db.prepare(`
    INSERT OR REPLACE INTO files (id, user_id, original_filename, storage_path, mime_type, file_size, user_description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('test-cloud-file-1', user1Id, 'Cloud_Doc_Alice.pdf', 'dummy/path', 'application/pdf', 1024, 'Alice secret notes', new Date().toISOString(), new Date().toISOString());

  // Alice queries her files
  const aliceRes = await request(app)
    .get('/api/search')
    .set('x-user-id', user1Id);
  assert(aliceRes.body.results.some(f => f.id === 'test-cloud-file-1'));

  // Bob queries files
  const bobRes = await request(app)
    .get('/api/search')
    .set('x-user-id', user2Id);
  assert(!bobRes.body.results.some(f => f.id === 'test-cloud-file-1'), 'Bob must NOT access Alice cloud files');
  console.log('✔ Account isolation verified: User data is strictly isolated across devices');

  console.log('\n--- ALL AUTHENTICATION TESTS PASSED SUCCESSFULLY! ---');
}

runAuthTests().then(() => {
  process.exit(0);
}).catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
