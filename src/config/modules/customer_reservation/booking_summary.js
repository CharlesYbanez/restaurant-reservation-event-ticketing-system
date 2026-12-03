  document.addEventListener('DOMContentLoaded', () => {
    // DOM Elements
    const guestCount = document.getElementById('guestCount');
    const reservationDate = document.getElementById('reservationDate');
    const timeSlots = document.querySelectorAll('input[name="timeSlot"]');
    const specialRequests = document.getElementById('specialRequests');

    const summaryParty = document.getElementById('summaryParty');
    const summaryDateTime = document.getElementById('summaryDateTime');
    const summaryNotes = document.getElementById('summaryNotes');
    const today = new Date();

    // 2. Format it to YYYY-MM-DD
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    const formattedToday = `${year}-${month}-${day}`;

    // 3. Set the min attribute of the date input to today's date
    reservationDate.setAttribute('min', formattedToday);




    // Helper to format date string nicely (e.g. 2026-10-03 -> Oct 3, 2026)
    function formatDate(dateStr) {
      if (!dateStr) return 'Not selected';
      const [year, month, day] = dateStr.split('-');
      const dateObj = new Date(year, month - 1, day);
      return dateObj.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });
    }

    // Update Summary Function
    function updateSummary() {
      // 1. Party Size
      if (summaryParty && guestCount) {
        summaryParty.textContent = guestCount.value;
      }

      // 2. Date & Time
      const selectedTime = document.querySelector('input[name="timeSlot"]:checked');
      const timeVal = selectedTime ? selectedTime.value : '7:00 PM';
      const dateVal = formatDate(reservationDate.value);
      
      if (summaryDateTime) {
        summaryDateTime.textContent = `${dateVal} @ ${timeVal}`;
      }

      // 3. Special Requests
      if (summaryNotes && specialRequests) {
        summaryNotes.textContent = specialRequests.value.trim() !== '' 
          ? `"${specialRequests.value.trim()}"` 
          : 'None';
      }
    }

    // Attach Event Listeners
    guestCount?.addEventListener('change', updateSummary);
    reservationDate?.addEventListener('change', updateSummary);
    specialRequests?.addEventListener('input', updateSummary);
    timeSlots.forEach(slot => slot.addEventListener('change', updateSummary));

    // Initial Run
    updateSummary();
  });
