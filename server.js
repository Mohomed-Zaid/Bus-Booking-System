require('dotenv').config();
const express = require('express');
const path = require('path');
const dayjs = require('dayjs');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const csurf = require('csurf');
const { db, seedIfNeeded, seedSriLanka } = require('./src/db');
const http = require('http');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// helpers available in views
app.locals.formatCurrency = (n) => new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR' }).format(n || 0);
app.locals.formatDate = (d) => dayjs(d).format('D MMM YYYY');
app.locals.formatTime = (t) => t; // already HH:mm

// sessions + csrf
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev_secret_change',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false }
}));
app.use(csurf());
app.use((req, res, next) => {
  try { res.locals.csrfToken = req.csrfToken(); } catch (_) { res.locals.csrfToken = ''; }
  res.locals.currentUser = req.session?.user || null;
  next();
});

// admin auth
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
let ADMIN_PASS_HASH = process.env.ADMIN_PASS_HASH || '';
if (!ADMIN_PASS_HASH && process.env.ADMIN_PASSWORD) {
  try { ADMIN_PASS_HASH = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10); } catch (_) {}
}
if (!ADMIN_PASS_HASH) {
  // development fallback
  ADMIN_PASS_HASH = bcrypt.hashSync('admin123', 10);
}
function ensureAdmin(req, res, next) {
  if (req.session && req.session.user === ADMIN_USER) return next();
  return res.redirect('/admin/login');
}

// Routes
app.get('/', async (req, res) => {
  const cities = await db.cities.find({}).sort({ name: 1 });
  res.render('index', { title: 'Bus Booking', cities });
});

app.get('/special-booking', (req, res) => {
  res.render('special_booking', { title: 'Special Booking' });
});

app.post('/special-booking', async (req, res) => {
  try {
    const {
      eventType,
      eventDate,
      pickupTime,
      pickupLocation,
      dropLocation,
      passengerCount,
      busCount,
      roundTrip,
      busType,
      budgetLkr,
      returnTime,
      stops,
      notes,
      name,
      phone,
      email
    } = req.body;

    if (!eventType || !eventDate || !pickupTime || !pickupLocation || !dropLocation || !passengerCount || !busType || !name || !phone) {
      return res.status(400).render('special_booking', { title: 'Special Booking' });
    }

    const isRoundTrip = String(roundTrip || 'NO').toUpperCase() === 'YES';
    if (isRoundTrip && !returnTime) {
      return res.status(400).render('special_booking', { title: 'Special Booking' });
    }

    const request = await db.specialBookings.insert({
      eventType: String(eventType),
      eventDate: String(eventDate),
      pickupTime: String(pickupTime),
      pickupLocation: String(pickupLocation),
      dropLocation: String(dropLocation),
      passengerCount: Number(passengerCount),
      busCount: busCount ? Number(busCount) : 1,
      roundTrip: isRoundTrip ? 'YES' : 'NO',
      returnTime: isRoundTrip ? String(returnTime) : '',
      busType: String(busType),
      budgetLkr: budgetLkr ? Number(budgetLkr) : null,
      stops: stops ? String(stops) : '',
      notes: notes ? String(notes) : '',
      name: String(name),
      phone: String(phone),
      email: email ? String(email) : '',
      status: 'NEW',
      createdAt: new Date().toISOString()
    });

    res.render('special_booking_success', { title: 'Request Received', request });
  } catch (err) {
    console.error(err);
    res.status(500).send('Failed to submit special booking request.');
  }
});

app.get('/search', async (req, res) => {
  const { from, to, date } = req.query;
  if (!from || !to || !date) return res.redirect('/');

  const [fromCity, toCity] = await Promise.all([
    db.cities.findOne({ _id: from }),
    db.cities.findOne({ _id: to })
  ]);

  const trips = await db.trips.find({ fromCityId: from, toCityId: to, date }).sort({ departTime: 1 });
  res.render('search_results', { title: 'Search Results', trips, fromCity, toCity, date });
});

app.get('/trip/:id/seats', async (req, res) => {
  const trip = await db.trips.findOne({ _id: req.params.id });
  if (!trip) return res.redirect('/');
  const booked = await db.bookingSeats.find({ tripId: trip._id });
  const bookedSet = new Set(booked.map(s => String(s.seatNumber)));
  const seats = Array.from({ length: trip.seatCount }, (_, i) => ({
    number: i + 1,
    occupied: bookedSet.has(String(i + 1))
  }));
  res.render('seat_selection', { title: 'Select Seats', trip, seats });
});

