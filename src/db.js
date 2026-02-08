const fs = require('fs');
const path = require('path');
const Datastore = require('nedb-promises');
const dayjs = require('dayjs');

const dataDir = process.env.VERCEL ? path.join('/tmp', 'bus-booking-data') : path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = {
  cities: Datastore.create({ filename: path.join(dataDir, 'cities.db'), autoload: true }),
  trips: Datastore.create({ filename: path.join(dataDir, 'trips.db'), autoload: true }),
  bookings: Datastore.create({ filename: path.join(dataDir, 'bookings.db'), autoload: true }),
  bookingSeats: Datastore.create({ filename: path.join(dataDir, 'booking_seats.db'), autoload: true }),
  specialBookings: Datastore.create({ filename: path.join(dataDir, 'special_bookings.db'), autoload: true })
};

// Indexes
(async () => {
  try {
    await db.bookingSeats.ensureIndex({ fieldName: 'key', unique: true });
    await db.bookings.ensureIndex({ fieldName: 'pnr', unique: true });
    await db.specialBookings.ensureIndex({ fieldName: 'createdAt' });
    await db.specialBookings.ensureIndex({ fieldName: 'status' });
  } catch (e) {
    // ignore on startup
  }
})();

async function seedSriLanka() {
  const cities = [
    { name: 'Colombo' },
    { name: 'Kandy' },
    { name: 'Galle' },
    { name: 'Jaffna' },
    { name: 'Anuradhapura' },
    { name: 'Negombo' },
    { name: 'Matara' },
    { name: 'Kurunegala' }
  ];
  const inserted = await db.cities.insert(cities);

  const all = await db.cities.find({});
  const byName = (n) => all.find(c => c.name === n)?._id;
  const today = dayjs().format('YYYY-MM-DD');
  const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD');

  const trips = [
    { from: 'Colombo', to: 'Kandy', date: today, departTime: '06:30', arriveTime: '09:30', price: 1500, busName: 'SuperLine AC', seatCount: 40 },
    { from: 'Colombo', to: 'Galle', date: today, departTime: '08:00', arriveTime: '10:30', price: 1200, busName: 'Express AC', seatCount: 44 },
    { from: 'Kandy', to: 'Colombo', date: today, departTime: '17:15', arriveTime: '20:15', price: 1500, busName: 'SuperLine AC', seatCount: 40 },
    { from: 'Colombo', to: 'Jaffna', date: today, departTime: '21:00', arriveTime: '05:30', price: 4200, busName: 'Sleeper Night', seatCount: 30 },
    { from: 'Galle', to: 'Matara', date: tomorrow, departTime: '09:00', arriveTime: '10:00', price: 500, busName: 'Local Express', seatCount: 36 },
    { from: 'Colombo', to: 'Anuradhapura', date: tomorrow, departTime: '07:00', arriveTime: '12:00', price: 2500, busName: 'Comfort Plus', seatCount: 40 },
    { from: 'Negombo', to: 'Kurunegala', date: tomorrow, departTime: '14:30', arriveTime: '16:00', price: 900, busName: 'AC Seater', seatCount: 32 }
  ].map(t => ({
    fromCityId: byName(t.from),
    toCityId: byName(t.to),
    date: t.date,
    departTime: t.departTime,
    arriveTime: t.arriveTime,
    price: t.price,
    busName: t.busName,
    seatCount: t.seatCount
  })).filter(t => t.fromCityId && t.toCityId);
  if (trips.length) await db.trips.insert(trips);
}

async function seedIfNeeded() {
  const cityCount = await db.cities.count({});
  const tripCount = await db.trips.count({});
  if (cityCount === 0 && tripCount === 0) {
    await seedSriLanka();
  }
}

module.exports = { db, seedIfNeeded, seedSriLanka };
