export type BookingStatus = "pending" | "approved" | "rejected" | "upcoming" | "done" | "cancelled" | "no_show";

export interface CustomerAccount {
  customer_id: number;
  auth_user_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string;
  updated_at: string;
}

export interface TableReservation {
  reservation_id: number;
  customer_id: number;
  reservation_date: string; // YYYY-MM-DD
  reservation_time: string; // PostgreSQL time, commonly HH:MM:SS
  guest_count: number;
  special_requests: string;
  status: BookingStatus;
  created_at: string;
  updated_at: string;
  confirmation_code: string | null;
  available_table_id: number | null;
  time_block?: "lunch" | "dinner";
  seating_area?: "alfresco" | "dine_inside";
  rejection_reason?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  no_show_at?: string | null;
  no_show_by?: string | null;
}

export interface RestaurantEvent {
  event_id: number;
  title: string;
  description: string;
  category: string;
  event_date: string;
  start_time: string;
  end_time: string;
  location: string;
  price: number;
  price_unit: "person" | "team" | "entry";
  max_tickets: number;
  tickets_sold: number;
  image_url?: string | null; // [CHANGE] Public Storage URL used by landing and customer event cards.
  status: BookingStatus;
  is_archived?: boolean;
  archived_at?: string | null;
  archived_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface EventRegistration {
  registration_id: number;
  event_id: number;
  customer_id: number;
  ticket_qty: number;
  ticket_type_id?: number | null;
  payment_status?: "unpaid" | "pending" | "paid" | "refunded";
  ticket?: { ticket_type: string } | null;
  total_price: number;
  status: BookingStatus;
  created_at: string;
  updated_at: string;
  confirmation_code: string | null;
  event?: RestaurantEvent;
}

export interface DashboardStats {
  upcomingReservationsCount: number;
  nextReservation: TableReservation | null;
  registeredEventsCount: number;
  nextEvent: EventRegistration | null;
}

export interface MyBookingRow {
  id: number;
  sourceId: number;
  source: "reservation" | "registration";
  name: string;
  subLabel: string;
  date: string;
  time: string;
  status: BookingStatus;
  type: "Reservation" | "Event";
  guestOrTicketCount: number;
  confirmationCode?: string | null;
  rejectionReason?: string | null;
  tableNumber?: string | null;
  timeBlock?: "lunch" | "dinner";
  seatingArea?: "alfresco" | "dine_inside";
  category?: string;
  location?: string;
  notes?: string;
  totalPrice?: number;
  paymentStatus?: "unpaid" | "pending" | "paid" | "refunded";
  eventId?: number;
  orderItems?: Array<{
    itemName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  orderTotal?: number;
  reservationFee?: number;
  balanceDue?: number;
}

export type SauceCategory = string;

export interface MenuItem {
  id: number;
  name: string;
  category: SauceCategory;
  description: string;
  price: number | null;
  image: string;
  alt: string;
  is_available?: boolean;
}