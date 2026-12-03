/**
 * FORKFUL DASHBOARD APPLICATION LOGIC
 */

// 1. MOCK DATABASE DATA (Fallback if database connection is blank/unconfigured)
const mockBookingsData = [
  { id: 101, time: "18:00", size: 6, status: "Arrived" },
  { id: 102, time: "19:30", size: 4, status: "Waiting" },
  { id: 103, time: "20:15", size: 2, status: "Waiting" },
  { id: 104, time: "21:00", size: 8, status: "Delayed" },
  { id: 105, time: "19:00", size: 4, status: "Arrived" }
];

// 2. DATABASE CONNECTION HELPER (Blank / Template connection setup)
async function fetchBookingsFromDatabase() {
  return new Promise((resolve) => {
    setTimeout(() => resolve(mockBookingsData), 200);
  });
}

// 3. RENDER BOOKINGS TABLE DATA
async function loadDashboardData() {
  const tableBody = document.getElementById('bookings-table-body');
  if (!tableBody) return;

  tableBody.innerHTML = `<tr><td colspan="3" style="text-align:center;">Loading database records...</td></tr>`;

  const bookings = await fetchBookingsFromDatabase();
  
  tableBody.innerHTML = '';

  if (!bookings || bookings.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="3" style="text-align:center;">No bookings found in database.</td></tr>`;
    return;
  }

  bookings.forEach(item => {
    const row = document.createElement('tr');
    
    let statusClass = 'status-arrived';
    const normalizedStatus = (item.status || '').toLowerCase();
    if (normalizedStatus === 'waiting') statusClass = 'status-waiting';
    if (normalizedStatus === 'delayed') statusClass = 'status-delayed';

    row.innerHTML = `
      <td><strong>${item.time}</strong></td>
      <td>${item.size}</td>
      <td><span class="status-badge ${statusClass}">${item.status}</span></td>
    `;
    
    tableBody.appendChild(row);
  });
}

// INITIALIZATION ON PAGE LOAD
document.addEventListener('DOMContentLoaded', () => {
  loadDashboardData();
});