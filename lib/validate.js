'use strict';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const NUMBER_RE = /^[A-Za-z0-9-]{1,10}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATUSES = ['available', 'delayed', 'unavailable'];
const BUS_TYPES = ['Non-AC', 'AC'];

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const toMinutes = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validate and normalise a bus route.
 * Returns { errors: string[], value?: object }. `value` only has the fields we store.
 */
function validateRoute(input) {
  if (!isPlainObject(input)) return { errors: ['Request body must be a JSON object.'] };
  const errors = [];

  const number = text(input.number);
  if (!NUMBER_RE.test(number)) {
    errors.push('Route number is required (1-10 letters, digits or dashes, e.g. R1).');
  }

  const origin = text(input.origin);
  const destination = text(input.destination);
  if (!origin || origin.length > 60) errors.push('Origin is required (max 60 characters).');
  if (!destination || destination.length > 60) errors.push('Destination is required (max 60 characters).');

  const name = text(input.name) || (origin && destination ? `${origin} - ${destination}` : '');
  if (name.length > 120) errors.push('Route name is too long (max 120 characters).');

  const departure = text(input.departure);
  const arrival = text(input.arrival);
  const returnDeparture = text(input.returnDeparture);
  if (!TIME_RE.test(departure)) errors.push('Departure time must be HH:MM (24-hour).');
  if (!TIME_RE.test(arrival)) errors.push('Arrival time must be HH:MM (24-hour).');
  if (returnDeparture && !TIME_RE.test(returnDeparture)) {
    errors.push('Return departure time must be HH:MM (24-hour) or left empty.');
  }
  const timesOk = TIME_RE.test(departure) && TIME_RE.test(arrival);
  if (timesOk && toMinutes(arrival) <= toMinutes(departure)) {
    errors.push('Arrival time must be after the departure time.');
  }

  let days = input.days === undefined ? DAYS.slice(0, 6) : input.days;
  if (!Array.isArray(days) || days.length === 0 || days.some((d) => !DAYS.includes(d))) {
    errors.push(`Days must be a non-empty list from: ${DAYS.join(', ')}.`);
    days = [];
  } else {
    days = DAYS.filter((d) => days.includes(d)); // normalise order, drop duplicates
  }

  const status = input.status === undefined || input.status === '' ? 'available' : input.status;
  if (!STATUSES.includes(status)) errors.push(`Status must be one of: ${STATUSES.join(', ')}.`);

  const note = text(input.note);
  if (note.length > 200) errors.push('Note is too long (max 200 characters).');

  // Bus details
  const busIn = isPlainObject(input.bus) ? input.bus : {};
  const registration = text(busIn.registration);
  const driver = text(busIn.driver);
  const type = busIn.type === undefined || busIn.type === '' ? 'Non-AC' : busIn.type;
  let capacity = null;
  if (busIn.capacity !== undefined && busIn.capacity !== null && busIn.capacity !== '') {
    capacity = Number(busIn.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 120) {
      errors.push('Bus capacity must be a whole number between 1 and 120.');
      capacity = null;
    }
  }
  if (registration.length > 20) errors.push('Bus registration is too long (max 20 characters).');
  if (driver.length > 60) errors.push('Driver name is too long (max 60 characters).');
  if (!BUS_TYPES.includes(type)) errors.push(`Bus type must be one of: ${BUS_TYPES.join(', ')}.`);

  // Boarding points
  const stops = [];
  if (!Array.isArray(input.stops) || input.stops.length === 0) {
    errors.push('Add at least one boarding point.');
  } else if (input.stops.length > 20) {
    errors.push('A route can have at most 20 boarding points.');
  } else {
    let previous = timesOk ? toMinutes(departure) : null;
    input.stops.forEach((s, i) => {
      const label = `Boarding point ${i + 1}`;
      const stopName = text(s && s.name);
      const stopTime = text(s && s.time);
      if (!stopName || stopName.length > 60) {
        errors.push(`${label}: name is required (max 60 characters).`);
      }
      if (!TIME_RE.test(stopTime)) {
        errors.push(`${label}: time must be HH:MM (24-hour).`);
      } else if (timesOk) {
        const t = toMinutes(stopTime);
        if (t < toMinutes(departure) || t > toMinutes(arrival)) {
          errors.push(`${label}: time must be between the departure and arrival times.`);
        } else if (previous !== null && t < previous) {
          errors.push(`${label}: time must not be earlier than the previous boarding point.`);
        }
        previous = t;
      }
      stops.push({ name: stopName, time: stopTime });
    });
  }

  if (errors.length) return { errors };
  return {
    errors,
    value: {
      number,
      name,
      origin,
      destination,
      departure,
      arrival,
      returnDeparture,
      days,
      status,
      note,
      bus: { registration, type, capacity, driver },
      stops,
    },
  };
}

/** Validate a student transportation query. */
function validateQuery(input) {
  if (!isPlainObject(input)) return { errors: ['Request body must be a JSON object.'] };
  const errors = [];
  const name = text(input.name);
  const email = text(input.email);
  const routeNumber = text(input.routeNumber);
  const message = text(input.message);

  if (name.length < 2 || name.length > 60) errors.push('Name is required (2-60 characters).');
  if (email && (email.length > 100 || !EMAIL_RE.test(email))) errors.push('Email address looks invalid.');
  if (routeNumber && !NUMBER_RE.test(routeNumber)) errors.push('Route number looks invalid.');
  if (message.length < 5 || message.length > 1000) errors.push('Message is required (5-1000 characters).');

  if (errors.length) return { errors };
  return { errors, value: { name, email, routeNumber, message } };
}

module.exports = { validateRoute, validateQuery, TIME_RE, DAYS, STATUSES, BUS_TYPES };
