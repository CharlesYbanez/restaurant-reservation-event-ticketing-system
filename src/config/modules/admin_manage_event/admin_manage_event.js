// Global State Storage
let eventsList = [];
let pendingDeleteId = null;
let currentFilter = 'all';

// On Page Load Initialization
document.addEventListener('DOMContentLoaded', () => {
  loadEvents();
});

/* =========================================================
   1. DATA LOADING & DATABASE CONNECTION HOOKS
   ========================================================= */
async function loadEvents() {
  /*
    ========================================================
    DATABASE READ CONNECTION PLACEHOLDER:
    Uncomment below to query from your PHP/Node/REST backend.

    try {
      const response = await fetch('api/get_events.php');
      eventsList = await response.json();
    } catch (e) { console.error(e); }
    ========================================================
  */

  // FALLBACK: Load from localStorage or initialize defaults
  const savedData = localStorage.getItem('forkful_events');
  if (savedData) {
    eventsList = JSON.parse(savedData);
  } else {
    eventsList = [
      {
        id: "101",
        title: "Product Launch Webinar",
        description: "Official unveiling of the new Forkful Pasta menu and online ordering features.",
        date: "2026-09-28",
        time: "1:00 PM",
        tickets: 100,
        price: 0,
        status: "Upcoming"
      },
      {
        id: "102",
        title: "Pasta Making Workshop",
        description: "Hands-on culinary class teaching handmade fresh egg pasta from scratch.",
        date: "2026-10-15",
        time: "4:00 PM",
        tickets: 15,
        price: 1500,
        status: "Sold Out"
      },
      {
        id: "103",
        title: "Spaghetti Tasting Festival",
        description: "Unlimited tasting of 8 specialty pasta dishes with wine pairing.",
        date: "2026-08-10",
        time: "6:00 PM",
        tickets: 50,
        price: 850,
        status: "Ended"
      }
    ];
    persistEvents();
  }

  renderTable();
}

function persistEvents() {
  localStorage.setItem('forkful_events', JSON.stringify(eventsList));
  
  // Broadcast update event to automatically sync customer tabs in real-time
  window.dispatchEvent(new Event('storage'));
}

/* =========================================================
   2. TABLE RENDER & FILTERING
   ========================================================= */
