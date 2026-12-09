// Global State Storage for Roles / Users
let usersList = [];
let pendingDeleteId = null;
let pendingUserFormData = null;

// Valid records simulation (for Employee ID validation shown in Figma wireframe)
const validEmployeeRecords = [
  { empId: "2485903485", name: "Natog Mapagmahal" },
  { empId: "5475876890", name: "Bulbulito Bayagbag" },
  { empId: "3455474787", name: "Homer LPT" },
  { empId: "3455474767", name: "Jomer Lapitin" },
  { empId: "2146903492", name: "NOSI BALASI" }
];

// Initialize Page
document.addEventListener('DOMContentLoaded', () => {
  loadUsers();
});

/* =========================================================
   1. DATABASE READ PLACEHOLDER & DATA INITIALIZATION
   ========================================================= */
async function loadUsers() {
  /*
    ========================================================
    DATABASE READ CONNECTION PLACEHOLDER:
    Uncomment below to query from your PHP/Node/REST backend endpoint.

    try {
      const response = await fetch('api/get_roles.php');
      usersList = await response.json();
    } catch (e) { console.error(e); }
    ========================================================
  */

  // FALLBACK: Load from localStorage or seed initial wireframe data
  const savedData = localStorage.getItem('forkful_roles');
  if (savedData) {
    usersList = JSON.parse(savedData);
  } else {
    usersList = [
      { id: "1", empId: "2485903485", name: "Natog Mapagmahal", role: "Staff", dateAdded: "10/14/2026" },
      { id: "2", empId: "5475876890", name: "Bulbulito Bayagbag", role: "Staff", dateAdded: "10/14/2026" },
      { id: "3", empId: "3455474787", name: "Homer LPT", role: "Admin", dateAdded: "10/14/2026" },
      { id: "4", empId: "3455474767", name: "Jomer Lapitin", role: "Staff", dateAdded: "10/14/2026" }
    ];
    persistUsers();
  }

  renderTable();
}

function persistUsers() {
  localStorage.setItem('forkful_roles', JSON.stringify(usersList));
}

/* =========================================================
   2. RENDER ROLES TABLE
   ========================================================= */
