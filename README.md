# 🌐 LifeTrace - Context-Based Memory & Semantic Document Archive

> An intelligent, disciplined memory archive that searches across natural language descriptions, extracted document contents, tags, and AI semantic vector embeddings.

[![Live Demo](https://img.shields.io/badge/Hosted_on-Render-46E3B7?style=for-the-badge&logo=render&logoColor=white)](https://dashboard.render.com)
[![Database](https://img.shields.io/badge/Database-MongoDB_Atlas-4EA94B?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![UI Style](https://img.shields.io/badge/Design-Glassmorphism-2563EB?style=for-the-badge)](https://github.com/shreedeviubhat-max/tracker)

---

## 🚀 Live Public Deployment (Render)

This project is built to deploy on **Render** as a full-stack Web Service:
- **Frontend & Backend**: Unified Express engine serving the frosted glass UI and REST APIs.
- **Permanent Cloud Database**: Connected to MongoDB Atlas.

### How to Host on Render in 2 Steps:
1. Go to **[dashboard.render.com](https://dashboard.render.com)** $\rightarrow$ **New Web Service**.
2. Select repository: `shreedeviubhat-max/tracker`.
3. Add Environment Variable:
   - `MONGODB_URI`: `mongodb+srv://tracker_data:Shree2007@devi.wrh7k3h.mongodb.net/lifetrace?retryWrites=true&w=majority`
4. Click **Deploy Web Service**.

---

## 🌟 Key Features

### 1. Feature 18: User-Written Descriptions & Context Memory
- **Original Filename Preserved**: Automatically detected and never overwritten.
- **Custom Multi-Sentence Description**: Allows users to explain file contents in natural language (e.g. *"These are my DBMS notes about normalization, including 1NF, 2NF, 3NF and BCNF. I saved them for studying."*).
- **Extracted Document Content**: Automatically extracts text from PDFs and text documents.
- **Intelligent Semantic Search**: Fuses filename matching, description keywords, extracted text, and AI cosine embeddings. Finds files even when queries use different wording (e.g. *"Where are my 3NF notes?"*, *"Find my DBMS normalization material"*, *"Show notes about database design"*).

### 2. Direct Account Access (No OTP Hassles)
- **Fast Registration**: Name, Email, Phone, Password, and optional Profile Avatar.
- **Instant Login**: Encrypted credential authentication with `bcrypt`.
- **Account Isolation**: Privacy-preserving memory searches isolated per user.

### 3. Disciplined Glassmorphism UI
- Crafted with slate gray (`#0b0f19`), frosted glass backdrops (`backdrop-filter: blur(16px)`), and steel blue accents.

---

## 🛠️ Local Setup

```bash
# 1. Install dependencies
npm install

# 2. Run automated verification tests
node test_auth.js
npm test

# 3. Start the application
npm start
```
Visit: **[http://localhost:3000](storedzfiletracker.onrender.com)**
