// Public sample booking page at /demo.
// Standard mode: visitors pick a service and a time. Confirm does not create a booking.
// Mobile mode: a route business places a requested stop, then reschedules a visit and
// reviews a route reshuffle. No booking is saved and no map API is called.
// Signup links carry ?ref=demo.

export const DEMO_PATH = "/demo";
export const DEMO_SCRIPT_PATH = "/demo-booking.js";
export const DEMO_SIGNUP_HREF = "/signup?ref=demo";

export const DEMO_STANDARD_LEDE =
  "This is Fresh Cuts Studio, a sample barbershop. Pick a service and a time. Nothing you choose is saved.";

export const DEMO_MOBILE_LEDE =
  "This is Apex Mobile Detailing, a sample mobile auto detailing business in Pawtucket and Providence, Rhode Island. Clients request a day and a window. You place the stop, or reschedule a visit and review how the route for that day moves other clients. Nothing is booked.";

export const DEMO_MOBILE_TITLE = "Mobile route demo | Schedi";
export const DEMO_MOBILE_DESCRIPTION =
  "Interactive mobile route demo: day and time-window requests, drive-time suggestions, and route-aware rescheduling. No account needed.";
export const DEMO_MOBILE_CANONICAL = "https://schedi.app/demo?mode=mobile";

export const DEMO_SERVICES = [
  { id: "cut", name: "Classic cut", mins: 45, price: 35, blurb: "Scissor cut and a clean finish." },
  { id: "beard", name: "Beard trim", mins: 20, price: 18, blurb: "Shape and a clean lineup." },
  { id: "both", name: "Cut and beard", mins: 60, price: 48, blurb: "A cut plus a beard trim." },
] as const;

export const DEMO_MOBILE_HOME = "175 Main St, Pawtucket, RI 02860";

export const DEMO_MOBILE_SERVICES = [
  { id: "wash", name: "Maintenance wash", mins: 45, price: 80, blurb: "Exterior wash and dry at the driveway." },
  { id: "exterior", name: "Exterior detail", mins: 60, price: 95, blurb: "Wash, wheels, and a clean finish." },
  { id: "full", name: "Full detail", mins: 120, price: 220, blurb: "Interior and exterior, start to finish." },
] as const;

export const DEMO_MOBILE_TODAY = [
  { id: "alex", time: "9:00 AM", client: "Alex Rivera", service: "Maintenance wash", mins: 45, address: "220 Main St, Pawtucket, RI 02860" },
  { id: "priya", time: "11:30 AM", client: "Priya Shah", service: "Full detail", mins: 120, address: "1 Citizens Plaza, Providence, RI 02903" },
  { id: "chris", time: "3:00 PM", client: "Chris Nguyen", service: "Interior detail", mins: 75, address: "15 Benefit St, Providence, RI 02904" },
] as const;

export const DEMO_MOBILE_MONDAY = [
  { id: "jordan", time: "8:30 AM", client: "Jordan Hale", service: "Full detail", mins: 90, address: "25 Dorrance St, Providence, RI 02903" },
  { id: "sam", time: "1:00 PM", client: "Sam Ortiz", service: "Maintenance wash", mins: 45, address: "100 Westminster St, Providence, RI 02903" },
  { id: "dana", time: "3:30 PM", client: "Dana Brooks", service: "Interior detail", mins: 75, address: "45 Broad St, Pawtucket, RI 02860" },
  { id: "morgan", time: "4:45 PM", client: "Morgan Ellis", service: "Maintenance wash", mins: 45, address: "50 Kennedy Plaza, Providence, RI 02903", pinned: true },
] as const;

export const DEMO_MOBILE_RESHUFFLE = {
  guidedId: "dana",
  monday: {
    primaryId: "dana",
    beforeDriveMins: 86,
    afterDriveMins: 61,
    savedMins: 25,
    times: {
      dana: "9:00 AM",
      jordan: "11:15 AM",
      sam: "2:15 PM",
      morgan: "4:45 PM",
      riley: "",
    },
    timeValues: {
      dana: "09:00",
      jordan: "11:15",
      sam: "14:15",
      morgan: "16:45",
      riley: "10:30",
    },
    moves: [
      { id: "jordan", client: "Jordan Hale", fromTime: "8:30 AM", toTime: "11:15 AM", windowText: "Inside saved window: Morning (5 AM-12 PM)" },
      { id: "sam", client: "Sam Ortiz", fromTime: "1:00 PM", toTime: "2:15 PM", windowText: "Inside saved window: Afternoon (12-5 PM)" },
    ],
    pinned: { id: "morgan", client: "Morgan Ellis", time: "4:45 PM", reason: "Pinned time — untouched" },
  },
  today: {
    primaryId: "chris",
    beforeDriveMins: 54,
    afterDriveMins: 42,
    savedMins: 12,
    times: {
      alex: "9:00 AM",
      chris: "11:00 AM",
      priya: "2:00 PM",
    },
    timeValues: {
      alex: "09:00",
      chris: "11:00",
      priya: "14:00",
    },
    moves: [
      { id: "chris", client: "Chris Nguyen", fromTime: "3:00 PM", toTime: "11:00 AM", windowText: "Inside saved window: Morning (5 AM-12 PM)" },
      { id: "priya", client: "Priya Shah", fromTime: "11:30 AM", toTime: "2:00 PM", windowText: "Inside saved window: Afternoon (12-5 PM)" },
    ],
    pinned: null,
  },
} as const;

export const DEMO_MOBILE_REQUEST = {
  id: "riley",
  client: "Riley Santos",
  service: "Exterior detail",
  mins: 60,
  price: 95,
  phone: "(401) 555-0148",
  address: "430 Waterman Ave, East Providence, RI 02914",
  day: "Monday",
  windows: ["Morning", "Afternoon"],
} as const;

export const DEMO_MOBILE_SUGGESTIONS = [
  { time: "10:30 AM", timeValue: "10:30", added: 14, summary: "10 min from prior stop (25 Dorrance St) · adds 14 min driving" },
  { time: "11:00 AM", timeValue: "11:00", added: 16, summary: "10 min from prior stop (25 Dorrance St) · adds 16 min driving" },
  { time: "11:45 AM", timeValue: "11:45", added: 19, summary: "10 min from prior stop (25 Dorrance St) · adds 19 min driving" },
  { time: "2:15 PM", timeValue: "14:15", added: 22, summary: "12 min from prior stop (100 Westminster St) · adds 22 min driving" },
  { time: "5:00 PM", timeValue: "17:00", added: 26, summary: "12 min from prior stop (50 Kennedy Plaza) · adds 26 min driving" },
] as const;

