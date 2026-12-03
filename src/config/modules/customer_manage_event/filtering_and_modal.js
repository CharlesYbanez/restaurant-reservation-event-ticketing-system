
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tableRows = document.querySelectorAll('.table-row');
    const searchInput = document.getElementById('searchInput');

    // Filter by Tab
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        tabBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        const filter = btn.getAttribute('data-filter');
        filterRows(filter, searchInput.value.toLowerCase());
      });
    });

    // Search Input Listener
    searchInput.addEventListener('input', (e) => {
      const activeTab = document.querySelector('.tab-btn.active').getAttribute('data-filter');
      filterRows(activeTab, e.target.value.toLowerCase());
    });

    function filterRows(tabFilter, query) {
      tableRows.forEach(row => {
        const rowStatus = row.getAttribute('data-status');
        const eventName = row.querySelector('.event-name').textContent.toLowerCase();
        
        const matchesTab = (tabFilter === 'all' || rowStatus === tabFilter);
        const matchesSearch = eventName.includes(query);

        if (matchesTab && matchesSearch) {
          row.style.display = '';
        } else {
          row.style.display = 'none';
        }
      });
    }

    // Modal logic
    function openModal(title, date, time, status, party) {
      document.getElementById('modalTitle').textContent = title;
      document.getElementById('modalDate').textContent = date;
      document.getElementById('modalTime').textContent = time;
      document.getElementById('modalStatus').textContent = status;
      document.getElementById('modalParty').textContent = party;
      
      document.getElementById('detailsModal').classList.add('active');
    }

    function closeModal() {
      document.getElementById('detailsModal').classList.remove('active');
    }
