// LifeTrace Authentication & Contextual Memory Controller
// Supports explicit Register vs Login modes, 6-digit OTP jump/paste, countdown resend,
// and session persistence across multiple devices.

document.addEventListener('DOMContentLoaded', () => {
  const SESSION_STORAGE_KEY = 'lifetrace_session';
  let currentSession = null;
  let authMode = 'register'; // 'register' or 'login'

  // DOM Elements - Auth Mode & Screen
  const authScreen = document.getElementById('authScreen');
  const mainAppScreen = document.getElementById('mainAppScreen');
  const authHeading = document.getElementById('authHeading');
  const authSubheading = document.getElementById('authSubheading');
  const tabRegister = document.getElementById('tabRegister');
  const tabLogin = document.getElementById('tabLogin');
  const emailStep = document.getElementById('emailStep');
  const otpStep = document.getElementById('otpStep');
  const emailForm = document.getElementById('emailForm');
  const authEmailInput = document.getElementById('authEmailInput');
  const sendOtpBtn = document.getElementById('sendOtpBtn');
  const sendOtpBtnText = document.getElementById('sendOtpBtnText');
  const emailHelperText = document.getElementById('emailHelperText');
  const authAlert = document.getElementById('authAlert');
  const togglePromptText = document.getElementById('togglePromptText');
  const toggleAuthModeBtn = document.getElementById('toggleAuthModeBtn');

  // DOM Elements - OTP Screen
  const otpFlowTitle = document.getElementById('otpFlowTitle');
  const otpForm = document.getElementById('otpForm');
  const displayTargetEmail = document.getElementById('displayTargetEmail');
  const changeEmailBtn = document.getElementById('changeEmailBtn');
  const otpDigits = document.querySelectorAll('.otp-digit');
  const verifyOtpBtn = document.getElementById('verifyOtpBtn');
  const verifyOtpBtnText = document.getElementById('verifyOtpBtnText');
  const otpAlert = document.getElementById('otpAlert');
  const resendOtpBtn = document.getElementById('resendOtpBtn');
  const timerText = document.getElementById('timerText');
  const countdownNumber = document.getElementById('countdownNumber');

  // DOM Elements - Dashboard Header
  const activeUserEmail = document.getElementById('activeUserEmail');
  const logoutBtn = document.getElementById('logoutBtn');

  // DOM Elements - Files & Search
  const fileInput = document.getElementById('fileInput');
  const detectedFilename = document.getElementById('detectedFilename');
  const userDescription = document.getElementById('userDescription');
  const tagsInput = document.getElementById('tagsInput');
  const dateSavedPreview = document.getElementById('dateSavedPreview');
  const uploadForm = document.getElementById('uploadForm');
  const dropzone = document.getElementById('dropzone');
  const searchInput = document.getElementById('searchInput');
  const searchBtn = document.getElementById('searchBtn');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const resultsContainer = document.getElementById('resultsContainer');
  const resultsHeader = document.getElementById('resultsHeader');
  const resultsCount = document.getElementById('resultsCount');

  // DOM Elements - Edit Modal
  const editModal = document.getElementById('editModal');
  const closeModalBtn = document.getElementById('closeModalBtn');
  const cancelEditBtn = document.getElementById('cancelEditBtn');
  const editForm = document.getElementById('editForm');
  const editFileId = document.getElementById('editFileId');
  const editFilename = document.getElementById('editFilename');
  const editDescription = document.getElementById('editDescription');
  const editTags = document.getElementById('editTags');

  let countdownInterval = null;
  let remainingSeconds = 60;
  let targetEmail = '';

  // Mode Switcher: Register <-> Login
  function setAuthMode(mode) {
    authMode = mode;
    clearAlerts();

    if (authMode === 'register') {
      tabRegister.classList.add('active');
      tabLogin.classList.remove('active');
      authHeading.innerText = 'Create an Account';
      authSubheading.innerText = 'Register for LifeTrace with secure Email OTP';
      sendOtpBtnText.innerText = 'Register with OTP';
      emailHelperText.innerText = "We'll send a 6-digit one-time code to create and verify your account.";
      togglePromptText.innerText = 'Already registered?';
      toggleAuthModeBtn.innerText = 'Log In here';
      verifyOtpBtnText.innerText = 'Verify & Create Account';
    } else {
      tabLogin.classList.add('active');
      tabRegister.classList.remove('active');
      authHeading.innerText = 'Welcome Back';
      authSubheading.innerText = 'Enter your registered email to log in';
      sendOtpBtnText.innerText = 'Log In with OTP';
      emailHelperText.innerText = "We'll send a 6-digit one-time code to authenticate your existing account.";
      togglePromptText.innerText = "Don't have an account yet?";
      toggleAuthModeBtn.innerText = 'Register here';
      verifyOtpBtnText.innerText = 'Verify & Log In';
    }
  }

  tabRegister.addEventListener('click', () => setAuthMode('register'));
  tabLogin.addEventListener('click', () => setAuthMode('login'));
  toggleAuthModeBtn.addEventListener('click', () => {
    setAuthMode(authMode === 'register' ? 'login' : 'register');
  });

  // Check existing session
  function checkExistingSession() {
    try {
      const stored = localStorage.getItem(SESSION_STORAGE_KEY);
      if (stored) {
        currentSession = JSON.parse(stored);
        if (currentSession && currentSession.user && currentSession.user.email) {
          showDashboard(currentSession.user);
          return;
        }
      }
    } catch (e) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
    showAuth();
  }

  function showAuth() {
    authScreen.style.display = 'flex';
    mainAppScreen.style.display = 'none';
    emailStep.style.display = 'block';
    otpStep.style.display = 'none';
    setAuthMode(authMode);
    clearAlerts();
  }

  function showDashboard(user) {
    authScreen.style.display = 'none';
    mainAppScreen.style.display = 'flex';
    activeUserEmail.innerText = user.email || 'user';
    loadFiles();
  }

  function clearAlerts() {
    authAlert.style.display = 'none';
    authAlert.innerText = '';
    otpAlert.style.display = 'none';
    otpAlert.innerText = '';
  }

  function showAlert(element, message, type = 'error') {
    element.className = `auth-alert ${type}`;
    element.innerText = message;
    element.style.display = 'block';
  }

  // Submit Email Form -> Send OTP
  emailForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAlerts();

    const email = authEmailInput.value.trim().toLowerCase();
    if (!email) return;

    sendOtpBtn.disabled = true;
    sendOtpBtn.innerHTML = `<span>Sending 6-digit OTP...</span>`;

    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, mode: authMode })
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to send OTP code.');
      }

      targetEmail = email;
      displayTargetEmail.innerText = email;
      otpFlowTitle.innerText = authMode === 'register'
        ? 'Verifying email for registration:'
        : 'Verifying registered account login:';

      emailStep.style.display = 'none';
      otpStep.style.display = 'block';

      otpDigits.forEach(input => input.value = '');
      otpDigits[0].focus();

      startResendCountdown();
      showAlert(otpAlert, `A 6-digit OTP was sent to ${email} for ${authMode === 'register' ? 'registration' : 'login'}.`, 'success');
    } catch (err) {
      showAlert(authAlert, err.message, 'error');
    } finally {
      sendOtpBtn.disabled = false;
      sendOtpBtn.innerHTML = `
        <span id="sendOtpBtnText">${authMode === 'register' ? 'Register with OTP' : 'Log In with OTP'}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="9 18 15 12 9 6"/>
        </svg>
      `;
    }
  });

  changeEmailBtn.addEventListener('click', () => {
    clearInterval(countdownInterval);
    otpStep.style.display = 'none';
    emailStep.style.display = 'block';
    authEmailInput.focus();
    clearAlerts();
  });

  resendOtpBtn.addEventListener('click', async () => {
    if (!targetEmail) return;
    clearAlerts();
    resendOtpBtn.disabled = true;

    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail, mode: authMode })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      startResendCountdown();
      showAlert(otpAlert, 'A fresh 6-digit OTP has been sent to your email.', 'success');
    } catch (err) {
      showAlert(otpAlert, err.message, 'error');
    } finally {
      resendOtpBtn.disabled = false;
    }
  });

  function startResendCountdown() {
    clearInterval(countdownInterval);
    remainingSeconds = 60;
    countdownNumber.innerText = remainingSeconds;
    timerText.style.display = 'inline';
    resendOtpBtn.style.display = 'none';

    countdownInterval = setInterval(() => {
      remainingSeconds--;
      if (remainingSeconds <= 0) {
        clearInterval(countdownInterval);
        timerText.style.display = 'none';
        resendOtpBtn.style.display = 'inline';
      } else {
        countdownNumber.innerText = remainingSeconds;
      }
    }, 1000);
  }

  // 6-digit inputs auto-jump & paste
  otpDigits.forEach((input, idx) => {
    input.addEventListener('input', (e) => {
      const val = e.target.value.replace(/[^0-9]/g, '');
      input.value = val.slice(0, 1);
      if (input.value && idx < otpDigits.length - 1) {
        otpDigits[idx + 1].focus();
      }
      checkAndAutoSubmitOtp();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !input.value && idx > 0) {
        otpDigits[idx - 1].focus();
      }
    });

    input.addEventListener('paste', (e) => {
      e.preventDefault();
      const pastedData = (e.clipboardData || window.clipboardData).getData('text');
      const digits = pastedData.replace(/[^0-9]/g, '').slice(0, 6);
      if (digits.length > 0) {
        digits.split('').forEach((char, i) => {
          if (otpDigits[i]) otpDigits[i].value = char;
        });
        const nextIndex = Math.min(digits.length, otpDigits.length - 1);
        otpDigits[nextIndex].focus();
        checkAndAutoSubmitOtp();
      }
    });
  });

  function getEnteredOtp() {
    return Array.from(otpDigits).map(input => input.value).join('');
  }

  function checkAndAutoSubmitOtp() {
    const code = getEnteredOtp();
    if (code.length === 6) {
      verifyOtpBtn.click();
    }
  }

  // Verify OTP Code
  otpForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAlerts();

    const token = getEnteredOtp();
    if (token.length !== 6) {
      showAlert(otpAlert, 'Please enter all 6 digits of the OTP code.');
      return;
    }

    verifyOtpBtn.disabled = true;
    verifyOtpBtn.innerHTML = `<span>Verifying OTP code...</span>`;

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail, token })
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Verification failed. Incorrect or expired OTP code.');
      }

      currentSession = {
        session: data.session,
        user: data.user
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(currentSession));

      clearInterval(countdownInterval);
      showDashboard(data.user);
    } catch (err) {
      showAlert(otpAlert, err.message, 'error');
    } finally {
      verifyOtpBtn.disabled = false;
      verifyOtpBtn.innerHTML = `<span>${authMode === 'register' ? 'Verify & Create Account' : 'Verify & Log In'}</span>`;
    }
  });

  // Logout
  logoutBtn.addEventListener('click', async () => {
    if (!confirm('Are you sure you want to log out of this device?')) return;
    try {
      const token = currentSession?.session?.access_token;
      if (token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        });
      }
    } catch (e) {
      console.warn('Logout notification error:', e);
    }
    localStorage.removeItem(SESSION_STORAGE_KEY);
    currentSession = null;
    showAuth();
  });

  function getAuthHeaders() {
    const headers = {};
    if (currentSession?.session?.access_token) {
      headers['Authorization'] = `Bearer ${currentSession.session.access_token}`;
    }
    if (currentSession?.user?.id) {
      headers['x-user-id'] = currentSession.user.id;
      headers['x-user-email'] = currentSession.user.email;
    }
    return headers;
  }

  // ==========================================
  // DASHBOARD & SEARCH OPERATIONS
  // ==========================================

  function updateDatePreview() {
    const now = new Date();
    dateSavedPreview.value = now.toLocaleString();
  }
  updateDatePreview();
  setInterval(updateDatePreview, 30000);

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) {
      detectedFilename.value = fileInput.files[0].name;
    } else {
      detectedFilename.value = '';
    }
  });

  ['dragenter', 'dragover'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    }, false);
  });

  dropzone.addEventListener('drop', (e) => {
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      fileInput.files = files;
      detectedFilename.value = files[0].name;
    }
  });

  uploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!fileInput.files || fileInput.files.length === 0) {
      alert('Please select a file to upload.');
      return;
    }

    const formData = new FormData();
    formData.append('file', fileInput.files[0]);
    formData.append('user_description', userDescription.value);
    formData.append('tags', tagsInput.value);

    const submitBtn = document.getElementById('uploadSubmitBtn');
    submitBtn.disabled = true;
    submitBtn.innerText = 'Saving Memory & Indexing...';

    try {
      const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to upload');

      uploadForm.reset();
      detectedFilename.value = '';
      updateDatePreview();
      loadFiles();
      alert('File saved to your LifeTrace memory!');
    } catch (err) {
      alert('Upload error: ' + err.message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
          <polyline points="17 21 17 13 7 13 7 21"/>
          <polyline points="7 3 7 8 15 8"/>
        </svg>
        Save to LifeTrace Memory
      `;
    }
  });

  async function loadFiles(query = '') {
    const url = query ? `/api/search?q=${encodeURIComponent(query)}` : `/api/search`;
    try {
      const res = await fetch(url, {
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      renderResults(data.results, query);
    } catch (err) {
      resultsContainer.innerHTML = `<div class="empty-state">Error loading files: ${err.message}</div>`;
    }
  }

  function renderResults(files, query) {
    resultsCount.innerText = `${files.length} items`;
    if (query) {
      resultsHeader.innerText = `Search Results for "${query}"`;
      clearSearchBtn.style.display = 'block';
    } else {
      resultsHeader.innerText = 'All Saved Files';
      clearSearchBtn.style.display = 'none';
    }

    if (!files || files.length === 0) {
      resultsContainer.innerHTML = `
        <div class="empty-state">
          <p>No files found in your cloud memory.</p>
          <small>Upload files with custom descriptions to build your searchable knowledge base.</small>
        </div>
      `;
      return;
    }

    resultsContainer.innerHTML = files.map(file => {
      const isImg = (file.mime_type || '').startsWith('image/');
      const previewHtml = isImg
        ? `<img src="/uploads/${file.storage_path.split(/[\\/]/).pop()}" alt="${escapeHtml(file.original_filename)}" onerror="this.onerror=null;this.src='';this.parentElement.innerHTML='<div class=\\'doc-icon-preview\\'>IMG</div>'"/>`
        : `<div class="doc-icon-preview">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
            </svg>
            <span>${(file.mime_type || 'DOC').split('/').pop().toUpperCase()}</span>
           </div>`;

      const matchBadges = (file.matchSources || []).map(src => `<span class="match-badge">${src}</span>`).join(' ');

      const descHtml = file.user_description
        ? `<div class="user-description-block">
             <span class="label">User Description</span>
             ${escapeHtml(file.user_description)}
           </div>`
        : `<div class="user-description-block" style="border-left-color: #cbd5e1; font-style: italic; color: #94a3b8;">
             No user description provided
           </div>`;

      const snippetHtml = file.snippet && file.snippet !== file.user_description
        ? `<div class="snippet-match-block">
             <strong>Matching Context:</strong> ${escapeHtml(file.snippet)}
           </div>`
        : '';

      const tagsHtml = (file.tags || []).length > 0
        ? file.tags.map(t => `<span class="chip-query" style="font-size:0.7rem; padding: 2px 6px;">#${escapeHtml(t)}</span>`).join(' ')
        : '';

      const formattedDate = new Date(file.created_at).toLocaleString();

      return `
        <div class="file-item-card" data-id="${file.id}">
          <div class="file-preview-box">
            ${previewHtml}
          </div>
          <div class="file-info">
            <div>
              <div class="file-meta-header">
                <h4 class="filename-title">${escapeHtml(file.original_filename)}</h4>
                <div class="match-tags-row">${matchBadges}</div>
              </div>
              ${descHtml}
              ${snippetHtml}
              ${tagsHtml ? `<div style="margin-top: 4px;">${tagsHtml}</div>` : ''}
            </div>
            <div class="file-footer">
              <span>Saved: ${formattedDate}</span>
              <div class="action-links">
                <a href="/api/files/${file.id}/download" target="_blank" download="${escapeHtml(file.original_filename)}">Download</a>
                <button onclick="openEditModal('${file.id}', '${escapeAttr(file.original_filename)}', '${escapeAttr(file.user_description || '')}', '${escapeAttr((file.tags || []).join(', '))}')">Edit Description</button>
                <button onclick="deleteFile('${file.id}')" style="color: #ef4444;">Delete</button>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  document.querySelectorAll('.chip-query').forEach(btn => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-query');
      searchInput.value = q;
      loadFiles(q);
    });
  });

  searchBtn.addEventListener('click', () => loadFiles(searchInput.value.trim()));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadFiles(searchInput.value.trim());
  });
  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    loadFiles('');
  });
  refreshBtn.addEventListener('click', () => loadFiles(searchInput.value.trim()));

  window.openEditModal = (id, filename, desc, tags) => {
    editFileId.value = id;
    editFilename.value = filename;
    editDescription.value = desc;
    editTags.value = tags;
    editModal.style.display = 'flex';
  };

  const closeEdit = () => { editModal.style.display = 'none'; };
  closeModalBtn.addEventListener('click', closeEdit);
  cancelEditBtn.addEventListener('click', closeEdit);

  editForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = editFileId.value;
    try {
      const res = await fetch(`/api/files/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          user_description: editDescription.value,
          tags: editTags.value
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      closeEdit();
      loadFiles(searchInput.value.trim());
      alert('Description and embeddings updated successfully!');
    } catch (err) {
      alert('Failed to update: ' + err.message);
    }
  });

  window.deleteFile = async (id) => {
    if (!confirm('Are you sure you want to delete this file?')) return;
    try {
      const res = await fetch(`/api/files/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      loadFiles(searchInput.value.trim());
    } catch (err) {
      alert('Delete failed: ' + err.message);
    }
  };

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>'"]/g, tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag));
  }

  function escapeAttr(str) {
    if (!str) return '';
    return str.replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\n/g, ' ');
  }

  checkExistingSession();
});
