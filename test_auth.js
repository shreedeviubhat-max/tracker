// Direct Auth Verification Tests (No OTP Required)
const assert = require('assert');
const request = require('supertest');
const app = require('./backend/server');
const db = require('./backend/database');

async function runTests() {
  console.log('--- Testing Direct Registration & Login Flow (No OTP) ---');

  // Clear previous test users
  db.prepare("DELETE FROM users WHERE email LIKE 'direct_%@example.com'").run();

  // Test 1: Missing Fields Validation
  console.log('\nTest 1: Validation on missing fields');
  const resEmpty = await request(app)
    .post('/api/auth/register')
    .send({ name: '', email: 'direct_user@example.com', phone: '', password: '123' });
  assert.strictEqual(resEmpty.status, 400);
  console.log('✔ Correctly validates name, phone, email, and password');

  // Test 2: Direct Registration Success
  console.log('\nTest 2: Direct registration without OTP');
  const testEmail = 'direct_user@example.com';
  const regRes = await request(app)
    .post('/api/auth/register')
    .send({
      name: 'Shreedevi Bhat',
      email: testEmail,
      phone: '9876543210',
      password: 'mypassword123'
    });
  assert.strictEqual(regRes.status, 201);
  assert(regRes.body.user && regRes.body.user.email === testEmail);
  assert(regRes.body.session && regRes.body.session.access_token);
  console.log(`✔ User registered directly and session returned: ${regRes.body.user.name} (${regRes.body.user.email})`);

  // Test 3: Direct Login Success
  console.log('\nTest 3: Direct login with valid credentials');
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({
      name: 'Shreedevi Bhat',
      email: testEmail,
      phone: '9876543210',
      password: 'mypassword123'
    });
  assert.strictEqual(loginRes.status, 200);
  assert(loginRes.body.user && loginRes.body.user.email === testEmail);
  console.log('✔ User logged in directly with password verification');

  // Test 4: Reject Wrong Password
  console.log('\nTest 4: Reject login with wrong password');
  const wrongPassRes = await request(app)
    .post('/api/auth/login')
    .send({
      name: 'Shreedevi Bhat',
      email: testEmail,
      phone: '9876543210',
      password: 'wrongpassword'
    });
  assert.strictEqual(wrongPassRes.status, 401);
  console.log('✔ Correctly rejects incorrect passwords');

  console.log('\n--- ALL DIRECT AUTH TESTS PASSED! ---');
}

runTests().then(() => {
  process.exit(0);
}).catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