app.get('/checkout', async (req, res) => {
  const { tripId } = req.query;
  let { seats } = req.query;
  if (!tripId) return res.redirect('/');
  if (!seats) return res.redirect(`/trip/${tripId}/seats`);
  if (!Array.isArray(seats)) seats = String(seats).split(',');
  seats = seats.map(s => parseInt(s, 10)).filter(n => Number.isInteger(n));
  seats = Array.from(new Set(seats));

  const trip = await db.trips.findOne({ _id: tripId });
  if (!trip) return res.redirect('/');

  // verify still available
  const conflicts = await db.bookingSeats.find({ tripId, seatNumber: { $in: seats } });
  if (conflicts.length > 0) {
    return res.render('checkout', { title: 'Checkout', trip, seats: [], unavailable: conflicts.map(c => c.seatNumber), total: 0 });
  }

  const total = seats.length * trip.price;
  res.render('checkout', { title: 'Checkout', trip, seats, unavailable: [], total });
});

function randomPNR(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

app.post('/book', async (req, res) => {
  try {
    const { tripId, name, phone, email } = req.body;
    let seats = req.body.seats;
    if (!Array.isArray(seats)) seats = String(seats || '').split(',');
    seats = seats.map(s => parseInt(s, 10)).filter(n => Number.isInteger(n));
    seats = Array.from(new Set(seats));

    const trip = await db.trips.findOne({ _id: tripId });
    if (!trip || seats.length === 0) return res.redirect('/');

    // ensure seats still free
    const conflicts = await db.bookingSeats.find({ tripId, seatNumber: { $in: seats } });
    if (conflicts.length > 0) {
      return res.status(409).render('checkout', { title: 'Checkout', trip, seats: [], unavailable: conflicts.map(c => c.seatNumber), total: 0 });
    }

    // create booking with retry on PNR collision
    let booking;
    for (let i = 0; i < 5; i++) {
      const pnr = randomPNR();
      try {
        booking = await db.bookings.insert({
          tripId,
          name,
          phone,
          email,
          seats,
          totalAmount: seats.length * trip.price,
          pnr,
          status: 'CONFIRMED',
          bookedAt: new Date().toISOString()
        });
        break;
      } catch (e) {
        if (e && e.errorType === 'uniqueViolated') continue; else throw e;
      }
    }
    if (!booking) throw new Error('Failed to create booking');

    try {
      for (const seatNumber of seats) {
        await db.bookingSeats.insert({
          tripId,
          seatNumber,
          bookingId: booking._id,
          key: `${tripId}:${seatNumber}`
        });
      }
    } catch (e) {
      // rollback
      await db.bookingSeats.remove({ bookingId: booking._id }, { multi: true });
      await db.bookings.remove({ _id: booking._id }, {});
      if (e && e.errorType === 'uniqueViolated') {
        return res.status(409).render('checkout', { title: 'Checkout', trip, seats: [], unavailable: ['Some selected seats just got booked. Please reselect.'], total: 0 });
      }
      throw e;
    }

    res.redirect(`/booking/${booking.pnr}`);
  } catch (err) {
    console.error(err);
    res.status(500).send('An error occurred while processing your booking.');
  }
});

app.get('/booking/:pnr', async (req, res) => {
  const booking = await db.bookings.findOne({ pnr: req.params.pnr });
  if (!booking) return res.status(404).send('Booking not found');
  const trip = await db.trips.findOne({ _id: booking.tripId });
  res.render('booking_view', { title: `Booking ${booking.pnr}`, booking, trip });
});

// Admin (no auth for MVP)
app.get('/admin/login', (req, res) => {
  res.render('admin/login', { title: 'Admin Login', error: null });
});

app.post('/admin/login', async (req, res) => {
  const { username, password } = req.body;
  const okUser = username === ADMIN_USER;
  const okPass = password ? await bcrypt.compare(password, ADMIN_PASS_HASH) : false;
  if (okUser && okPass) {
    req.session.user = ADMIN_USER;
    return res.redirect('/admin');
  }
  return res.status(401).render('admin/login', { title: 'Admin Login', error: 'Invalid username or password' });
});

app.post('/admin/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

app.get('/admin', ensureAdmin, async (req, res) => {
  const [tripCount, bookingCount] = await Promise.all([
    db.trips.count({}),
    db.bookings.count({})
  ]);
  res.render('admin/index', { title: 'Admin Dashboard', tripCount, bookingCount });
});

app.get('/admin/trips', ensureAdmin, async (req, res) => {
  const [cities, trips] = await Promise.all([
    db.cities.find({}).sort({ name: 1 }),
    db.trips.find({}).sort({ date: 1, departTime: 1 })
  ]);
  res.render('admin/trips', { title: 'Manage Trips', cities, trips });
});

app.post('/admin/trips', ensureAdmin, async (req, res) => {
  const { fromCityId, toCityId, date, departTime, arriveTime, price, busName, seatCount } = req.body;
  try {
    await db.trips.insert({ fromCityId, toCityId, date, departTime, arriveTime, price: Number(price), busName, seatCount: Number(seatCount) });
    res.redirect('/admin/trips');
  } catch (e) {
    console.error(e);
    res.status(500).send('Failed to create trip');
  }
});

app.get('/admin/bookings', ensureAdmin, async (req, res) => {
  const bookings = await db.bookings.find({}).sort({ bookedAt: -1 });
  // attach trip for display
  const tripMap = new Map();
  for (const b of bookings) {
    if (!tripMap.has(b.tripId)) tripMap.set(b.tripId, await db.trips.findOne({ _id: b.tripId }));
  }
  res.render('admin/bookings', { title: 'All Bookings', bookings, tripMap });
});

app.get('/admin/special-bookings', ensureAdmin, async (req, res) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : 'ALL';
  const q = req.query.q ? String(req.query.q).trim() : '';
  const allowed = new Set(['ALL', 'NEW', 'CONTACTED', 'CONFIRMED', 'CLOSED']);
  const activeStatus = allowed.has(status) ? status : 'ALL';

  const filter = {};
  if (activeStatus !== 'ALL') filter.status = activeStatus;
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [
      { name: rx },
      { phone: rx },
      { email: rx },
      { pickupLocation: rx },
      { dropLocation: rx },
      { eventType: rx }
    ];
  }

  const [requests, totalCount, newCount, contactedCount, confirmedCount, closedCount] = await Promise.all([
    db.specialBookings.find(filter).sort({ createdAt: -1 }),
    db.specialBookings.count({}),
    db.specialBookings.count({ status: 'NEW' }),
    db.specialBookings.count({ status: 'CONTACTED' }),
    db.specialBookings.count({ status: 'CONFIRMED' }),
    db.specialBookings.count({ status: 'CLOSED' })
  ]);

  res.render('admin/special_bookings', {
    title: 'Special Booking Requests',
    requests,
    activeStatus,
    q,
    counts: {
      ALL: totalCount,
      NEW: newCount,
      CONTACTED: contactedCount,
      CONFIRMED: confirmedCount,
      CLOSED: closedCount
    }
  });
});

