<div align="center">

<img src="public/forkful-logo.svg" alt="Forkful logo" width="96" />

# Restaurant Reservation with Event Registration and Ticketing System

**A web-based reservation, event registration and ticketing platform for _Forkful Pasta Bar_.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white)
![Bootstrap](https://img.shields.io/badge/Bootstrap_5-7952B3?logo=bootstrap&logoColor=white)
![Status](https://img.shields.io/badge/status-in_development-orange)

</div>

---

## Table of Contents

- [About the Project](#about-the-project)
- [Design Files](#design-files)
- [Key Features](#key-features)
- [User Roles](#user-roles)
- [Tech Stack](#tech-stack)
- [System Architecture](#system-architecture)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Supabase Setup](#supabase-setup)
- [Application Pages](#application-pages)
- [Security Notes](#security-notes)
- [Known Limitations](#known-limitations)
- [Team](#team)
- [Acknowledgements](#acknowledgements)

---

## About the Project

Many restaurants still take reservations by phone or social media messages and sell event slots manually, which leads to double bookings, missed messages and no clear record of who paid for what.

This system gives **Forkful Pasta Bar** one place to:

1. **Reserve tables online** by date, lunch/dinner block, seating area and party size, with real-time table availability.
2. **Register for and buy tickets to restaurant events** such as tastings, workshops and special dinners.
3. **Manage everything behind the scenes**: staff review reservations, run the seating chart, and admins manage events, tickets, content, employees and reports.

> The app is a static front end (Vite + TypeScript) that talks directly to a **Supabase** backend (Postgres, Auth, Storage, RPC functions and Edge Functions).

---

## Design Files

| Fidelity | Tool | Link |
| --- | --- | --- |
| **High fidelity** | Figma | [View the high-fidelity design](https://www.figma.com/design/kEXKlLacKcLe1hMTHVd9R4) |
| **Low fidelity** | Balsamiq | [View the low-fidelity wireframes](https://balsamiq.cloud/sw66130/pjyc54v/rE825) |

---

## Key Features

### Customer

- **Account registration** with Philippine mobile number validation and **SMS OTP verification** (iProgSMS)
- Email and password login, password reset, and account management (including OTP-verified phone number changes)
- **Table reservation calendar** showing per-day availability (available, limited, fully booked, closed)
- Choose **lunch or dinner** time blocks, **alfresco or dine-inside** seating, guest count and special requests
- **Reservation fee / downpayment** through a simulated GCash or Maya checkout
- Optional **menu pre-order** attached to a reservation
- **Explore events**, filter and view details, then register for **paid or free events**
- Multiple **ticket types** per event, with unique confirmation and ticket codes
- Cancel a registration or a pending reservation request
- Personal **dashboard** with upcoming reservations, registered events and booking history
- **Email notifications** for reservation and event updates
- Public **review page** for sharing dining experiences

### Staff

- Separate **employee login** using an employee code
- **Reservation approval queue**: approve or reject requests with a reason
- **Reservation records and request logs**
- Interactive **seating chart** showing each table as available, reserved, occupied or closed
- Mark guests as seated or **no-show**
- Staff dashboard and profile

### Admin / Superadmin

- **Dashboard analytics** (reservations, registrations, revenue)
- **Event management**: create, edit, archive, upload event images, cancel with **automatic refunds**
- **Ticket management** per event (ticket types, quantities, sales)
- **Employee and role management** (create employees, assign roles, activate or deactivate accounts)
- **Content management** for landing page hero media, menu categories and items, and customer reviews
- **Reports and analytics** with charts and **Excel / CSV exports** (payments, activity)
- **Activity log** (audit trail) of employee actions
- Closed-date management for the reservation calendar

### System-wide

- Role-based access control enforced in the database and Edge Functions
- **30-minute idle timeout** with a 1-minute warning before automatic sign-out
- Back/forward cache protection on staff and admin pages after logout
- Skeleton loading states and toast / confirm modal UI components

---

## User Roles

| Role | Access |
| --- | --- |
| **Customer** | Reserve tables, register for events, manage own bookings and account |
| **Staff** | Review reservation requests, view records and logs, operate the seating chart |
| **Admin** | Everything Staff can do, plus events, tickets, content, reports and activity log |
| **Superadmin** | Everything Admin can do, plus employee and role management |

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Front end | HTML, CSS, TypeScript / JavaScript (no framework), Bootstrap 5, Chart.js |
| Build tool | Vite 8, TypeScript 6 |
| Backend | Supabase: Postgres, Auth, Storage, RPC (SQL functions), Edge Functions (Deno) |
| Email | Nodemailer over Gmail SMTP (`send-email` Edge Function) |
| SMS / OTP | iProgSMS API (`customer-registration` Edge Function) |
| Reports | Chart.js, ExcelJS |

---

## System Architecture

```text
┌──────────────────────────┐
│  Browser (Vite + TS app) │
│  Customer / Staff / Admin│
└────────────┬─────────────┘
             │  supabase-js
             ▼
┌──────────────────────────────────────────────────────┐
│                     Supabase                         │
│  ┌───────────┐ ┌───────────┐ ┌─────────┐ ┌─────────┐ │
│  │ Auth      │ │ Postgres  │ │ Storage │ │ Edge    │ │
│  │ (JWT)     │ │ tables +  │ │ event-  │ │Functions│ │
│  │           │ │ RPC funcs │ │ images  │ │ (Deno)  │ │
│  └───────────┘ └───────────┘ └─────────┘ └────┬────┘ │
└───────────────────────────────────────────────┼──────┘
                                                │
                       ┌────────────────────────┼───────────────┐
                       ▼                        ▼               ▼
                 Gmail SMTP               iProgSMS          (Mock payments
                 (email notices)          (OTP codes)        handled in SQL)
```

Business rules such as table availability, ticket counts, refunds and role checks live in **Postgres RPC functions** so the database remains the source of truth. The front end calls them through `supabase.rpc(...)`.

### Edge Functions

| Function | Purpose | JWT verification |
| --- | --- | --- |
| `customer-registration` | OTP-verified customer sign-up and phone number changes via iProgSMS | Off (public sign-up flow) |
| `employee-admin` | Create and manage employees, roles and admin actions; writes to the audit log | Off (function verifies the caller's JWT itself; first-time bootstrap uses `BOOTSTRAP_SECRET`) |
| `send-email` | Sends reservation and event emails (`RESERVATION_PENDING`, `RESERVATION_APPROVED`, `RESERVATION_REJECTED`, `EVENT_REGISTERED`, `EVENT_CANCELLED`) | On |

---

## Project Structure

```text
.
├── index.html
├── package.json
├── tsconfig.json
├── .env.example                 # Template for local environment variables
├── public/                      # Static assets (logos, review page, QR image)
│   └── review/                  # Public "Share Your Experience" page
├── src/
│   ├── supabase.ts              # Supabase client
│   ├── services/                # Data-access layer (calls Supabase tables + RPCs)
│   │   ├── reservationService.ts
│   │   ├── reservationWorkflowService.ts
│   │   ├── reservationOrderService.ts
│   │   ├── eventService.ts
│   │   ├── bookingService.ts
│   │   ├── customerService.ts
│   │   ├── menuService.ts
│   │   ├── mockPaymentService.ts
│   │   ├── emailService.ts
│   │   ├── result.ts            # Shared { data, error } result helper
│   │   └── types.ts
│   └── config/modules/          # One folder per page (html + ts/js + css)
│       ├── landing_page/  menu/  login/  registration/
│       ├── customer_dashboard/  customer_reservation/  reservation_calendar/
│       ├── customer_explore_events/  customer_manage_event/  customer_manage_account/
│       ├── staff_login/  staff_dashboard/  staff_reservation_approvals/
│       ├── staff_reservation_records/  staff_reservation_logs/
│       ├── staff_seating_chart/  staff_profile/
│       ├── admin_dashboard/  admin_reservation_approvals/  admin_manage_event/
│       ├── admin_manage_tickets/  admin_manage_employees/  admin_manage_role/
│       ├── admin_manage_content/  admin_reports/  admin_activity_log/  admin_profile/
│       └── shared/              # Session guards, idle timeout, UI helpers, shared CSS
└── supabase/
    ├── config.toml              # Per-function JWT settings
    └── functions/
        ├── customer-registration/
        ├── employee-admin/
        ├── send-email/
        └── _shared/phMobilePrefixes.ts
```

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) 20.19 or newer and npm
- A [Supabase](https://supabase.com/) project
- [Supabase CLI](https://supabase.com/docs/guides/cli) (to deploy Edge Functions)

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/<your-username>/restaurant-reservation-event-ticketing-system.git
cd restaurant-reservation-event-ticketing-system

# 2. Install dependencies
npm install

# 3. Create your local environment file
cp .env.example .env.local
# then edit .env.local with your Supabase URL and publishable key

# 4. Start the dev server
npm run dev
```

Vite will print a local URL (usually `http://localhost:5173`). Because every page is its own HTML file, open the page you want directly:

| Page | Dev URL path |
| --- | --- |
| Landing page | `/src/config/modules/landing_page/landing_page.html` |
| Customer login | `/src/config/modules/login/login.html` |
| Customer registration | `/src/config/modules/registration/registration.html` |
| Employee login | `/src/config/modules/staff_login/staff_login.html` |

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Type-check with `tsc`, then create a production build in `dist/` |
| `npm run preview` | Preview the production build locally |

---

## Environment Variables

### Front end (`.env.local`)

| Variable | Description |
| --- | --- |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Your Supabase publishable (anon) key |

### Edge Function secrets

Set these with `supabase secrets set NAME=value` or in the Supabase dashboard. `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically in the hosted Supabase environment.

| Secret | Used by | Description |
| --- | --- | --- |
| `BOOTSTRAP_SECRET` | `employee-admin` | One-time secret used to create the very first Superadmin. Rotate or remove after setup |
| `GMAIL_USER` | `send-email` | Gmail address used to send notifications |
| `GMAIL_APP_PASSWORD` | `send-email` | Gmail **App Password** (not your normal password) |
| `MAIL_FROM_NAME` | `send-email` | Sender display name (defaults to `Forkful`) |
| `IPROG_API_TOKEN` | `customer-registration` | iProgSMS API token for sending and verifying OTPs |

> **Never commit real keys.** `.env.local` is already in `.gitignore`. The service role key must only ever exist inside Edge Functions, never in browser code.

---

## Supabase Setup

1. **Create a Supabase project** and copy its URL and publishable key into `.env.local`.
2. **Create the database schema.** The app expects the objects listed below. See [Database Objects](#database-objects-expected-by-the-app).
3. **Create a Storage bucket** named `event-images` (public read) for event posters.
4. **Link and deploy the Edge Functions**:

   ```bash
   supabase login
   supabase link --project-ref <your-project-ref>

   supabase secrets set BOOTSTRAP_SECRET=... GMAIL_USER=... GMAIL_APP_PASSWORD=... \
     MAIL_FROM_NAME="Forkful" IPROG_API_TOKEN=...

   supabase functions deploy customer-registration
   supabase functions deploy employee-admin
   supabase functions deploy send-email
   ```

5. **Bootstrap the first Superadmin** by calling `employee-admin` once with your `BOOTSTRAP_SECRET`, then rotate that secret.
6. Sign in through the employee login page and create the rest of the staff from **Employee Management**.

### Database Objects Expected by the App

**Tables**

`customeraccountdb`, `employeedb`, `roledb`, `staffdb`, `tablereservationdb`, `available_tables`, `closed_dates`, `reservation_orders`, `reservation_order_items`, `reservation_staff_access`, `reservation_action_log`, `restauranteventsdb`, `restauranteventticketsdb`, `ticketsdb`, `eventregistrationdb`, `payments`, `menu_categories`, `menu_items`, `hero_media`, `landing_reviews`, `customer_reviews`, `activitylogdb`, `customer_registration_pending`, `customer_phone_change_pending`

**RPC functions**

`create_reservation`, `get_available_tables`, `get_reservation_time_slots`, `get_reservation_slot_availability`, `get_reservation_block_availability`, `get_reservation_calendar_availability`, `get_reservation_downpayment`, `review_reservation_request`, `cancel_pending_reservation_request`, `attach_reservation_preorder`, `register_for_event`, `register_for_free_event`, `cancel_event_registration`, `admin_cancel_event_with_refunds`, `create_mock_reservation_payment`, `create_mock_event_payment`, `complete_mock_payment`, `cancel_mock_payment`, `current_employee_role`, `next_employee_code`, `is_customer_email_registered`, `complete_customer_phone_change`, `claim_forkful_email`, `finish_forkful_email`, `admin_dashboard_analytics`, `admin_search_activity_logs`

> The SQL schema and migrations are not yet part of this repository. Export them from your Supabase project with `supabase db dump --schema public > supabase/schema.sql` (or `supabase db pull`) and commit the result so others can recreate the database.

---

## Application Pages

<details>
<summary><b>Public</b></summary>

| Module | Description |
| --- | --- |
| `landing_page` | Home page with hero media, about, menu preview and events |
| `menu` | Full pasta menu with categories |
| `login` | Customer login |
| `registration` | Customer sign-up with SMS OTP |
| `public/review` | Customer review submission page |

</details>

<details>
<summary><b>Customer</b></summary>

| Module | Description |
| --- | --- |
| `customer_dashboard` | Overview of upcoming reservations and events |
| `reservation_calendar` | Pick a date and time block based on live availability |
| `customer_reservation` | Reservation form, payment and optional pre-order |
| `customer_explore_events` | Browse and register for events |
| `customer_manage_event` | View and cancel event registrations and tickets |
| `customer_manage_account` | Profile, password and phone number changes |

</details>

<details>
<summary><b>Staff</b></summary>

| Module | Description |
| --- | --- |
| `staff_login` | Employee code login |
| `staff_dashboard` | Daily overview |
| `staff_reservation_approvals` | Approve or reject pending reservations |
| `staff_reservation_records` | Searchable reservation history |
| `staff_reservation_logs` | Reservation request logs |
| `staff_seating_chart` | Live table status and seating |
| `staff_profile` | Staff profile |

</details>

<details>
<summary><b>Admin</b></summary>

| Module | Description |
| --- | --- |
| `admin_dashboard` | Analytics overview |
| `admin_reservation_approvals` | Reservation review across the restaurant |
| `admin_manage_event` | Create and manage events |
| `admin_manage_tickets` | Ticket types, quantities and registrations |
| `admin_manage_employees` | Employee accounts |
| `admin_manage_role` | Role assignment |
| `admin_manage_content` | Landing page, menu and review content |
| `admin_reports` | Charts and Excel / CSV exports |
| `admin_activity_log` | Audit trail |
| `admin_profile` | Admin profile |

</details>

---

## Security Notes

- Secrets (`SUPABASE_SERVICE_ROLE_KEY`, `BOOTSTRAP_SECRET`, `GMAIL_APP_PASSWORD`, `IPROG_API_TOKEN`) are only read inside Edge Functions.
- OTPs and the iProgSMS token are never sent to the browser. Registration passwords are not stored in the pending-registration table.
- `employee-admin` re-validates the caller's JWT and role on every request.
- Staff and admin pages check the session and role on load, and clear cached pages after logout.
- Idle sessions are signed out automatically after 30 minutes.
- **Before going live:** restrict the `Access-Control-Allow-Origin: *` CORS headers in the Edge Functions to your deployed origin, enable and review Row Level Security on every table, and rotate `BOOTSTRAP_SECRET`.

---

## Known Limitations

- **Payments are simulated.** GCash and Maya checkouts run through `create_mock_*_payment` SQL functions and do not move real money. A real gateway integration is needed for production.
- **Database schema not bundled** yet (see [Supabase Setup](#supabase-setup)).
- **Production build needs finishing.** The root `index.html` and `src/main.ts` are still the starter to-do demo, and there is no `vite.config` listing the per-page HTML entry points. `npm run dev` works for every page, but a full multi-page production build requires adding them to `build.rollupOptions.input`.
- `npm run build` currently fails the strict TypeScript check because of a few unused variables (`noUnusedLocals`), for example in `staffSession.ts`, `staff_dashboard.ts`, `staff_profile.ts` and `staff_seating_chart.ts`.
- `admin_manage_role.js` still contains placeholder sample data from the early wireframe and should be wired fully to Supabase.

---

## Team

| Name | Role |
| --- | --- |
| _Your Name_ | _Role, e.g. Project Lead / Full-stack Developer_ |
| _Teammate Name_ | _Role_ |
| _Teammate Name_ | _Role_ |

**Adviser / Instructor:** _Name_ &nbsp;|&nbsp; **Institution:** _School or organization_

---

## Acknowledgements

- [Supabase](https://supabase.com/) for the backend platform
- [Vite](https://vitejs.dev/) and [TypeScript](https://www.typescriptlang.org/)
- [Bootstrap](https://getbootstrap.com/) and [Chart.js](https://www.chartjs.org/)
- [ExcelJS](https://github.com/exceljs/exceljs) for spreadsheet exports
- [iProgSMS](https://www.iprogsms.com/) for OTP delivery
- Food photography on the landing page is loaded from [Unsplash](https://unsplash.com/)

---

<div align="center">

_Built for Forkful Pasta Bar - The Poetry of Pasta_ 🍝

</div>
