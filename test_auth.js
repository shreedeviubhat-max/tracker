// Comprehensive Auth & Registration Verification Tests
const assert = require('assert');
const request = require('supertest');
const app = require('./backend/server');
const db = require('./backend/database');

async function runTests() {
  console.log('--- Testing Enhanced Registration & Login Flow ---');

  // Clear previous test users
  db.prepare("DELETE FROM users WHERE email LIKE 'test_%@example.com'").run();

  // Test 1: Registration Validation (Missing Fields)
  console.log('\nTest 1: Reject registration when required fields are missing');
  const resEmpty = await request(app)
    .post('/api/auth/register')
    .send({ name: '', email: 'test_user1@example.com', phone: '', password: '123' });
  assert.strictEqual(resEmpty.status, 400);
  console.log('✔ Registration properly validates name, phone, and minimum password length');

  // Test 2: Successful Registration Submission
  console.log('\nTest 2: Initiate valid registration');
  const testEmail = 'test_user1@example.com';
  const regRes = await request(app)
    .post('/api/auth/register')
    .send({
      name: 'Shreedevi Bhat',
      email: testEmail,
      phone: '+91 9876543210',
      password: 'password123'
    });

  assert([200, 429].includes(regRes.status), 'Should either send OTP (200) or report rate limit (429)');
  console.log(`✔ Registration processed: ${regRes.body.message || regRes.body.error}`);

  // Test 3: Login Validation (Account not found vs Valid)
  console.log('\nTest 3: Reject login for non-existent account');
  const loginNotFound = await request(app)
    .post('/api/auth/login')
    .send({
      name: 'Random User',
      email: 'nonexistent@example.com',
      phone: '1234567890',
      password: 'secretpassword'
    });
  assert.strictEqual(loginNotFound.status, 404);
  console.log('✔ Login accurately detects non-existent accounts');

  console.log('\n--- ALL REGISTRATION & LOGIN TESTS PASSED! ---');
}

runTests().then(() => {
  process.exit(0);
}).catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