app.post('/admin/special-bookings/:id/status', ensureAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    const allowed = new Set(['NEW', 'CONTACTED', 'CONFIRMED', 'CLOSED']);
    if (!allowed.has(String(status))) return res.status(400).send('Invalid status');
    await db.specialBookings.update({ _id: req.params.id }, { $set: { status: String(status), updatedAt: new Date().toISOString() } });
    res.redirect('/admin/special-bookings');
  } catch (e) {
    console.error(e);
    res.status(500).send('Failed to update status');
  }
});

app.post('/admin/reset-lk', ensureAdmin, async (req, res) => {
  try {
    await db.cities.remove({}, { multi: true });
    await db.trips.remove({}, { multi: true });
    await db.bookings.remove({}, { multi: true });
    await db.bookingSeats.remove({}, { multi: true });
    await seedSriLanka();
    res.redirect('/admin');
  } catch (e) {
    console.error(e);
    res.status(500).send('Failed to reset');
  }
});

function listenOnPort(port) {
  const server = http.createServer(app);
  return new Promise((resolve, reject) => {
    server.listen(port, () => resolve({ server, port }));
    server.on('error', (err) => reject(err));
  });
}

async function start() {
  await seedIfNeeded();
  const base = parseInt(process.env.PORT, 10) || 3000;
  for (let i = 0; i < 10; i++) {
    try {
      const { port } = await listenOnPort(base + i);
      console.log(`Bus Booking app running on http://localhost:${port}`);
      return;
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        console.log(`Port ${base + i} in use, trying ${base + i + 1}...`);
        continue;
      }
      console.error('Failed to start server:', err);
      process.exit(1);
    }
  }
  console.error('No available port found.');
  process.exit(1);
}

module.exports = app;

if (require.main === module) {
  start();
}