export function demoModeFromUrl(url: URL): "standard" | "mobile" {
  return (url.searchParams.get("mode") || "").trim().toLowerCase() === "mobile" ? "mobile" : "standard";
}

export function demoBookingBody(mode: "standard" | "mobile" = "standard"): string {
  const mobile = mode === "mobile";
  const standardHidden = mobile ? " hidden" : "";
  const mobileHidden = mobile ? "" : " hidden";
  const standardSelected = mobile ? "false" : "true";
  const mobileSelected = mobile ? "true" : "false";
  return `<div id="demo-shell">
  <div class="demo-modes" role="tablist" aria-label="Sample type">
    <a id="demo-mode-standard" class="demo-mode" role="tab" href="/demo" data-demo-mode="standard" aria-selected="${standardSelected}" aria-controls="demo-standard">Standard booking</a>
    <a id="demo-mode-mobile" class="demo-mode" role="tab" href="/demo?mode=mobile" data-demo-mode="mobile" aria-selected="${mobileSelected}" aria-controls="demo-mobile">Mobile / Route Business</a>
  </div>
  <div id="demo-standard"${standardHidden}>
    <div id="demo-book" class="demo-book">
      <p class="demo-note">Sample only. Nothing you pick is booked.</p>
      <div class="demo-biz">
        <span class="dot" aria-hidden="true"></span>
        <div>
          <p class="demo-biz-name">Fresh Cuts Studio</p>
          <p class="muted small">Barbershop · Tuesday–Saturday</p>
        </div>
      </div>
      <ol class="demo-steps" aria-label="Booking steps">
        <li data-step="service" aria-current="step">1. Service</li>
        <li data-step="time">2. Time</li>
        <li data-step="confirm">3. Confirm</li>
      </ol>
      <div id="demo-panel" aria-live="polite"></div>
      <noscript>
        <p>This sample needs JavaScript to pick a service and a time. <a href="${DEMO_SIGNUP_HREF}">Create your booking page</a>.</p>
      </noscript>
    </div>
  </div>
  <div id="demo-mobile" class="demo-route"${mobileHidden}>
    <p class="demo-note">Sample only. Nothing is booked, and no map service is called.</p>
    <div class="demo-biz">
      <span class="dot" aria-hidden="true"></span>
      <div>
        <p class="demo-biz-name">Apex Mobile Detailing</p>
        <p class="muted small">Mobile auto detailing · Pawtucket and Providence, RI</p>
      </div>
    </div>
    <div class="demo-views" role="tablist" aria-label="Route demo">
      <button type="button" id="demo-view-owner" class="demo-mode" role="tab" data-demo-view="owner" aria-selected="true">Owner agenda</button>
      <button type="button" id="demo-view-client" class="demo-mode" role="tab" data-demo-view="client" aria-selected="false">Client request</button>
    </div>
    <div id="demo-route-panel" aria-live="polite"></div>
    <noscript>
      <p>This sample needs JavaScript to place a stop and review a route reshuffle. <a href="${DEMO_SIGNUP_HREF}">Create your booking page</a>.</p>
    </noscript>
  </div>
</div>`;
}