function matchesDateQuery(query, rawDate) {
  const value = String(rawDate ?? "").trim();
  if (!value) return false;
  // Parse database DATE strings as calendar values so timezone conversion cannot shift the day.
  const isoDate = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const date = isoDate ? null : new Date(value);
  const yearValue = isoDate ? Number(isoDate[1]) : date?.getFullYear();
  const monthValue = isoDate ? Number(isoDate[2]) : (date ? date.getMonth() + 1 : undefined);
  const dayValue = isoDate ? Number(isoDate[3]) : date?.getDate();
  if (!isoDate && (!date || Number.isNaN(date.getTime()))) return false;

  const monthNames = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
  const candidates = [];
  let match = query.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (match) candidates.push({ month: Number(match[2]), day: Number(match[3]), year: Number(match[1]) });
  if (!candidates.length) {
    match = query.match(/\b(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i);
    if (match) candidates.push({ month: monthNames[match[1].toLowerCase()], day: Number(match[2]), year: match[3] ? Number(match[3]) : undefined });
  }
  if (!candidates.length) {
    match = query.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\.?\s*(\d{4})?\b/i);
    if (match) candidates.push({ month: monthNames[match[2].toLowerCase()], day: Number(match[1]), year: match[3] ? Number(match[3]) : undefined });
  }
  if (!candidates.length) {
    match = query.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?\b/);
    if (match) {
      const first = Number(match[1]), second = Number(match[2]), year = match[3] ? Number(match[3]) : undefined;
      candidates.push({ month: first, day: second, year }, { month: second, day: first, year });
    }
  }
  return candidates.some(candidate => candidate.month === monthValue && candidate.day === dayValue && (candidate.year === undefined || candidate.year === yearValue));
}function renderTable() {
  const tbody = document.getElementById('roleTableBody');
  const searchVal = document.getElementById('roleSearch').value.toLowerCase().trim();
  
  tbody.innerHTML = '';

  const filtered = usersList.filter(user => {
    return user.name.toLowerCase().includes(searchVal) || user.empId.toLowerCase().includes(searchVal) || matchesDateQuery(searchVal, user.dateAdded);
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color: var(--text-muted); padding: 2rem;">No user records found.</td></tr>`;
    return;
  }

  filtered.forEach(user => {
    const badgeClass = user.role === 'Admin' ? 'badge-admin' : 'badge-staff';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${escapeHtml(user.empId)}</strong></td>
      <td>${escapeHtml(user.name)}</td>
      <td><span class="badge ${badgeClass}">${user.role}</span></td>
      <td style="text-align: right;">
        <button class="btn-icon view" title="View Details" onclick="openViewUserModal('${user.id}')"><i class="fa-solid fa-eye"></i></button>
        <button class="btn-icon edit" title="Edit Role" onclick="openEditUserModal('${user.id}')"><i class="fa-solid fa-pen-to-square"></i></button>
        <button class="btn-icon delete" title="Delete User" onclick="openDeleteUserModal('${user.id}')"><i class="fa-solid fa-trash-can"></i></button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function searchRoles() {
  renderTable();
}

/* =========================================================
   3. ADD & EDIT USER MODALS + VALIDATIONS
   ========================================================= */
function openAddUserModal() {
  hideTopBanner();
  document.getElementById('userModalTitle').innerHTML = '<i class="fa-solid fa-user-plus"></i> Add User';
  document.getElementById('userForm').reset();
  document.getElementById('editingUserId').value = '';
  document.getElementById('empIdInput').readOnly = false;
  document.getElementById('submitUserBtn').textContent = 'ADD';
  openModal('userModal');
  document.getElementById('userForm').dispatchEvent(new Event('input', { bubbles: true }));
}

function openEditUserModal(id) {
  hideTopBanner();
  const user = usersList.find(u => u.id === id);
  if (!user) return;

  document.getElementById('userModalTitle').innerHTML = '<i class="fa-solid fa-user-pen"></i> Edit User';
  document.getElementById('editingUserId').value = user.id;
  document.getElementById('empIdInput').value = user.empId;
  document.getElementById('empIdInput').readOnly = true; // Emp ID locked on edit
  document.getElementById('nameInput').value = user.name;
  
  const radioButtons = document.getElementsByName('roleRadio');
  radioButtons.forEach(radio => {
    radio.checked = (radio.value === user.role);
  });

  document.getElementById('submitUserBtn').textContent = 'SAVE';
  openModal('userModal');
  document.getElementById('userForm').dispatchEvent(new Event('input', { bubbles: true }));
}

function openViewUserModal(id) {
  const user = usersList.find(u => u.id === id);
  if (!user) return;

  document.getElementById('viewEmpId').textContent = user.empId;
  document.getElementById('viewName').textContent = user.name;
  
  const badge = document.getElementById('viewRoleBadge');
  badge.textContent = user.role;
  badge.className = `badge ${user.role === 'Admin' ? 'badge-admin' : 'badge-staff'}`;
  
  document.getElementById('viewDateAdded').textContent = user.dateAdded || "10/14/2026";
  
  const loginStatus = document.getElementById('viewLoginStatus');
  if (user.role === 'Staff') {
    loginStatus.textContent = "Disabled (Staff Login Blocked)";
    loginStatus.style.color = "var(--danger-red)";
  } else {
    loginStatus.textContent = "Active (Admin Access Allowed)";
    loginStatus.style.color = "var(--success-green)";
  }

  openModal('viewUserModal');
}

function handleUserFormSubmit(e) {
  e.preventDefault();
  hideTopBanner();

  const editingId = document.getElementById('editingUserId').value;
  const empId = document.getElementById('empIdInput').value.trim();
  const name = document.getElementById('nameInput').value.trim();
  
  const selectedRole = Array.from(document.getElementsByName('roleRadio')).find(r => r.checked)?.value;

  // --- FIGMA VALIDATION STEP 1: Employee ID existence check ---
  if (!editingId) { // only for Add operation
    const recordFound = validEmployeeRecords.find(r => r.empId === empId);
    if (!recordFound) {
      showTopBanner('Employee ID does not exist in the record');
      return;
    }
    
    // --- FIGMA VALIDATION STEP 2: Name match check ---
    if (recordFound.name.toLowerCase() !== name.toLowerCase()) {
      showTopBanner('Name does not exist in the record or does not match Employee ID');
      return;
    }
  }

  pendingUserFormData = {
    id: editingId ? editingId : Date.now().toString(),
    empId,
    name,
    role: selectedRole,
    dateAdded: new Date().toLocaleDateString('en-US')
  };

  closeModal('userModal');

  if (editingId) {
    // Prompt confirmation dialog before updating
    document.getElementById('confirmActionTitle').textContent = "Edit User";
    document.getElementById('confirmActionText').textContent = "Are you sure you want to edit this user?";
    openModal('confirmActionModal');
  } else {
    // Add user directly
    executePendingUserAction();
  }
}

async function executePendingUserAction() {
  if (!pendingUserFormData) return;

  const isEdit = usersList.some(u => u.id === pendingUserFormData.id);

  if (isEdit) {
    /*
      DATABASE UPDATE CONNECTION PLACEHOLDER:
      await fetch('api/update_role.php', { method: 'POST', body: JSON.stringify(pendingUserFormData) });
    */
    const index = usersList.findIndex(u => u.id === pendingUserFormData.id);
    if (index !== -1) usersList[index] = pendingUserFormData;
    
    // STAFF LOGIN CONTROL LOGIC
    enforceStaffLoginRestriction(pendingUserFormData);

    showSuccess("Success", "Role updated successfully!");
  } else {
    /*
      DATABASE INSERT CONNECTION PLACEHOLDER:
      await fetch('api/add_role.php', { method: 'POST', body: JSON.stringify(pendingUserFormData) });
    */
    usersList.push(pendingUserFormData);

    // STAFF LOGIN CONTROL LOGIC
    enforceStaffLoginRestriction(pendingUserFormData);

    showSuccess("Success", "User added successfully!");
  }

  persistUsers();
  renderTable();
  
  closeModal('confirmActionModal');
  pendingUserFormData = null;
}

/* =========================================================
   4. DELETE USER & STAFF LOGIN BLOCK
   ========================================================= */
function openDeleteUserModal(id) {
  const user = usersList.find(u => u.id === id);
  if (!user) return;

  pendingDeleteId = id;
  document.getElementById('deleteUserName').textContent = `${user.name} (${user.empId})`;
  openModal('deleteUserModal');
}

async function executeDeleteUser() {
  if (!pendingDeleteId) return;

  const targetUser = usersList.find(u => u.id === pendingDeleteId);

  /*
    DATABASE DELETE CONNECTION PLACEHOLDER:
    await fetch(`api/delete_role.php?id=${pendingDeleteId}`, { method: 'DELETE' });
  */

  usersList = usersList.filter(u => u.id !== pendingDeleteId);
  
  // Revoke login privileges immediately upon deletion
  if (targetUser) {
    revokeStaffLoginSession(targetUser.empId);
  }

  persistUsers();
  renderTable();
  closeModal('deleteUserModal');
  
  showSuccess("Delete User", "Deletion Successful!");
  pendingDeleteId = null;
}

/**
 * CORE REQUIREMENT:
 * Ensures Staff role users or deleted users cannot log in.
 */
function enforceStaffLoginRestriction(user) {
  let blockedStaffAccounts = JSON.parse(localStorage.getItem('forkful_blocked_logins') || '[]');
  
  if (user.role === 'Staff') {
    if (!blockedStaffAccounts.includes(user.empId)) {
      blockedStaffAccounts.push(user.empId);
    }
  } else if (user.role === 'Admin') {
    blockedStaffAccounts = blockedStaffAccounts.filter(empId => empId !== user.empId);
  }

  localStorage.setItem('forkful_blocked_logins', JSON.stringify(blockedStaffAccounts));
}

function revokeStaffLoginSession(empId) {
  let blockedStaffAccounts = JSON.parse(localStorage.getItem('forkful_blocked_logins') || '[]');
  if (!blockedStaffAccounts.includes(empId)) {
    blockedStaffAccounts.push(empId);
  }
  localStorage.setItem('forkful_blocked_logins', JSON.stringify(blockedStaffAccounts));
}

/* =========================================================
   5. UI HELPER FUNCTIONS
   ========================================================= */
function showTopBanner(msg) {
  if (typeof window.forkfulRoleResult === 'function') {
    window.forkfulRoleResult('Check employee details', msg, 'error');
    return;
  }
  const banner = document.getElementById('topBannerAlert');
  document.getElementById('topBannerMessage').textContent = msg;
  banner.classList.remove('hidden');
}

function hideTopBanner() {
  document.getElementById('topBannerAlert').classList.add('hidden');
}

function openModal(modalId) {
  document.getElementById(modalId).classList.add('active');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.remove('active');
}

function showSuccess(title, message) {
  if (typeof window.forkfulRoleResult === 'function') {
    window.forkfulRoleResult(title, message, 'success');
    return;
  }
  document.getElementById('successTitle').textContent = title;
  document.getElementById('successMessage').textContent = message;
  openModal('successModal');
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, match => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[match]));
}