function renderTable() {
  const tbody = document.getElementById('eventTableBody');
  const searchVal = document.getElementById('eventSearch').value.toLowerCase();
  
  tbody.innerHTML = '';

  const filtered = eventsList.filter(evt => {
    const matchesFilter = currentFilter === 'all' || evt.status === currentFilter;
    const matchesSearch = evt.title.toLowerCase().includes(searchVal);
    return matchesFilter && matchesSearch;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color: var(--text-muted); padding: 2rem;">No events found matching your criteria.</td></tr>`;
    return;
  }

  filtered.forEach(evt => {
    const badgeClass = evt.status === 'Upcoming' ? 'badge-upcoming' : 
                       evt.status === 'Sold Out' ? 'badge-soldout' : 'badge-ended';
    
    const formattedPrice = evt.price > 0 ? `₱${parseFloat(evt.price).toFixed(2)}` : 'FREE';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <strong>${escapeHtml(evt.title)}</strong>
        <div class="table-desc">${escapeHtml(evt.description || 'No description')}</div>
      </td>
      <td>${evt.date}<br><small style="color:var(--text-muted)">${evt.time}</small></td>
      <td><span class="badge ${badgeClass}">${evt.status}</span></td>
      <td>${evt.tickets} tix / <strong>${formattedPrice}</strong></td>
      <td style="text-align: right;">
        <button class="btn-icon view" title="View Details" onclick="openViewModal('${evt.id}')"><i class="fa-solid fa-eye"></i></button>
        <button class="btn-icon edit" title="Edit Event" onclick="openEditEventModal('${evt.id}')"><i class="fa-solid fa-pen-to-square"></i></button>
        <button class="btn-icon delete" title="Delete Event" onclick="openDeleteModal('${evt.id}')"><i class="fa-solid fa-trash-can"></i></button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function filterEvents(category, btnElement) {
  currentFilter = category;
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  btnElement.classList.add('active');
  renderTable();
}

function searchEvents() {
  renderTable();
}

/* =========================================================
   3. MODAL CONTROLS & EVENT CREATION / EDITING
   ========================================================= */
function openAddEventModal() {
  document.getElementById('formModalTitle').textContent = "Add New Event";
  document.getElementById('eventForm').reset();
  document.getElementById('eventId').value = "";
  openModal('eventFormModal');
}

function openEditEventModal(id) {
  const evt = eventsList.find(e => e.id === id);
  if (!evt) return;

  document.getElementById('formModalTitle').textContent = "Edit Event";
  document.getElementById('eventId').value = evt.id;
  document.getElementById('eventTitle').value = evt.title;
  document.getElementById('eventDescription').value = evt.description || "";
  document.getElementById('eventDate').value = evt.date;
  document.getElementById('eventTime').value = evt.time;
  document.getElementById('eventTickets').value = evt.tickets;
  document.getElementById('eventPrice').value = evt.price;
  document.getElementById('eventStatus').value = evt.status;

  openModal('eventFormModal');
}

function openViewModal(id) {
  const evt = eventsList.find(e => e.id === id);
  if (!evt) return;

  const content = document.getElementById('viewModalContent');
  content.innerHTML = `
    <div class="detail-item"><span>Event Title:</span> <strong>${escapeHtml(evt.title)}</strong></div>
    <div class="detail-item"><span>Status:</span> <strong>${evt.status}</strong></div>
    <div class="detail-item"><span>Date & Time:</span> <strong>${evt.date} at ${evt.time}</strong></div>
    <div class="detail-item"><span>Available Tickets:</span> <strong>${evt.tickets} seats</strong></div>
    <div class="detail-item"><span>Ticket Price:</span> <strong>₱${parseFloat(evt.price).toFixed(2)}</strong></div>
    <div style="margin-top:1rem;">
      <small style="color:var(--text-muted); font-weight:700;">DESCRIPTION</small>
      <p style="margin-top:0.25rem; font-size:0.875rem;">${escapeHtml(evt.description || "No description provided.")}</p>
    </div>
  `;
  openModal('viewEventModal');
}

async function handleFormSubmit(e) {
  e.preventDefault();

  const id = document.getElementById('eventId').value;
  const newEvt = {
    id: id ? id : Date.now().toString(),
    title: document.getElementById('eventTitle').value.trim(),
    description: document.getElementById('eventDescription').value.trim(),
    date: document.getElementById('eventDate').value,
    time: document.getElementById('eventTime').value,
    tickets: parseInt(document.getElementById('eventTickets').value),
    price: parseFloat(document.getElementById('eventPrice').value) || 0,
    status: document.getElementById('eventStatus').value
  };

  if (id) {
    // UPDATE EXISTING EVENT
    /*
      DATABASE UPDATE PLACEHOLDER:
      await fetch('api/update_event.php', { method: 'POST', body: JSON.stringify(newEvt) });
    */
    const index = eventsList.findIndex(e => e.id === id);
    if (index !== -1) eventsList[index] = newEvt;
    showSuccess("Event Updated", `"${newEvt.title}" was updated successfully.`);
  } else {
    // CREATE NEW EVENT
    /*
      DATABASE INSERT PLACEHOLDER:
      await fetch('api/add_event.php', { method: 'POST', body: JSON.stringify(newEvt) });
    */
    eventsList.unshift(newEvt);
    showSuccess("Event Created", `"${newEvt.title}" was created and added to the customer feed.`);
  }

  persistEvents();
  renderTable();
  closeModal('eventFormModal');
}

/* =========================================================
   4. DELETE OPERATIONS
   ========================================================= */
function openDeleteModal(id) {
  const evt = eventsList.find(e => e.id === id);
  if (!evt) return;
  pendingDeleteId = id;
  document.getElementById('deleteEventName').textContent = evt.title;
  openModal('deleteConfirmModal');
}

async function executeDeleteEvent() {
  if (!pendingDeleteId) return;

  /*
    DATABASE DELETE PLACEHOLDER:
    await fetch(`api/delete_event.php?id=${pendingDeleteId}`, { method: 'DELETE' });
  */

  const deletedEvt = eventsList.find(e => e.id === pendingDeleteId);
  eventsList = eventsList.filter(e => e.id !== pendingDeleteId);
  
  persistEvents();
  renderTable();
  closeModal('deleteConfirmModal');
  
  showSuccess("Event Deleted", `"${deletedEvt ? deletedEvt.title : 'Event'}" has been removed.`);
  pendingDeleteId = null;
}

/* =========================================================
   5. CANCEL CONFIRMATION & UTILITIES
   ========================================================= */
function confirmCancelForm() {
  openModal('cancelConfirmModal');
}

function discardFormChanges() {
  closeModal('cancelConfirmModal');
  closeModal('eventFormModal');
}

function openModal(modalId) {
  document.getElementById(modalId).classList.add('active');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.remove('active');
}

function showSuccess(title, message) {
  document.getElementById('successTitle').textContent = title;
  document.getElementById('successMessage').textContent = message;
  openModal('successModal');
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, match => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[match]));
}