// LifeTrace Direct Authentication & Contextual Memory Controller
// Preserves all existing endpoints, session handling, and Feature 18 search behavior
// while providing accessible dialogs, toast feedback, theme support, and clean validation.

document.addEventListener('DOMContentLoaded', () => {
  const SESSION_STORAGE_KEY = 'lifetrace_session';
  const THEME_STORAGE_KEY = 'lifetrace_theme';
  let currentSession = null;
  let authMode = 'register';
  const renderedFilesById = new Map();

  // ==========================================
  // THEME MANAGEMENT
  // ==========================================
  const themeToggleBtn = document.getElementById('themeToggleBtn');
  const authThemeToggle = document.getElementById('authThemeToggle');

  function getResolvedTheme() {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const isDark = theme === 'dark';
    const sunIcon = themeToggleBtn?.querySelector('.icon-sun');
    const moonIcon = themeToggleBtn?.querySelector('.icon-moon');
    if (sunIcon && moonIcon) {
      sunIcon.hidden = isDark;
      moonIcon.hidden = !isDark;
    }
    const authLabel = authThemeToggle?.querySelector('.theme-label');
    if (authLabel) {
      authLabel.textContent = isDark ? 'Light mode' : 'Dark mode';
    }
  }

  function toggleTheme() {
    const next = getResolvedTheme() === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_STORAGE_KEY, next);
    applyTheme(next);
  }

  applyTheme(getResolvedTheme());
  themeToggleBtn?.addEventListener('click', toggleTheme);
  authThemeToggle?.addEventListener('click', toggleTheme);

  // ==========================================
  // TOAST NOTIFICATIONS (Replaces alert())
  // ==========================================
  const toastContainer = document.getElementById('toastContainer');

  function showToast(message, type = 'success', durationMs = 4000) {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', 'status');

    const iconSvg = type === 'success'
      ? `<svg class="toast-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`
      : `<svg class="toast-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;

    toast.innerHTML = `
      ${iconSvg}
      <div class="toast-body">${escapeHtml(message)}</div>
      <button type="button" class="toast-close" aria-label="Dismiss notification">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
        </svg>
      </button>
    `;

    const dismiss = () => {
      toast.remove();
    };

    toast.querySelector('.toast-close').addEventListener('click', dismiss);
    toastContainer.appendChild(toast);

    if (durationMs > 0) {
      setTimeout(dismiss, durationMs);
    }
  }

  // ==========================================
  // NATIVE DIALOGS & SAFARI CLOSEDBY FALLBACK
  // ==========================================
  const editModal = document.getElementById('editModal');
  const confirmDialog = document.getElementById('confirmDialog');
  const confirmDialogTitle = document.getElementById('confirmDialogTitle');
  const confirmDialogMessage = document.getElementById('confirmDialogMessage');
  const confirmDialogActionBtn = document.getElementById('confirmDialogActionBtn');
  const previewDialog = document.getElementById('previewDialog');
  const previewDialogTitle = document.getElementById('previewDialogTitle');
  const previewDialogImg = document.getElementById('previewDialogImg');
  const closePreviewBtn = document.getElementById('closePreviewBtn');

  // Progressive enhancement fallback for browsers without native dialog closedby="any"
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) {
          dialog.close('');
        }
      });
    }
  }

  function showConfirmDialog({ title, message, confirmText = 'Confirm', confirmVariant = 'btn-danger' }) {
    return new Promise((resolve) => {
      confirmDialogTitle.textContent = title;
      confirmDialogMessage.textContent = message;
      confirmDialogActionBtn.textContent = confirmText;
      confirmDialogActionBtn.className = `btn ${confirmVariant}`;

      const handleClose = () => {
        const confirmed = confirmDialog.returnValue === 'confirm';
        confirmDialog.returnValue = '';
        confirmDialog.removeEventListener('close', handleClose);
        resolve(confirmed);
      };

      confirmDialog.addEventListener('close', handleClose);
      confirmDialog.showModal();
    });
  }

  closePreviewBtn?.addEventListener('click', () => previewDialog.close(''));
  previewDialog?.addEventListener('close', () => {
    previewDialog.returnValue = '';
    previewDialogImg.src = '';
  });

  // ==========================================
  // CONSISTENT ARIA & POST-INTERACTION VALIDATION
  // ==========================================
  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const dirtyMap = new WeakMap();
  const flaggedFields = new WeakSet();

  function syncFieldAria(el) {
    if (!el || !el.matches?.('input, select, textarea')) return;
    const invalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : el.classList.contains('user-invalid-fallback');

    if (invalid) {
      el.setAttribute('aria-invalid', 'true');
      linkError(el, true);
      flaggedFields.add(el);
    } else if (flaggedFields.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      linkError(el, false);
      flaggedFields.delete(el);
    }
  }

  function resetFormValidation(formEl) {
    if (!formEl) return;
    for (const control of formEl.elements) {
      dirtyMap.delete(control);
      control.classList?.remove('user-invalid-fallback');
      if (control.matches?.('input, select, textarea')) {
        control.setAttribute('aria-invalid', 'false');
        linkError(control, false);
        flaggedFields.delete(control);
      }
    }
  }

  document.querySelectorAll('input, select, textarea').forEach((el) => {
    if (!el.hasAttribute('aria-invalid')) el.setAttribute('aria-invalid', 'false');
  });

  document.addEventListener('blur', (e) => {
    const el = e.target;
    if (!el.matches?.('input, select, textarea')) return;
    if (!supportsUserInvalid && el.checkValidity) {
      const state = dirtyMap.get(el) || { interacted: false, blurred: false };
      state.blurred = true;
      dirtyMap.set(el, state);
      if (state.interacted) {
        el.classList.toggle('user-invalid-fallback', !el.validity.valid);
      }
    }
    syncFieldAria(el);
  }, true);

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.matches?.('input, select, textarea')) return;
    if (!supportsUserInvalid && el.checkValidity) {
      const state = dirtyMap.get(el) || { interacted: false, blurred: false };
      state.interacted = true;
      dirtyMap.set(el, state);
      if (state.blurred) {
        el.classList.toggle('user-invalid-fallback', !el.validity.valid);
      }
    }
    if (el.hasAttribute('aria-invalid')) syncFieldAria(el);
  });

  document.addEventListener('invalid', (e) => {
    const el = e.target;
    if (!supportsUserInvalid) {
      dirtyMap.set(el, { interacted: true, blurred: true });
      el.classList?.add('user-invalid-fallback');
    }
    syncFieldAria(el);
  }, true);

  // Password visibility toggles
  document.querySelectorAll('.toggle-password-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetInput = document.getElementById(btn.dataset.target);
      if (!targetInput) return;
      const isRevealed = targetInput.type === 'text';
      targetInput.type = isRevealed ? 'password' : 'text';
      btn.setAttribute('aria-pressed', String(!isRevealed));
      btn.setAttribute('aria-label', isRevealed ? 'Show password' : 'Hide password');
      const eyeOpen = btn.querySelector('.eye-open');
      const eyeClosed = btn.querySelector('.eye-closed');
      if (eyeOpen && eyeClosed) {
        eyeOpen.hidden = !isRevealed;
        eyeClosed.hidden = isRevealed;
      }
    });
  });

  // ==========================================
  // PAGE 1 -> PAGE 2 (2s ORBIT) -> PAGE 3 (AUTH/APP)
  // ==========================================
  const homeScreen = document.getElementById('homeScreen');
  const orbitScreen = document.getElementById('orbitScreen');
  const enterAppBtn = document.getElementById('enterAppBtn');

  homeScreen?.addEventListener('pointermove', (e) => {
    const rect = homeScreen.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    homeScreen.style.setProperty('--cursor-x', `${x.toFixed(2)}%`);
    homeScreen.style.setProperty('--cursor-y', `${y.toFixed(2)}%`);
  });

  enterAppBtn?.addEventListener('click', () => {
    enterAppBtn.disabled = true;
    homeScreen.style.display = 'none';
    if (orbitScreen) {
      orbitScreen.style.display = 'flex';
    }
    setTimeout(() => {
      if (orbitScreen) {
        orbitScreen.style.display = 'none';
      }
      enterAppBtn.disabled = false;
      checkExistingSession();
    }, 2000);
  });

  // ==========================================
  // AUTHENTICATION ELEMENTS & LOGIC
  // ==========================================
  const authScreen = document.getElementById('authScreen');
  const mainAppScreen = document.getElementById('mainAppScreen');
  const authHeading = document.getElementById('authHeading');
  const authSubheading = document.getElementById('authSubheading');
  const tabRegister = document.getElementById('tabRegister');
  const tabLogin = document.getElementById('tabLogin');

  // Registration Elements
  const registerStep = document.getElementById('registerStep');
  const registerForm = document.getElementById('registerForm');
  const regName = document.getElementById('regName');
  const regEmail = document.getElementById('regEmail');
  const regPhone = document.getElementById('regPhone');
  const regPassword = document.getElementById('regPassword');
  const regPhoto = document.getElementById('regPhoto');
  const regPhotoPreview = document.getElementById('regPhotoPreview');
  const regPhotoLabel = document.getElementById('regPhotoLabel');
  const clearRegPhotoBtn = document.getElementById('clearRegPhotoBtn');
  const regSubmitBtn = document.getElementById('regSubmitBtn');
  const registerAlert = document.getElementById('registerAlert');
  const toLoginBtn = document.getElementById('toLoginBtn');

  // Login Elements
  const loginStep = document.getElementById('loginStep');
  const loginForm = document.getElementById('loginForm');
  const loginName = document.getElementById('loginName');
  const loginEmail = document.getElementById('loginEmail');
  const loginPhone = document.getElementById('loginPhone');
  const loginPassword = document.getElementById('loginPassword');
  const loginSubmitBtn = document.getElementById('loginSubmitBtn');
  const loginAlert = document.getElementById('loginAlert');
  const toRegisterBtn = document.getElementById('toRegisterBtn');

  // Dashboard Header Elements
  const activeUserName = document.getElementById('activeUserName');
  const activeUserEmail = document.getElementById('activeUserEmail');
  const userAvatarContainer = document.getElementById('userAvatarContainer');
  const logoutBtn = document.getElementById('logoutBtn');

  // Dashboard File & Search Elements
  const fileInput = document.getElementById('fileInput');
  const detectedFilename = document.getElementById('detectedFilename');
  const userDescription = document.getElementById('userDescription');
  const tagsInput = document.getElementById('tagsInput');
  const dateSavedPreview = document.getElementById('dateSavedPreview');
  const uploadForm = document.getElementById('uploadForm');
  const dropzone = document.getElementById('dropzone');
  const dropzonePrompt = document.getElementById('dropzonePrompt');
  const dropzoneSelected = document.getElementById('dropzoneSelected');
  const dropzoneThumb = document.getElementById('dropzoneThumb');
  const dropzoneFileName = document.getElementById('dropzoneFileName');
  const dropzoneFileSize = document.getElementById('dropzoneFileSize');
  const clearSelectedFileBtn = document.getElementById('clearSelectedFileBtn');

  const searchForm = document.getElementById('searchForm');
  const searchInput = document.getElementById('searchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const resultsContainer = document.getElementById('resultsContainer');
  const resultsHeader = document.getElementById('resultsHeader');
  const resultsCount = document.getElementById('resultsCount');

  // Edit Modal Elements
  const closeModalBtn = document.getElementById('closeModalBtn');
  const cancelEditBtn = document.getElementById('cancelEditBtn');
  const editForm = document.getElementById('editForm');
  const editFileId = document.getElementById('editFileId');
  const editFilename = document.getElementById('editFilename');
  const editDescription = document.getElementById('editDescription');
  const editTags = document.getElementById('editTags');
  const saveEditBtn = document.getElementById('saveEditBtn');

  async function safeParseJson(res) {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      if (!res.ok) {
        throw new Error(`Server returned error (${res.status}): ${res.statusText || 'Error processing request'}`);
      }
      throw new Error('Invalid response received from server.');
    }
  }

  function setAuthMode(mode) {
    authMode = mode;
    clearAlerts();

    if (authMode === 'register') {
      tabRegister.classList.add('active');
      tabRegister.setAttribute('aria-selected', 'true');
      tabLogin.classList.remove('active');
      tabLogin.setAttribute('aria-selected', 'false');
      authHeading.textContent = 'Create your LifeTrace account';
      authSubheading.textContent = 'Personal context-indexed document and memory archive';
      registerStep.style.display = 'block';
      loginStep.style.display = 'none';
    } else {
      tabLogin.classList.add('active');
      tabLogin.setAttribute('aria-selected', 'true');
      tabRegister.classList.remove('active');
      tabRegister.setAttribute('aria-selected', 'false');
      authHeading.textContent = 'Sign in to LifeTrace';
      authSubheading.textContent = 'Enter your credentials to open your memory archive';
      registerStep.style.display = 'none';
      loginStep.style.display = 'block';
    }
  }

  tabRegister.addEventListener('click', () => setAuthMode('register'));
  tabLogin.addEventListener('click', () => setAuthMode('login'));
  toLoginBtn.addEventListener('click', () => setAuthMode('login'));
  toRegisterBtn.addEventListener('click', () => setAuthMode('register'));

  function clearAlerts() {
    registerAlert.style.display = 'none';
    registerAlert.textContent = '';
    loginAlert.style.display = 'none';
    loginAlert.textContent = '';
  }

  function showAlert(element, message, type = 'error') {
    element.className = `auth-alert ${type}`;
    element.textContent = message;
    element.style.display = 'block';
  }

  // Avatar Picker Preview
  const DEFAULT_AVATAR_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;

  function resetRegPhoto() {
    regPhoto.value = '';
    regPhotoPreview.innerHTML = DEFAULT_AVATAR_SVG;
    regPhotoLabel.textContent = 'Choose an image (PNG, JPG)';
    clearRegPhotoBtn.hidden = true;
  }

  regPhoto.addEventListener('change', () => {
    const file = regPhoto.files?.[0];
    if (!file) {
      resetRegPhoto();
      return;
    }
    regPhotoLabel.textContent = file.name;
    clearRegPhotoBtn.hidden = false;
    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = document.createElement('img');
        img.src = ev.target.result;
        img.alt = '';
        regPhotoPreview.replaceChildren(img);
      };
      reader.readAsDataURL(file);
    }
  });

  clearRegPhotoBtn.addEventListener('click', resetRegPhoto);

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
    authScreen.style.display = 'grid';
    mainAppScreen.style.display = 'none';
    setAuthMode(authMode);
  }

  function showDashboard(user) {
    authScreen.style.display = 'none';
    mainAppScreen.style.display = 'flex';
    const displayName = user.name || user.email.split('@')[0];
    activeUserName.textContent = displayName;
    activeUserEmail.textContent = user.email;

    if (user.photo_url) {
      const img = document.createElement('img');
      img.src = user.photo_url;
      img.alt = '';
      img.onerror = () => {
        userAvatarContainer.textContent = displayName[0].toUpperCase();
      };
      userAvatarContainer.replaceChildren(img);
    } else {
      userAvatarContainer.textContent = displayName[0].toUpperCase();
    }

    loadFiles();
  }

  // Validate form manually when using novalidate and route focus to first invalid field
  function validateFormAndFocus(formEl) {
    if (formEl.checkValidity()) return true;
    const firstInvalid = formEl.querySelector(':invalid');
    for (const control of formEl.elements) {
      if (control.checkValidity && !control.checkValidity()) {
        if (!supportsUserInvalid) {
          dirtyMap.set(control, { interacted: true, blurred: true });
          control.classList.add('user-invalid-fallback');
        }
        syncFieldAria(control);
      }
    }
    if (firstInvalid) firstInvalid.focus();
    return false;
  }

  // 1. Submit Registration Form
  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAlerts();
    if (!validateFormAndFocus(registerForm)) return;

    const formData = new FormData();
    formData.append('name', regName.value);
    formData.append('email', regEmail.value);
    formData.append('phone', regPhone.value);
    formData.append('password', regPassword.value);
    if (regPhoto.files?.[0]) {
      formData.append('photo', regPhoto.files[0]);
    }

    regSubmitBtn.disabled = true;
    regSubmitBtn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>Creating account...</span>';

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        body: formData
      });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to submit registration');

      currentSession = { session: data.session, user: data.user };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(currentSession));
      registerForm.reset();
      resetFormValidation(registerForm);
      resetRegPhoto();
      showDashboard(data.user);
      showToast('Account created. Welcome to LifeTrace.', 'success');
    } catch (err) {
      showAlert(registerAlert, err.message, 'error');
    } finally {
      regSubmitBtn.disabled = false;
      regSubmitBtn.innerHTML = `
        <span>Create Account</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>
        </svg>
      `;
    }
  });

  // 2. Submit Login Form
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAlerts();
    if (!validateFormAndFocus(loginForm)) return;

    loginSubmitBtn.disabled = true;
    loginSubmitBtn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>Signing in...</span>';

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: loginName.value,
          email: loginEmail.value,
          phone: loginPhone.value,
          password: loginPassword.value
        })
      });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || 'Login verification failed');

      currentSession = { session: data.session, user: data.user };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(currentSession));
      loginForm.reset();
      resetFormValidation(loginForm);
      showDashboard(data.user);
      showToast(`Signed in as ${data.user.name || data.user.email}.`, 'success');
    } catch (err) {
      showAlert(loginAlert, err.message, 'error');
    } finally {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.innerHTML = `
        <span>Sign In</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>
        </svg>
      `;
    }
  });

  // Logout with confirmation dialog
  logoutBtn.addEventListener('click', async () => {
    const confirmed = await showConfirmDialog({
      title: 'Sign out of LifeTrace?',
      message: 'You can sign back in anytime using your email and password to access your saved files.',
      confirmText: 'Sign Out',
      confirmVariant: 'btn-primary'
    });
    if (!confirmed) return;

    localStorage.removeItem(SESSION_STORAGE_KEY);
    currentSession = null;
    renderedFilesById.clear();
    showAuth();
    showToast('Signed out successfully.', 'success');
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
  // DASHBOARD & FILE OPERATIONS
  // ==========================================

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, i);
    return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
  }

  function updateDatePreview() {
    const now = new Date();
    dateSavedPreview.value = now.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
  updateDatePreview();
  setInterval(updateDatePreview, 30000);

  function updateSelectedFilePreview(file) {
    if (!file) {
      detectedFilename.value = '';
      dropzonePrompt.hidden = false;
      dropzoneSelected.hidden = true;
      dropzoneThumb.replaceChildren();
      return;
    }

    detectedFilename.value = file.name;
    dropzoneFileName.textContent = file.name;
    dropzoneFileSize.textContent = formatBytes(file.size);
    dropzonePrompt.hidden = true;
    dropzoneSelected.hidden = false;

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = document.createElement('img');
        img.src = ev.target.result;
        img.alt = '';
        dropzoneThumb.replaceChildren(img);
      };
      reader.readAsDataURL(file);
    } else {
      const ext = file.name.includes('.') ? file.name.split('.').pop().slice(0, 4).toUpperCase() : 'FILE';
      dropzoneThumb.textContent = ext;
    }
  }

  fileInput.addEventListener('change', () => {
    updateSelectedFilePreview(fileInput.files?.[0] || null);
  });

  clearSelectedFileBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.value = '';
    updateSelectedFilePreview(null);
  });

  ['dragenter', 'dragover'].forEach((eventName) => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    }, false);
  });

  ['dragleave', 'drop'].forEach((eventName) => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    }, false);
  });

  dropzone.addEventListener('drop', (e) => {
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      fileInput.files = files;
      updateSelectedFilePreview(files[0]);
    }
  });

  uploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!fileInput.files || fileInput.files.length === 0) {
      showToast('Please select a file to upload.', 'error');
      fileInput.focus();
      return;
    }

    const formData = new FormData();
    formData.append('file', fileInput.files[0]);
    formData.append('user_description', userDescription.value);
    formData.append('tags', tagsInput.value);

    const submitBtn = document.getElementById('uploadSubmitBtn');
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>Saving &amp; Indexing...</span>';

    try {
      const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: formData
      });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to upload file');

      uploadForm.reset();
      updateSelectedFilePreview(null);
      updateDatePreview();
      loadFiles(searchInput.value.trim());
      showToast('File saved to your LifeTrace archive.', 'success');
    } catch (err) {
      showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
          <polyline points="17 21 17 13 7 13 7 21"/>
          <polyline points="7 3 7 8 15 8"/>
        </svg>
        <span>Upload &amp; Save</span>
      `;
    }
  });

  function renderLoadingSkeleton() {
    const skeletonHtml = `
      <div class="skeleton-card" aria-hidden="true">
        <div class="skeleton-box"></div>
        <div class="skeleton-lines">
          <div class="skeleton-line w-60"></div>
          <div class="skeleton-line w-90"></div>
          <div class="skeleton-line w-40"></div>
        </div>
      </div>
    `;
    resultsContainer.innerHTML = skeletonHtml.repeat(3);
  }

  async function loadFiles(query = '') {
    const url = query ? `/api/search?q=${encodeURIComponent(query)}` : '/api/search';
    renderLoadingSkeleton();
    try {
      const res = await fetch(url, { headers: getAuthHeaders() });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load files');

      renderResults(data.results, query);
    } catch (err) {
      resultsContainer.innerHTML = `
        <div class="empty-state">
          <p>Could not load files</p>
          <small>${escapeHtml(err.message)}</small>
        </div>
      `;
    }
  }

  function renderResults(files, query) {
    renderedFilesById.clear();
    const list = Array.isArray(files) ? files : [];
    resultsCount.textContent = `${list.length} ${list.length === 1 ? 'item' : 'items'}`;

    if (query) {
      resultsHeader.textContent = `Results for "${query}"`;
      clearSearchBtn.style.display = 'inline-flex';
    } else {
      resultsHeader.textContent = 'Uploaded Files';
      clearSearchBtn.style.display = 'none';
    }

    if (list.length === 0) {
      resultsContainer.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
            </svg>
          </div>
          <p>${query ? 'No matching files found' : 'No files saved yet'}</p>
          <small>${query ? 'Try different description words or tags.' : 'Upload a file on the left with a description to start building your archive.'}</small>
        </div>
      `;
      return;
    }

    const activeUserId = currentSession?.user?.id || 'default_user';

    resultsContainer.innerHTML = list.map((file) => {
      renderedFilesById.set(String(file.id), file);

      const isImg = (file.mime_type || '').startsWith('image/');
      const uploadBasename = file.storage_path ? file.storage_path.split(/[\\/]/).pop() : '';
      const imageUrl = `/uploads/${encodeURIComponent(uploadBasename)}`;
      const extLabel = (file.mime_type || 'DOC').split('/').pop().toUpperCase().slice(0, 6);

      const previewHtml = isImg && uploadBasename
        ? `<button type="button" class="file-preview-btn" data-action="preview" data-id="${escapeAttr(file.id)}" aria-label="Preview ${escapeAttr(file.original_filename)}">
             <img src="${imageUrl}" alt="${escapeAttr(file.original_filename)}" loading="lazy" onerror="this.onerror=null;this.parentElement.outerHTML='<div class=\\'doc-icon-preview\\'><span>IMG</span></div>'"/>
           </button>`
        : `<div class="doc-icon-preview" aria-hidden="true">
             <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
               <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
               <polyline points="14 2 14 8 20 8"/>
             </svg>
             <span>${escapeHtml(extLabel)}</span>
           </div>`;

      const matchBadges = query && Array.isArray(file.matchSources) && file.matchSources.length > 0
        ? `<div class="match-tags-row">${file.matchSources.map((src) => `<span class="match-badge">${escapeHtml(src)}</span>`).join('')}</div>`
        : '';

      const descHtml = file.user_description
        ? `<div class="user-description-block">${escapeHtml(file.user_description)}</div>`
        : `<div class="user-description-block is-empty">No description provided</div>`;

      const snippetHtml = query && file.snippet && file.snippet !== file.user_description
        ? `<div class="snippet-match-block"><strong>Matched text:</strong> ${escapeHtml(file.snippet)}</div>`
        : '';

      const tagsHtml = Array.isArray(file.tags) && file.tags.length > 0
        ? `<div class="tags-row">${file.tags.map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join('')}</div>`
        : '';

      const formattedDate = new Date(file.created_at).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });

      const downloadUrl = `/api/files/${encodeURIComponent(file.id)}/download?user_id=${encodeURIComponent(activeUserId)}`;

      return `
        <article class="file-item-card" data-id="${escapeAttr(file.id)}">
          <div class="file-preview-box">${previewHtml}</div>
          <div class="file-info">
            <div class="file-meta-header">
              <h3 class="filename-title">${escapeHtml(file.original_filename)}</h3>
              <span class="file-size-tag">${formatBytes(file.file_size)}</span>
            </div>
            ${matchBadges}
            ${descHtml}
            ${snippetHtml}
            ${tagsHtml}
            <footer class="file-footer">
              <span class="file-date">${escapeHtml(formattedDate)}</span>
              <div class="action-links">
                <a class="action-link" href="${downloadUrl}" download="${escapeAttr(file.original_filename)}">Download</a>
                <button type="button" class="action-link" data-action="edit" data-id="${escapeAttr(file.id)}">Edit</button>
                <button type="button" class="action-link action-link-danger" data-action="delete" data-id="${escapeAttr(file.id)}">Delete</button>
              </div>
            </footer>
          </div>
        </article>
      `;
    }).join('');
  }

  // Event Delegation for Edit / Delete / Preview actions
  resultsContainer.addEventListener('click', async (e) => {
    const trigger = e.target.closest('[data-action]');
    if (!trigger) return;

    const action = trigger.dataset.action;
    const id = trigger.dataset.id;
    const file = renderedFilesById.get(String(id));
    if (!file) return;

    if (action === 'preview') {
      const uploadBasename = file.storage_path ? file.storage_path.split(/[\\/]/).pop() : '';
      previewDialogTitle.textContent = file.original_filename;
      previewDialogImg.src = `/uploads/${encodeURIComponent(uploadBasename)}`;
      previewDialogImg.alt = file.original_filename;
      previewDialog.showModal();
    } else if (action === 'edit') {
      editFileId.value = file.id;
      editFilename.value = file.original_filename;
      editDescription.value = file.user_description || '';
      editTags.value = Array.isArray(file.tags) ? file.tags.join(', ') : '';
      resetFormValidation(editForm);
      editModal.showModal();
    } else if (action === 'delete') {
      const confirmed = await showConfirmDialog({
        title: 'Delete file?',
        message: `"${file.original_filename}" and its search index will be permanently removed.`,
        confirmText: 'Delete',
        confirmVariant: 'btn-danger'
      });
      if (!confirmed) return;

      try {
        const res = await fetch(`/api/files/${encodeURIComponent(file.id)}`, {
          method: 'DELETE',
          headers: getAuthHeaders()
        });
        const data = await safeParseJson(res);
        if (!res.ok) throw new Error(data.error || 'Delete failed');
        loadFiles(searchInput.value.trim());
        showToast('File deleted.', 'success');
      } catch (err) {
        showToast(`Delete failed: ${err.message}`, 'error');
      }
    }
  });

  // Search form handling
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    loadFiles(searchInput.value.trim());
  });

  searchInput.addEventListener('input', () => {
    const hasVal = searchInput.value.trim().length > 0;
    clearSearchBtn.style.display = hasVal ? 'inline-flex' : 'none';
  });

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    searchInput.focus();
    loadFiles('');
  });

  refreshBtn.addEventListener('click', () => loadFiles(searchInput.value.trim()));

  // Edit Dialog handling
  closeModalBtn.addEventListener('click', () => editModal.close(''));
  cancelEditBtn.addEventListener('click', () => editModal.close(''));
  editModal.addEventListener('close', () => {
    editModal.returnValue = '';
  });

  editForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validateFormAndFocus(editForm)) return;

    const id = editFileId.value;
    saveEditBtn.disabled = true;
    saveEditBtn.textContent = 'Saving...';

    try {
      const res = await fetch(`/api/files/${encodeURIComponent(id)}`, {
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
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || 'Update failed');

      editModal.close('saved');
      loadFiles(searchInput.value.trim());
      showToast('Description and keywords updated.', 'success');
    } catch (err) {
      showToast(`Failed to update: ${err.message}`, 'error');
    } finally {
      saveEditBtn.disabled = false;
      saveEditBtn.textContent = 'Save Changes';
    }
  });

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>'"]/g, (tag) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag));
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/\n/g, ' ');
  }

  // Start on the Home landing screen; Enter button transitions into session check
  if (homeScreen) {
    homeScreen.style.display = 'grid';
    authScreen.style.display = 'none';
    mainAppScreen.style.display = 'none';
  } else {
    checkExistingSession();
  }
});
