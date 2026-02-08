# Bus Booking System (MVP)

A simple bus ticket booking website built with Express, EJS, and NeDB (file-based DB). Includes search, seat selection, booking with conflict prevention, confirmation, and a minimal admin dashboard.

## Features
- Search trips by route and date
- Seat map with live total calculation
- Booking with unique PNR and double-booking prevention
- Booking details page
- Admin: create trips, list trips, list bookings

## Prerequisites
- Node.js 16+ recommended

## Setup
```bash
npm install
npm run dev # starts with nodemon on http://localhost:3000
# or
npm start    # starts with node
```
The database files are stored under `data/` and will be created/seeded on first run.

## Notes
- This MVP uses NeDB (embedded) for easy local setup; not intended for high concurrency.
- No authentication is implemented for the admin area.
