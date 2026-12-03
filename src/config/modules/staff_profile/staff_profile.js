/**
 * Forkful Staff Profile Manager
 */

// Initial Seed Profile
const DEFAULT_PROFILE = {
  name: "Natoy Mapagmahal",
  email: "natoylaham@gmail.com",
  phone: "09129386724",
  id: "2149503492",
  role: "Staff"
};

function getDB(key, defaultVal) {
  const data = localStorage.getItem(`forkful_${key}`);
  return data ? JSON.parse(data) : defaultVal;
}

function setDB(key, val) {
  localStorage.setItem(`forkful_${key}`, JSON.stringify(val));
}

// Ensure database initial values
if (!localStorage.getItem('forkful_profile')) {
  setDB('profile', DEFAULT_PROFILE);
}

// Render Profile Data to UI
function renderProfile() {
  const profile = getDB('profile', DEFAULT_PROFILE);
  
  const displayName = document.getElementById('profile-display-name');
  const displayId = document.getElementById('profile-display-id');
  const infoName = document.getElementById('profile-info-name');
  const infoEmail = document.getElementById('profile-info-email');
  const infoPhone = document.getElementById('profile-info-phone');
  const infoRole = document.getElementById('profile-info-role');

  if (displayName) displayName.textContent = profile.name;
  if (displayId) displayId.textContent = profile.id;
  if (infoName) infoName.textContent = profile.name;
  if (infoEmail) infoEmail.textContent = profile.email;
  if (infoPhone) infoPhone.textContent = profile.phone || "N/A";
  if (infoRole) infoRole.textContent = profile.role;
}

// Modal Handlers
function showModal(modalId) {
  document.getElementById('modal-overlay').classList.remove('hidden');
  document.querySelectorAll('.modal-card').forEach(m => m.classList.add('hidden'));
  document.getElementById(modalId).classList.remove('hidden');
}

function hideModals() {
  document.getElementById('modal-overlay').classList.add('hidden');
  document.querySelectorAll('.modal-card').forEach(m => m.classList.add('hidden'));
}

// Event Listeners on Load
document.addEventListener('DOMContentLoaded', () => {
  renderProfile();

  // Logout Flow Modal Triggers
  const openLogoutBtn = document.getElementById('open-logout-modal-btn');
  if (openLogoutBtn) {
    openLogoutBtn.addEventListener('click', () => {
      showModal('modal-confirm-logout');
    });
  }

  const logoutNoBtn = document.getElementById('logout-no-btn');
  if (logoutNoBtn) {
    logoutNoBtn.addEventListener('click', hideModals);
  }

  const logoutYesBtn = document.getElementById('logout-yes-btn');
  if (logoutYesBtn) {
    logoutYesBtn.addEventListener('click', () => {
      hideModals();
      alert('Logging out of staff portal...');
      // Uncomment/modify below to redirect user to login/landing page:
      // window.location.href = '../login/login.html';
    });
  }

  // Close modal when clicking outside card overlay
  const modalOverlay = document.getElementById('modal-overlay');
  if (modalOverlay) {
    modalOverlay.addEventListener('click', (e) => {
      if (e.target === modalOverlay) {
        hideModals();
      }
    });
  }
});