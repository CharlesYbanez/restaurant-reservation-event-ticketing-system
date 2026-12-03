/**
 * FORKFUL SEATING CHART LOGIC
 * Connects floor plan UI with database changes from both online & walk-in customers.
 */

// 1. DEFAULT RESTAURANT SEATING STRUCTURE
const defaultTables = [
  { id: 1, name: "Table 1", capacity: 4, status: "available", guestName: "", source: "", time: "" },
  { id: 2, name: "Table 2", capacity: 2, status: "reserved", guestName: "Sarah Jenkins", source: "Online Booking", time: "18:30" },
  { id: 3, name: "Table 3", capacity: 6, status: "available", guestName: "", source: "", time: "" },
  { id: 4, name: "Table 4", capacity: 4, status: "available", guestName: "", source: "", time: "" },
  { id: 5, name: "Table 5", capacity: 2, status: "occupied", guestName: "Michael Chang", source: "Walk-in", time: "19:00" },
  { id: 6, name: "Table 6", capacity: 2, status: "occupied", guestName: "Juan Dela Cruz", source: "Walk-in", time: "19:15" },
  { id: 7, name: "Table 7", capacity: 2, status: "reserved", guestName: "Emma Watson", source: "Online Booking", time: "20:00" },
  { id: 8, name: "Table 8", capacity: 6, status: "occupied", guestName: "Robert Fox", source: "Online Booking", time: "18:00" },
  { id: 9, name: "Table 9", capacity: 4, status: "available", guestName: "", source: "", time: "" },
  { id: 10, name: "Table 10", capacity: 4, status: "available", guestName: "", source: "", time: "" },
  { id: 11, name: "Table 11", capacity: 2, status: "occupied", guestName: "Lucas Vance", source: "Walk-in", time: "19:45" },
  { id: 12, name: "Table 12", capacity: 2, status: "occupied", guestName: "David Miller", source: "Online Booking", time: "19:30" },
  { id: 13, name: "Table 13", capacity: 4, status: "available", guestName: "", source: "", time: "" },
  { id: 14, name: "Table 14", capacity: 4, status: "available", guestName: "", source: "", time: "" },
  { id: 15, name: "Table 15", capacity: 6, status: "occupied", guestName: "Sophia Martinez", source: "Walk-in", time: "18:45" },
  { id: 16, name: "Table 16", capacity: 6, status: "reserved", guestName: "Oliver Queen", source: "Online Booking", time: "20:30" }
];

let liveTablesState = [...defaultTables];

// 2. DATABASE CONNECTION PLACEHOLDERS
async function fetchOnlineReservations() {
  /*
    ========================================================================
    DATABASE CONNECTION PLACEHOLDER: ONLINE RESERVATIONS
    ========================================================================
    Configure your API call here (e.g. Supabase, Express API, Firebase) to
    fetch active online customer bookings for today's date.
    
    Example API fetch:
    const res = await fetch('YOUR_DATABASE_API_ENDPOINT/online-reservations?date=today');
    return await res.json();
  */
  return []; 
}

async function fetchWalkInReservations() {
  /*
    ========================================================================
    DATABASE CONNECTION PLACEHOLDER: WALK-IN CUSTOMERS
    ========================================================================
    Configure your API call here to fetch current walk-in seated/reserved status.
    
    Example API fetch:
    const res = await fetch('YOUR_DATABASE_API_ENDPOINT/walkin-reservations?date=today');
    return await res.json();
  */
  return [];
}

// 3. COMBINE DATABASE RECORDS & UPDATE SEATING CHART
async function syncSeatingWithDatabase() {
  try {
    const onlineData = await fetchOnlineReservations();
    const walkinData = await fetchWalkInReservations();

    // Merge database changes into live layout state if API returns data
    if (onlineData.length > 0 || walkinData.length > 0) {
      // Loop through tables and update statuses accordingly
    }

    renderFloorplan();
  } catch (error) {
    console.error("Error syncing seating chart with database:", error);
  }
}

// 4. RENDER GRAPHICAL FLOOR PLAN
function renderFloorplan() {
  const container = document.getElementById('floorplan-grid');
  if (!container) return;

  container.innerHTML = '';

  liveTablesState.forEach(table => {
    const node = document.createElement('div');
    node.className = 'table-graphics-node';

    // Chair indicators top/bottom
    const chairCount = table.capacity;
    let chairsHTML = '<div class="chairs-row">';
    for (let i = 0; i < Math.min(chairCount, 4); i++) {
      chairsHTML += '<span class="chair-dot"></span>';
    }
    chairsHTML += '</div>';

    node.innerHTML = `
      ${chairsHTML}
      <div class="table-top ${table.status.toLowerCase()}">
        <span class="table-label">${table.name}</span>
        <span class="table-capacity-tag">${table.capacity}-seater</span>
      </div>
      ${chairsHTML}
    `;

    // Click table node to view detailed booking information
    node.addEventListener('click', () => {
      openDetailsModal(table);
    });

    container.appendChild(node);
  });
}

// 5. MODAL MANAGEMENT
function openDetailsModal(table) {
  document.getElementById('modal-table-number').textContent = table.name;
  
  const statusEl = document.getElementById('modal-table-status');
  statusEl.textContent = `Status: ${table.status.toUpperCase()}`;
  
  if (table.status === 'available') statusEl.style.color = 'var(--status-available)';
  else if (table.status === 'occupied') statusEl.style.color = 'var(--status-occupied)';
  else statusEl.style.color = 'var(--status-reserved)';

  document.getElementById('modal-table-capacity').textContent = `${table.capacity} Guests`;
  document.getElementById('modal-table-guest').textContent = table.guestName || "None";
  document.getElementById('modal-table-source').textContent = table.source || "N/A";
  document.getElementById('modal-table-time').textContent = table.time || "N/A";

  document.getElementById('modal-overlay').classList.remove('hidden');
}

function closeDetailsModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
}

// INITIALIZE AND AUTO-REFRESH SEATING (POLLING FOR REALTIME UPDATES)
document.addEventListener('DOMContentLoaded', () => {
  syncSeatingWithDatabase();

  // Poll database every 5 seconds to reflect changes from online or walk-in customers automatically
  setInterval(syncSeatingWithDatabase, 5000);
});