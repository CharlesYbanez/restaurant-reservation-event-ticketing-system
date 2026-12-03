import { setLoadedText } from "../shared/skeleton.ts";
import { requireSession, getCurrentCustomer } from "../../../services/customerService";
import { getDashboardStats } from "../../../services/bookingService";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
const fmt = (date: string, time: string) => {
  const d = new Date(`${date}T00:00:00`).toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" });
  const t = new Date(`2000-01-01T${time.slice(0, 8)}`).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  return `${d} @ ${t}`;
};

async function init() {
  const session = await requireSession();
  if (!session.data) return;

  const [customer, stats] = await Promise.all([getCurrentCustomer(), getDashboardStats()]);
  if (customer.data) {
    setLoadedText(byId<HTMLElement>("userTitle"), `${customer.data.first_name || "Welcome"}!`);
  } else {
    setLoadedText(byId<HTMLElement>("userTitle"), "Welcome!");
  }
  if (stats.error || !stats.data) {
    console.error(stats.error ?? "Dashboard data was not returned.");
    document.querySelectorAll<HTMLElement>(".stat-card .stat-value, .stat-card .date-chip .value").forEach(el => setLoadedText(el, "Unavailable"));
    return;
  }

  const statValues = document.querySelectorAll<HTMLElement>(".stat-card .stat-value");
  const statNext = document.querySelectorAll<HTMLElement>(".stat-card .date-chip .value");
  if (statValues[0]) setLoadedText(statValues[0], String(stats.data.upcomingReservationsCount));
  if (statValues[1]) setLoadedText(statValues[1], String(stats.data.registeredEventsCount));
  if (statNext[0]) setLoadedText(statNext[0], stats.data.nextReservation
    ? fmt(stats.data.nextReservation.reservation_date, stats.data.nextReservation.reservation_time)
    : "No upcoming reservations");
  if (statNext[1]) setLoadedText(statNext[1], stats.data.nextEvent?.event
    ? fmt(stats.data.nextEvent.event.event_date, stats.data.nextEvent.event.start_time)
    : "No upcoming registered events");
}
void init();
