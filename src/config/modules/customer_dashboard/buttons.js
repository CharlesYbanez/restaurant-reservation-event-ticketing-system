const makeReservationButton = document.getElementById('makeReservationButton');
const exploreEventsButton = document.getElementById('exploreEventsButton');
const manageReservationsButton = document.getElementById('manageReservationsButton');

makeReservationButton.addEventListener('click', () => {
    window.location.href = '../customer_reservation/customer_reservation.html';
});

exploreEventsButton.addEventListener('click', () => {
    window.location.href = '../customer_explore_events/customer_explore_events.html';
});

manageReservationsButton.addEventListener('click', () => {
    window.location.href = '../customer_manage_event/customer_manage_event.html';
});