export function renderDemoBookingScript(): string {
  const services = JSON.stringify(DEMO_SERVICES);
  const signup = JSON.stringify(DEMO_SIGNUP_HREF);
  const route = JSON.stringify({
    home: DEMO_MOBILE_HOME,
    ledeStandard: DEMO_STANDARD_LEDE,
    ledeMobile: DEMO_MOBILE_LEDE,
    services: DEMO_MOBILE_SERVICES,
    today: DEMO_MOBILE_TODAY,
    monday: DEMO_MOBILE_MONDAY,
    request: DEMO_MOBILE_REQUEST,
    suggestions: DEMO_MOBILE_SUGGESTIONS,
    reshuffle: DEMO_MOBILE_RESHUFFLE,
  });
  return `(function(){
var SERVICES = ${services};
var SIGNUP = ${signup};
var ROUTE = ${route};
var OPEN_START = 9 * 60;
var OPEN_END = 17 * 60;
var STEP = 30;

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\\"": "&quot;", "'": "&#39;" }[ch];
  });
}

function isoDate(date) {
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}

function parseIso(iso) {
  var parts = String(iso || "").split("-");
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function closedDay(date) {
  var day = date.getDay();
  return day === 0 || day === 1;
}

function openDays(now, count) {
  var days = [];
  var cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var i;
  for (i = 0; i < 28 && days.length < count; i++) {
    var day = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + i);
    if (!closedDay(day)) days.push(isoDate(day));
  }
  return days;
}

function formatTime(mins) {
  var h = Math.floor(mins / 60);
  var m = mins % 60;
  var ampm = h >= 12 ? "PM" : "AM";
  var h12 = h % 12 === 0 ? 12 : h % 12;
  return String(h12).padStart(2, "0") + ":" + String(m).padStart(2, "0") + " " + ampm;
}

function timesFor(iso, duration, now) {
  var day = parseIso(iso);
  if (isNaN(day.getTime()) || closedDay(day)) return [];
  var today = isoDate(now);
  var nowMins = now.getHours() * 60 + now.getMinutes();
  var out = [];
  var t;
  for (t = OPEN_START; t + duration <= OPEN_END; t += STEP) {
    if (iso === today && t <= nowMins) continue;
    out.push(formatTime(t));
  }
  return out;
}

function dayLabel(iso) {
  return parseIso(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function findService(id) {
  var i;
  for (i = 0; i < SERVICES.length; i++) if (SERVICES[i].id === id) return SERVICES[i];
  return SERVICES[0];
}

function money(price) {
  return "$" + String(price);
}

var state = { step: "service", serviceId: "", date: "", time: "" };

function paintSteps(root) {
  var steps = root.querySelectorAll("[data-step]");
  var i;
  for (i = 0; i < steps.length; i++) {
    if (steps[i].getAttribute("data-step") === state.step) steps[i].setAttribute("aria-current", "step");
    else steps[i].removeAttribute("aria-current");
  }
}

function serviceHtml() {
  var cards = SERVICES.map(function (svc) {
    return '<button type="button" class="demo-choice" data-service="' + esc(svc.id) + '">' +
      '<span class="demo-choice-name">' + esc(svc.name) + '</span>' +
      '<span class="demo-choice-meta">' + esc(svc.mins + " min · " + money(svc.price)) + '</span>' +
      '<span class="demo-choice-blurb">' + esc(svc.blurb) + '</span>' +
      '</button>';
  }).join("");
  return '<p class="demo-kicker">1. Choose a service</p><div class="demo-list">' + cards + '</div>';
}

function timeHtml(now) {
  var svc = findService(state.serviceId);
  var days = openDays(now, 8);
  if (!state.date || days.indexOf(state.date) === -1) state.date = days[0] || "";
  var dayButtons = days.map(function (iso) {
    var on = iso === state.date ? " on" : "";
    return '<button type="button" class="demo-chip' + on + '" data-date="' + esc(iso) + '" aria-pressed="' + (iso === state.date ? "true" : "false") + '">' + esc(dayLabel(iso)) + '</button>';
  }).join("");
  var slots = state.date ? timesFor(state.date, svc.mins, now) : [];
  var times = slots.length
    ? slots.map(function (label) {
        return '<button type="button" class="demo-chip" data-time="' + esc(label) + '">' + esc(label) + '</button>';
      }).join("")
    : '<p class="demo-empty">No open times left this day. Pick another day.</p>';
  return '<p class="demo-kicker">2. Pick a day and time</p>' +
    '<p class="muted small">Fresh Cuts Studio is open Tuesday through Saturday, 9:00 AM to 5:00 PM, shown in your time zone. ' + esc(svc.name) + ' takes ' + esc(String(svc.mins)) + ' min.</p>' +
    '<div class="demo-days" role="list">' + dayButtons + '</div>' +
    '<div class="demo-times" role="list">' + times + '</div>' +
    '<button type="button" class="btn btn-ghost" data-back="service">Back to services</button>';
}

function confirmHtml() {
  var svc = findService(state.serviceId);
  var when = state.date ? dayLabel(state.date) : "";
  return '<p class="demo-kicker">3. Confirm</p>' +
    '<p class="demo-summary"><strong>' + esc(svc.name) + '</strong><br>' + esc(when) + ' · ' + esc(state.time) + ' · ' + esc(svc.mins + " min · " + money(svc.price)) + '</p>' +
    '<p>This sample stops here. Nothing is booked.</p>' +
    '<p>Create your own booking page to take appointments like this one.</p>' +
    '<div class="ctas">' +
    '<a class="btn btn-primary btn-lg" href="' + esc(SIGNUP) + '">Create your booking page</a>' +
    '<button type="button" class="btn btn-ghost btn-lg" data-back="time">Change the time</button>' +
    '</div>';
}

function render(root, panel) {
  paintSteps(root);
  var now = new Date();
  if (state.step === "time") panel.innerHTML = timeHtml(now);
  else if (state.step === "confirm") panel.innerHTML = confirmHtml();
  else panel.innerHTML = serviceHtml();
}

function attrFrom(node, panel, name) {
  while (node && node !== panel) {
    if (node.getAttribute && node.getAttribute(name)) return node.getAttribute(name);
    node = node.parentNode;
  }
  return "";
}

function bootStandard() {
  var root = document.getElementById("demo-book");
  var panel = document.getElementById("demo-panel");
  if (!root || !panel) return;
  render(root, panel);
  panel.addEventListener("click", function (event) {
    var target = event.target;
    var serviceId = attrFrom(target, panel, "data-service");
    var date = attrFrom(target, panel, "data-date");
    var time = attrFrom(target, panel, "data-time");
    var back = attrFrom(target, panel, "data-back");
    if (serviceId) {
      state.serviceId = serviceId;
      state.date = "";
      state.time = "";
      state.step = "time";
    } else if (date) {
      state.date = date;
      state.time = "";
      state.step = "time";
    } else if (time) {
      state.time = time;
      state.step = "confirm";
    } else if (back === "service" || back === "time") {
      state.step = back;
      if (back === "service") state.time = "";
    } else {
      return;
    }
    render(root, panel);
  });
}

var CLIENT_DAYS = [
  { id: "mon", label: "Mon" },
  { id: "tue", label: "Tue" },
  { id: "wed", label: "Wed" },
  { id: "thu", label: "Thu" },
  { id: "fri", label: "Fri" },
  { id: "sat", label: "Sat" }
];
var CLIENT_WINDOWS = [
  { id: "morning", label: "Morning" },
  { id: "afternoon", label: "Afternoon" },
  { id: "evening", label: "Evening" }
];

function defaultClient() {
  return {
    serviceId: "exterior",
    address: "",
    days: ["mon"],
    windows: ["morning", "afternoon"],
    sent: false,
    error: ""
  };
}

var routeState = {
  view: "owner",
  confirmed: null,
  banner: "",
  modal: false,
  modalError: "",
  selectedTime: "",
  note: "",
  justConfirmed: false,
  justReshuffled: "",
  rescheduleId: "",
  review: false,
  mondayReshuffled: false,
  todayReshuffled: false,
  client: defaultClient()
};

function timeMins(label) {
  var match = /^\\s*(\\d{1,2}):(\\d{2})\\s*(AM|PM)\\s*$/i.exec(String(label || ""));
  if (!match) return 0;
  var hour = parseInt(match[1], 10);
  var minute = parseInt(match[2], 10);
  var suffix = match[3].toUpperCase();
  if (suffix === "PM" && hour !== 12) hour += 12;
  if (suffix === "AM" && hour === 12) hour = 0;
  return hour * 60 + minute;
}

function prettyDate(date) {
  var days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return days[date.getDay()] + " " + months[date.getMonth()] + " " + date.getDate();
}

function mondayDate(now) {
  var day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  day.setDate(day.getDate() + ((8 - day.getDay()) % 7));
  return day;
}

function cloneStop(stop) {
  return {
    id: stop.id,
    time: stop.time,
    client: stop.client,
    service: stop.service,
    mins: stop.mins,
    address: stop.address,
    pinned: stop.pinned === true,
    fresh: false,
    moved: false,
    rescheduled: false
  };
}

function applyPlanTimes(stops, plan) {
  if (!plan || !plan.times) return stops;
  var i;
  for (i = 0; i < stops.length; i++) {
    var next = plan.times[stops[i].id];
    if (!next) continue;
    if (stops[i].time !== next) {
      stops[i].moved = true;
      if (stops[i].id === plan.primaryId) stops[i].rescheduled = true;
    }
    stops[i].time = next;
  }
  return stops;
}

function mondayStops() {
  var stops = ROUTE.monday.map(cloneStop);
  if (routeState.confirmed) {
    var req = ROUTE.request;
    stops.push({
      id: req.id,
      time: routeState.confirmed.time,
      client: req.client,
      service: req.service,
      mins: req.mins,
      address: req.address,
      pinned: false,
      fresh: true,
      moved: false,
      rescheduled: false
    });
  }
  if (routeState.mondayReshuffled) applyPlanTimes(stops, ROUTE.reshuffle.monday);
  stops.sort(function (a, b) { return timeMins(a.time) - timeMins(b.time); });
  return stops;
}

function todayStops() {
  var stops = ROUTE.today.map(cloneStop);
  if (routeState.todayReshuffled) applyPlanTimes(stops, ROUTE.reshuffle.today);
  stops.sort(function (a, b) { return timeMins(a.time) - timeMins(b.time); });
  return stops;
}

function findStop(id) {
  var lists = [mondayStops(), todayStops()];
  var i;
  var j;
  for (i = 0; i < lists.length; i++) {
    for (j = 0; j < lists[i].length; j++) if (lists[i][j].id === id) return lists[i][j];
  }
  return null;
}

function stopDay(id) {
  var monday = mondayStops();
  var i;
  for (i = 0; i < monday.length; i++) if (monday[i].id === id) return "monday";
  return "today";
}

function planFor(day) {
  return day === "today" ? ROUTE.reshuffle.today : ROUTE.reshuffle.monday;
}

function plannedTime(stop, day) {
  var plan = planFor(day);
  if (plan && plan.times && plan.times[stop.id]) return plan.times[stop.id];
  return stop.time;
}

function plannedTimeValue(stop, day) {
  var plan = planFor(day);
  if (plan && plan.timeValues && plan.timeValues[stop.id]) return plan.timeValues[stop.id];
  var mins = timeMins(plannedTime(stop, day));
  var h = Math.floor(mins / 60);
  var m = mins % 60;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
}

function cleanAddress(value) {
  return String(value == null ? "" : value).trim();
}

function sameAddress(left, right) {
  return cleanAddress(left).toLowerCase() === cleanAddress(right).toLowerCase();
}

function routeAddresses(stops, options) {
  var opts = options || {};
  var addresses = [];
  var home = cleanAddress(opts.homeAddress);
  if (home) addresses.push(home);
  var list = Array.isArray(stops) ? stops : [];
  var i;
  for (i = 0; i < list.length; i++) {
    var stop = list[i];
    var address = cleanAddress(stop && (stop.address || stop.serviceAddress));
    if (!address) continue;
    if (addresses.length && sameAddress(addresses[addresses.length - 1], address)) continue;
    addresses.push(address);
  }
  if (opts.returnHome && home) {
    if (!addresses.length || !sameAddress(addresses[addresses.length - 1], home)) addresses.push(home);
  }
  return addresses;
}

function chunkRouteAddresses(addresses, maxWaypoints) {
  var points = (addresses || []).map(cleanAddress).filter(Boolean);
  var waypoints = maxWaypoints === 0 || maxWaypoints > 0 ? Math.max(0, Math.floor(Number(maxWaypoints))) : 9;
  var capacity = waypoints + 2;
  if (points.length < 2) return [];
  if (points.length <= capacity) return [points.slice()];
  var legs = [];
  var index = 0;
  while (index < points.length - 1) {
    var end = Math.min(points.length, index + capacity);
    var leg = points.slice(index, end);
    if (leg.length < 2) break;
    legs.push(leg);
    if (end >= points.length) break;
    index = end - 1;
  }
  return legs;
}

function googleHref(leg) {
  var origin = leg[0];
  var destination = leg[leg.length - 1];
  var middle = leg.slice(1, -1);
  var href = "https://www.google.com/maps/dir/?api=1"
    + "&origin=" + encodeURIComponent(origin)
    + "&destination=" + encodeURIComponent(destination)
    + "&travelmode=driving";
  if (middle.length) href += "&waypoints=" + middle.map(function (item) { return encodeURIComponent(item); }).join("|");
  return href;
}

function appleHref(leg) {
  var origin = leg[0];
  var destination = leg[leg.length - 1];
  var middle = leg.slice(1, -1);
  var href = "https://maps.apple.com/directions?source=" + encodeURIComponent(origin)
    + "&destination=" + encodeURIComponent(destination)
    + "&mode=driving";
  var i;
  for (i = 0; i < middle.length; i++) href += "&waypoint=" + encodeURIComponent(middle[i]);
  return href;
}

function legLabel(provider, index, count) {
  var name = provider === "apple" ? "Apple Maps" : "Google Maps";
  if (count > 1) return "Leg " + index + " of " + count + " · Open in " + name;
  if (provider === "apple") return "Open in Apple Maps";
  return "Open day's route in Google Maps";
}

function routeLinksMobile() {
  try {
    if (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(max-width: 768px)").matches) return true;
    if (typeof navigator !== "undefined" && navigator && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "")) return true;
  } catch (err) {}
  return false;
}

function buildLinks(stops) {
  var addresses = routeAddresses(stops, { homeAddress: ROUTE.home, returnHome: false });
  var chunks = chunkRouteAddresses(addresses, routeLinksMobile() ? 3 : 9);
  var count = chunks.length;
  var legs = [];
  var i;
  for (i = 0; i < chunks.length; i++) {
    legs.push({
      googleHref: googleHref(chunks[i]),
      appleHref: appleHref(chunks[i]),
      googleLabel: legLabel("google", i + 1, count),
      appleLabel: legLabel("apple", i + 1, count)
    });
  }
  return legs;
}

function routeLinksHtml(day, stops) {
  var legs = buildLinks(stops);
  if (!legs.length) return "";
  var label = day === "monday" ? "Open Monday's route" : "Open today's route";
  var links = legs.map(function (leg) {
    return '<a data-route="google" href="' + esc(leg.googleHref) + '" target="_blank" rel="noopener noreferrer">' + esc(leg.googleLabel) + "</a>" +
      '<a data-route="apple" href="' + esc(leg.appleHref) + '" target="_blank" rel="noopener noreferrer">' + esc(leg.appleLabel) + "</a>";
  }).join("");
  return '<p class="demo-route-kicker">' + esc(label) + '</p><div class="demo-route-links">' + links + "</div>";
}

function stopHtml(stop) {
  var cls = "demo-stop";
  if (stop.fresh) cls += " is-new";
  if (stop.moved || stop.rescheduled) cls += " is-moved";
  var pin = stop.pinned ? ' <span class="demo-pin">Pinned</span>' : "";
  var movedNote = stop.rescheduled
    ? '<p class="demo-stop-flag">Rescheduled</p>'
    : (stop.moved ? '<p class="demo-stop-flag">Moved to fit the route</p>' : "");
  return '<article class="' + cls + '" data-stop="' + esc(stop.id) + '">' +
    '<p class="demo-stop-time">' + esc(stop.time) + "</p>" +
    '<div class="demo-stop-body">' +
    '<p class="demo-stop-name">' + esc(stop.client) + pin + "</p>" +
    '<p class="demo-stop-meta">' + esc(stop.service + " · " + stop.mins + " min") + "</p>" +
    '<p class="demo-stop-addr">' + esc(stop.address) + "</p>" +
    movedNote +
    '<div class="demo-stop-actions"><button type="button" class="demo-reschedule" data-reschedule="' + esc(stop.id) + '">Reschedule</button></div>' +
    "</div></article>";
}

function dayHtml(day, title, stops) {
  var count = stops.length === 1 ? "1 stop" : String(stops.length) + " stops";
  return '<section class="demo-day" id="demo-day-' + day + '" data-day-route="' + day + '">' +
    '<h3 class="demo-day-title">' + esc(title) + "</h3>" +
    '<p class="demo-day-sub">' + esc(count) + "</p>" +
    stops.map(stopHtml).join("") +
    routeLinksHtml(day, stops) +
    "</section>";
}

function requestHtml() {
  var req = ROUTE.request;
  return '<article class="demo-request">' +
    '<p class="demo-kicker">Incoming request</p>' +
    '<p class="demo-stop-name">' + esc(req.client) + "</p>" +
    '<p class="demo-stop-meta">' + esc(req.service + " · " + req.mins + " min · $" + req.price) + "</p>" +
    '<p class="demo-stop-meta">' + esc(req.phone) + "</p>" +
    '<p class="demo-stop-addr">Service address: ' + esc(req.address) + "</p>" +
    '<p class="demo-stop-meta">Prefers ' + esc(req.day + " · " + req.windows.join(", ")) + " · pending schedule</p>" +
    '<p class="demo-pending-note">No time is locked. Place the stop where the drive fits.</p>' +
    '<div class="demo-actions"><button type="button" class="btn btn-primary" data-schedule="' + esc(req.id) + '">Schedule time</button></div>' +
    "</article>";
}

function reshufflePromptHtml() {
  if (routeState.mondayReshuffled) return "";
  var dana = findStop(ROUTE.reshuffle.guidedId);
  if (!dana) return "";
  return '<article class="demo-reshuffle-card">' +
    '<p class="demo-kicker">Reschedule &amp; route reshuffle</p>' +
    '<p class="demo-stop-name">' + esc(dana.client) + "</p>" +
    '<p class="demo-stop-meta">' + esc(dana.service + " · Monday " + dana.time) + "</p>" +
    '<p class="demo-pending-note">Move this visit and review how the day\\'s route shifts other clients. A pinned stop stays put.</p>' +
    '<div class="demo-actions"><button type="button" class="btn btn-primary" data-reschedule="' + esc(dana.id) + '">Try rescheduling a client</button></div>' +
    "</article>";
}

function findSuggestion(time) {
  var i;
  for (i = 0; i < ROUTE.suggestions.length; i++) if (ROUTE.suggestions[i].time === time) return ROUTE.suggestions[i];
  return null;
}

function worstAdded() {
  var worst = 0;
  var i;
  for (i = 0; i < ROUTE.suggestions.length; i++) if (ROUTE.suggestions[i].added > worst) worst = ROUTE.suggestions[i].added;
  return worst;
}

function modalHtml(now) {
  if (!routeState.modal) return "";
  var req = ROUTE.request;
  var monday = mondayDate(now);
  var selected = findSuggestion(routeState.selectedTime);
  var chips = ROUTE.suggestions.map(function (row, index) {
    var on = row.time === routeState.selectedTime;
    var title = (index === 0 ? "Best route fit · " : "") + prettyDate(monday) + ", " + row.time;
    return '<button type="button" class="demo-fit' + (on ? " on" : "") + '" data-suggest="' + esc(row.time) + '" aria-pressed="' + (on ? "true" : "false") + '">' +
      '<span class="demo-fit-title">' + esc(title) + "</span>" +
      '<span class="demo-fit-summary">' + esc(row.time + " · " + row.summary) + "</span>" +
      "</button>";
  }).join("");
  var error = routeState.modalError ? '<p class="demo-error" role="alert">' + esc(routeState.modalError) + "</p>" : "";
  return '<div class="demo-modal">' +
    '<div class="demo-modal-card" role="dialog" aria-modal="true" aria-labelledby="demo-schedule-title">' +
    '<div class="demo-modal-head"><div><p class="demo-kicker">Schedule time</p><h3 id="demo-schedule-title">Confirm the appointment</h3></div>' +
    '<button type="button" class="demo-modal-x" data-close="schedule" aria-label="Close">&times;</button></div>' +
    '<div class="demo-modal-scroll">' +
    "<p>" + esc(req.client + " · " + req.service) + "</p>" +
    '<p class="demo-duration">' + esc(String(req.mins)) + " min visit</p>" +
    '<p class="demo-fit-kicker">Best route fit</p>' +
    '<div class="demo-fit-list">' + chips + "</div>" +
    '<p class="demo-fit-note">Worst option on your preferred days adds ' + esc(String(worstAdded())) + " min driving.</p>" +
    '<div class="demo-field-row">' +
    '<label class="demo-field">Date<input type="date" id="demo-schedule-date" value="' + esc(isoDate(monday)) + '"></label>' +
    '<label class="demo-field">Start time<input type="time" id="demo-schedule-time" value="' + esc(selected ? selected.timeValue : "") + '"></label>' +
    "</div>" +
    '<label class="demo-field">Note to the client (optional)<textarea id="demo-schedule-note" maxlength="500" rows="2">' + esc(routeState.note) + "</textarea></label>" +
    error +
    "</div>" +
    '<div class="demo-actions demo-modal-actions">' +
    '<button type="button" class="btn btn-ghost" data-close="schedule">Cancel</button>' +
    '<button type="button" class="btn btn-primary" data-confirm="schedule">Confirm &amp; notify client</button>' +
    "</div></div></div>";
}

function rescheduleModalHtml(now) {
  if (!routeState.rescheduleId || routeState.review) return "";
  var stop = findStop(routeState.rescheduleId);
  if (!stop) return "";
  var day = stopDay(stop.id);
  var monday = mondayDate(now);
  var dateValue = day === "monday" ? isoDate(monday) : isoDate(now);
  var dayName = day === "monday" ? "Monday" : "Today";
  var pinNote = stop.pinned
    ? '<p class="demo-pending-note">This time is pinned. A reshuffle will leave it untouched unless you pick a new time yourself.</p>'
    : '<p class="demo-pending-note">Check the route reshuffle to see which other clients can move inside their saved windows.</p>';
  return '<div class="demo-modal">' +
    '<div class="demo-modal-card" role="dialog" aria-modal="true" aria-labelledby="demo-reschedule-title">' +
    '<div class="demo-modal-head"><div><p class="demo-kicker">Reschedule</p><h3 id="demo-reschedule-title">Reschedule appointment</h3></div>' +
    '<button type="button" class="demo-modal-x" data-close="reschedule" aria-label="Close">&times;</button></div>' +
    '<div class="demo-modal-scroll">' +
    "<p>" + esc(stop.client + " · " + stop.service) + "</p>" +
    '<p class="demo-duration">Currently ' + esc(dayName + " " + stop.time) + "</p>" +
    pinNote +
    '<div class="demo-field-row">' +
    '<label class="demo-field">New date<input type="date" id="demo-reschedule-date" value="' + esc(dateValue) + '"></label>' +
    '<label class="demo-field">New time<input type="time" id="demo-reschedule-time" value="' + esc(plannedTimeValue(stop, day)) + '"></label>' +
    "</div>" +
    '<button type="button" class="demo-check-route" data-reshuffle-check="1">Check route reshuffle</button>' +
    "</div>" +
    '<div class="demo-actions demo-modal-actions">' +
    '<button type="button" class="btn btn-ghost" data-close="reschedule">Cancel</button>' +
    "</div></div></div>";
}

function moveRowsHtml(plan, primaryId) {
  var rows = [];
  var i;
  var moves = plan.moves || [];
  for (i = 0; i < moves.length; i++) {
    var move = moves[i];
    if (move.id === primaryId) continue;
    rows.push(
      '<div class="demo-move">' +
      '<p class="demo-move-name">' + esc(move.client) + "</p>" +
      '<p class="demo-move-times"><span>' + esc(move.fromTime) + "</span> → <strong>" + esc(move.toTime) + "</strong></p>" +
      '<p class="demo-move-window"><span aria-hidden="true">✓</span> ' + esc(move.windowText) + "</p>" +
      "</div>"
    );
  }
  var listedPrimary = false;
  for (i = 0; i < moves.length; i++) if (moves[i].id === plan.primaryId) listedPrimary = true;
  if (plan.primaryId && plan.primaryId !== primaryId && !listedPrimary) {
    var primaryStop = findStop(plan.primaryId);
    var fromTime = primaryStop ? primaryStop.time : "";
    var toTime = plan.times[plan.primaryId] || "";
    if (fromTime && toTime && fromTime !== toTime) {
      rows.unshift(
        '<div class="demo-move">' +
        '<p class="demo-move-name">' + esc(primaryStop ? primaryStop.client : "Client") + "</p>" +
        '<p class="demo-move-times"><span>' + esc(fromTime) + "</span> → <strong>" + esc(toTime) + "</strong></p>" +
        '<p class="demo-move-window"><span aria-hidden="true">✓</span> Inside saved window</p>' +
        "</div>"
      );
    }
  }
  return rows.join("");
}

function reviewModalHtml() {
  if (!routeState.review || !routeState.rescheduleId) return "";
  var stop = findStop(routeState.rescheduleId);
  if (!stop) return "";
  var day = stopDay(stop.id);
  var plan = planFor(day);
  var saved = plan.savedMins;
  var savedText = saved > 0 ? ("saves " + saved + " min") : (saved < 0 ? ("adds " + Math.abs(saved) + " min") : "same drive time");
  var newTime = plannedTime(stop, day);
  var pinHtml = "";
  if (plan.pinned) {
    pinHtml = '<div class="demo-pin-note"><p class="demo-move-name">' + esc(plan.pinned.client + " · " + plan.pinned.time) +
      '</p><p class="demo-pending-note">' + esc(plan.pinned.reason) + "</p></div>";
  } else if (stop.pinned) {
    pinHtml = '<div class="demo-pin-note"><p class="demo-move-name">' + esc(stop.client + " · " + stop.time) +
      '</p><p class="demo-pending-note">Pinned time — untouched</p></div>';
  }
  return '<div class="demo-modal demo-modal-review">' +
    '<div class="demo-modal-card" role="dialog" aria-modal="true" aria-labelledby="demo-reshuffle-title">' +
    '<div class="demo-modal-head"><div><p class="demo-kicker">Route reshuffle</p><h3 id="demo-reshuffle-title">Review before and after</h3></div>' +
    '<button type="button" class="demo-modal-x" data-close="reshuffle" aria-label="Close">&times;</button></div>' +
    '<div class="demo-modal-scroll">' +
    '<table class="demo-review">' +
    "<thead><tr><th></th><th>Before</th><th>After</th></tr></thead>" +
    "<tbody>" +
    '<tr><td>Day drive time</td><td>' + esc(plan.beforeDriveMins + " min") + "</td><td><strong>" +
      esc(plan.afterDriveMins + " min (" + savedText + ")") + "</strong></td></tr>" +
    '<tr><td>This appointment</td><td>' + esc(stop.time) + "</td><td><strong>" + esc(newTime) + "</strong></td></tr>" +
    "</tbody></table>" +
    '<p class="demo-drive-save">' + esc(plan.beforeDriveMins + " min → " + plan.afterDriveMins + " min (" + savedText + ")") + "</p>" +
    '<p class="demo-fit-kicker">Moves</p>' +
    moveRowsHtml(plan, stop.id) +
    pinHtml +
    '<p class="demo-fit-note">Apply &amp; notify emails every moved client with the updated time.</p>' +
    "</div>" +
    '<div class="demo-actions demo-modal-actions">' +
    '<button type="button" class="btn btn-ghost" data-close="reshuffle">Cancel</button>' +
    '<button type="button" class="btn btn-primary" data-reshuffle-apply="1">Apply &amp; notify</button>' +
    "</div></div></div>";
}

function footHtml() {
  return '<div class="demo-foot">' +
    '<button type="button" class="demo-reset" data-demo-reset="1">Reset demo</button>' +
    '<a href="' + esc(SIGNUP) + '">Create your booking page</a>' +
    "</div>";
}

function ownerHtml(now) {
  var monday = mondayDate(now);
  var same = isoDate(monday) === isoDate(now);
  var mondayTitle = "Monday · " + prettyDate(monday) + (same ? " · today" : "");
  var todayTitle = "Today · " + prettyDate(now);
  var banner = routeState.banner ? '<p class="demo-banner" role="status">' + esc(routeState.banner) + "</p>" : "";
  return banner +
    (routeState.confirmed ? "" : requestHtml()) +
    reshufflePromptHtml() +
    '<p class="demo-home">Home base ' + esc(ROUTE.home) + ". Eastern time. Clients request a day. You place the stop, or reschedule a visit and review the route reshuffle.</p>" +
    '<div class="demo-agenda">' +
    dayHtml("monday", mondayTitle, mondayStops()) +
    dayHtml("today", todayTitle, todayStops()) +
    "</div>" +
    footHtml() +
    modalHtml(now) +
    rescheduleModalHtml(now) +
    reviewModalHtml();
}

function findMobileService(id) {
  var i;
  for (i = 0; i < ROUTE.services.length; i++) if (ROUTE.services[i].id === id) return ROUTE.services[i];
  return ROUTE.services[0];
}

function toggleList(list, id) {
  var index = list.indexOf(id);
  if (index === -1) list.push(id);
  else list.splice(index, 1);
}

function chipRow(items, selected, attr) {
  return items.map(function (item) {
    var on = selected.indexOf(item.id) !== -1;
    return '<button type="button" class="demo-chip' + (on ? " on" : "") + '" ' + attr + '="' + esc(item.id) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(item.label) + "</button>";
  }).join("");
}

function clientHtml() {
  if (routeState.client.sent) {
    var svc = findMobileService(routeState.client.serviceId);
    var days = CLIENT_DAYS.filter(function (item) { return routeState.client.days.indexOf(item.id) !== -1; }).map(function (item) { return item.label; }).join(", ");
    var windows = CLIENT_WINDOWS.filter(function (item) { return routeState.client.windows.indexOf(item.id) !== -1; }).map(function (item) { return item.label; }).join(", ");
    return '<p class="demo-kicker">Request preview</p>' +
      '<div class="demo-summary"><strong>' + esc(svc.name) + "</strong><br>" +
      esc(routeState.client.address) + "<br>Prefers " + esc(days + " · " + windows) + " · " + esc(svc.mins + " min · $" + svc.price) + "</div>" +
      "<p>No time is locked. The owner places this stop. Riley is already waiting on the owner agenda. Nothing is booked.</p>" +
      '<button type="button" class="btn btn-ghost" data-client-back="1">Edit the request</button>' +
      footHtml();
  }
  var cards = ROUTE.services.map(function (svc) {
    var on = routeState.client.serviceId === svc.id;
    return '<button type="button" class="demo-choice' + (on ? " on" : "") + '" data-client-service="' + esc(svc.id) + '" aria-pressed="' + (on ? "true" : "false") + '">' +
      '<span class="demo-choice-name">' + esc(svc.name) + "</span>" +
      '<span class="demo-choice-meta">' + esc(svc.mins + " min · $" + svc.price) + "</span>" +
      '<span class="demo-choice-blurb">' + esc(svc.blurb) + "</span>" +
      "</button>";
  }).join("");
  var error = routeState.client.error ? '<p class="demo-error" role="alert">' + esc(routeState.client.error) + "</p>" : "";
  return '<p class="demo-kicker">Client request</p>' +
    '<p class="muted small">The client picks a service, enters a street address, and names preferred days and windows. A clock time is not locked.</p>' +
    '<div class="demo-list">' + cards + "</div>" +
    '<label class="demo-field" for="demo-client-address">Street address' +
    '<input id="demo-client-address" class="demo-address" type="text" autocomplete="street-address" aria-required="true" maxlength="240" placeholder="' + esc(ROUTE.request.address) + '" value="' + esc(routeState.client.address) + '">' +
    "</label>" +
    '<button type="button" class="demo-reset" data-client-sample="1">Use the East Providence sample</button>' +
    '<p class="demo-kicker">Preferred days</p><div class="demo-days">' + chipRow(CLIENT_DAYS, routeState.client.days, "data-client-day") + "</div>" +
    '<p class="demo-kicker">Preferred windows</p><div class="demo-days">' + chipRow(CLIENT_WINDOWS, routeState.client.windows, "data-client-window") + "</div>" +
    error +
    '<div class="demo-actions"><button type="button" class="btn btn-primary" data-client-send="1">Send request preview</button></div>' +
    footHtml();
}

function paintViews() {
  var owner = document.getElementById("demo-view-owner");
  var client = document.getElementById("demo-view-client");
  var onClient = routeState.view === "client";
  if (owner) owner.setAttribute("aria-selected", onClient ? "false" : "true");
  if (client) client.setAttribute("aria-selected", onClient ? "true" : "false");
}

function renderRoute(panel) {
  if (!panel) return;
  var now = new Date();
  panel.innerHTML = routeState.view === "client" ? clientHtml() : ownerHtml(now);
  paintViews();
  if (routeState.justConfirmed || routeState.justReshuffled) {
    var dayId = routeState.justReshuffled === "today" ? "demo-day-today" : "demo-day-monday";
    routeState.justConfirmed = false;
    routeState.justReshuffled = "";
    var dayEl = document.getElementById(dayId);
    if (dayEl && dayEl.scrollIntoView) {
      try { dayEl.scrollIntoView({ block: "nearest" }); } catch (errScroll) {}
    }
  }
}

function captureFields() {
  var address = document.getElementById("demo-client-address");
  if (address && typeof address.value === "string") routeState.client.address = address.value;
  var note = document.getElementById("demo-schedule-note");
  if (note && typeof note.value === "string") routeState.note = note.value;
}

function sendClient() {
  var address = String(routeState.client.address || "").trim();
  routeState.client.address = address;
  if (!routeState.client.serviceId) routeState.client.error = "Choose a service.";
  else if (!address) routeState.client.error = "Enter the street address.";
  else if (!routeState.client.days.length) routeState.client.error = "Pick at least one preferred day.";
  else if (!routeState.client.windows.length) routeState.client.error = "Pick at least one time window.";
  else {
    routeState.client.error = "";
    routeState.client.sent = true;
  }
}

function resetRoute() {
  routeState.view = "owner";
  routeState.confirmed = null;
  routeState.banner = "";
  routeState.modal = false;
  routeState.modalError = "";
  routeState.selectedTime = "";
  routeState.note = "";
  routeState.justConfirmed = false;
  routeState.justReshuffled = "";
  routeState.rescheduleId = "";
  routeState.review = false;
  routeState.mondayReshuffled = false;
  routeState.todayReshuffled = false;
  routeState.client = defaultClient();
}

function applyReshuffle() {
  var stop = findStop(routeState.rescheduleId);
  if (!stop) return;
  var day = stopDay(stop.id);
  if (day === "today") routeState.todayReshuffled = true;
  else routeState.mondayReshuffled = true;
  routeState.banner = "Reshuffle applied · Moved clients were emailed their updated times";
  routeState.review = false;
  routeState.rescheduleId = "";
  routeState.modal = false;
  routeState.justReshuffled = day;
}

function onRouteClick(event) {
  var panel = document.getElementById("demo-route-panel");
  if (!panel) return;
  captureFields();
  var target = event.target;
  var suggest = attrFrom(target, panel, "data-suggest");
  var schedule = attrFrom(target, panel, "data-schedule");
  var reschedule = attrFrom(target, panel, "data-reschedule");
  var check = attrFrom(target, panel, "data-reshuffle-check");
  var apply = attrFrom(target, panel, "data-reshuffle-apply");
  var confirm = attrFrom(target, panel, "data-confirm");
  var close = attrFrom(target, panel, "data-close");
  var reset = attrFrom(target, panel, "data-demo-reset");
  var service = attrFrom(target, panel, "data-client-service");
  var day = attrFrom(target, panel, "data-client-day");
  var win = attrFrom(target, panel, "data-client-window");
  var sample = attrFrom(target, panel, "data-client-sample");
  var send = attrFrom(target, panel, "data-client-send");
  var back = attrFrom(target, panel, "data-client-back");
  if (suggest) {
    routeState.selectedTime = suggest;
    routeState.modalError = "";
  } else if (schedule) {
    routeState.modal = true;
    routeState.modalError = "";
    routeState.selectedTime = "";
    routeState.note = "";
    routeState.rescheduleId = "";
    routeState.review = false;
  } else if (reschedule) {
    routeState.rescheduleId = reschedule;
    routeState.review = false;
    routeState.modal = false;
    routeState.modalError = "";
  } else if (check) {
    if (routeState.rescheduleId) routeState.review = true;
  } else if (apply) {
    applyReshuffle();
  } else if (confirm === "schedule") {
    if (!routeState.selectedTime) routeState.modalError = "Pick a suggested time.";
    else {
      routeState.confirmed = { time: routeState.selectedTime };
      routeState.banner = "Confirmed for Monday " + routeState.selectedTime + " · Client notified";
      routeState.modal = false;
      routeState.modalError = "";
      routeState.selectedTime = "";
      routeState.note = "";
      routeState.justConfirmed = true;
    }
  } else if (close === "schedule") {
    routeState.modal = false;
    routeState.modalError = "";
  } else if (close === "reschedule" || close === "reshuffle") {
    routeState.review = false;
    routeState.rescheduleId = "";
  } else if (reset) {
    resetRoute();
  } else if (service) {
    routeState.client.serviceId = service;
    routeState.client.sent = false;
    routeState.client.error = "";
  } else if (day) {
    toggleList(routeState.client.days, day);
    routeState.client.sent = false;
  } else if (win) {
    toggleList(routeState.client.windows, win);
    routeState.client.sent = false;
  } else if (sample) {
    routeState.client.address = ROUTE.request.address;
    routeState.client.error = "";
  } else if (send) {
    sendClient();
  } else if (back) {
    routeState.client.sent = false;
  } else {
    return;
  }
  renderRoute(panel);
}

function bootMobile() {
  var panel = document.getElementById("demo-route-panel");
  if (!panel) return;
  renderRoute(panel);
  panel.addEventListener("click", onRouteClick);
}

function readMode() {
  var search = "";
  var hash = "";
  try {
    if (typeof location !== "undefined" && location) {
      search = String(location.search || "");
      hash = String(location.hash || "");
    }
  } catch (err) {}
  var mode = "";
  var query = search.charAt(0) === "?" ? search.slice(1) : search;
  var parts = query ? query.split("&") : [];
  var i;
  for (i = 0; i < parts.length; i++) {
    var pair = parts[i].split("=");
    var key = "";
    var value = "";
    try {
      key = decodeURIComponent(pair[0] || "").replace(/\\+/g, " ").trim().toLowerCase();
      value = decodeURIComponent((pair.slice(1).join("=")) || "").replace(/\\+/g, " ").trim().toLowerCase();
    } catch (errDecode) {
      key = "";
      value = "";
    }
    if (key === "mode") mode = value;
  }
  var h = hash.toLowerCase();
  if (h === "#mobile" || h === "#mode=mobile") mode = "mobile";
  return mode === "mobile" ? "mobile" : "standard";
}

function applyMode(mode) {
  var onMobile = mode === "mobile";
  var standard = document.getElementById("demo-standard");
  var mobile = document.getElementById("demo-mobile");
  var tabStandard = document.getElementById("demo-mode-standard");
  var tabMobile = document.getElementById("demo-mode-mobile");
  if (standard) {
    if (onMobile) standard.setAttribute("hidden", "");
    else standard.removeAttribute("hidden");
  }
  if (mobile) {
    if (onMobile) mobile.removeAttribute("hidden");
    else mobile.setAttribute("hidden", "");
  }
  if (tabStandard) tabStandard.setAttribute("aria-selected", onMobile ? "false" : "true");
  if (tabMobile) tabMobile.setAttribute("aria-selected", onMobile ? "true" : "false");
}

function updateLede(mode) {
  var lede = document.getElementById("demo-lede");
  if (!lede) return;
  lede.textContent = mode === "mobile" ? ROUTE.ledeMobile : ROUTE.ledeStandard;
}

function writeMode(mode, push) {
  applyMode(mode);
  updateLede(mode);
  if (!push) return;
  try {
    var next = mode === "mobile" ? "/demo?mode=mobile" : "/demo";
    if (typeof history !== "undefined" && history && history.pushState) history.pushState({ demoMode: mode }, "", next);
  } catch (err) {}
}

function onShellClick(event) {
  var shell = document.getElementById("demo-shell");
  if (!shell || !event) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
  var mode = attrFrom(event.target, shell, "data-demo-mode");
  var view = attrFrom(event.target, shell, "data-demo-view");
  if (mode === "mobile" || mode === "standard") {
    if (event.preventDefault) event.preventDefault();
    writeMode(mode, true);
    return;
  }
  if (view === "client" || view === "owner") {
    captureFields();
    routeState.view = view;
    if (view !== "owner") {
      routeState.modal = false;
      routeState.review = false;
      routeState.rescheduleId = "";
    }
    renderRoute(document.getElementById("demo-route-panel"));
  }
}

function boot() {
  bootStandard();
  bootMobile();
  var shell = document.getElementById("demo-shell");
  if (shell) shell.addEventListener("click", onShellClick);
  var mode = readMode();
  applyMode(mode);
  updateLede(mode);
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("popstate", function () {
      var next = readMode();
      applyMode(next);
      updateLede(next);
    });
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
})();
`;
}
