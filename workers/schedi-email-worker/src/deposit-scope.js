/**
 * Which services an appointment deposit applies to.
 *
 * Missing scope means every service (existing businesses keep today's behavior).
 * scope "selected" uses stable service ids, with the service name as a fallback
 * when a catalog entry has no id. An empty selection charges no deposit.
 * Free and Starter never collect a deposit, even if these fields are set.
 */
import { tenantPlanName } from './entitlements.js';
import { methodAcceptsDeposit } from './deposit-methods.js';

function roundMoney(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

function hasPriced(value) {
  if (value === null || value === undefined || value === '') return false;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0;
}

function depositRecord(tenant) {
  const d = tenant && tenant.deposit;
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
}

export function readDepositScope(tenant) {
  const d = depositRecord(tenant);
  const scope = String(d.scope || '').toLowerCase() === 'selected' ? 'selected' : 'all';
  const raw = Array.isArray(d.serviceIds) ? d.serviceIds : (Array.isArray(d.depositServiceIds) ? d.depositServiceIds : []);
  const serviceIds = [];
  for (const item of raw) {
    const id = String(item == null ? '' : item).trim().slice(0, 80);
    if (!id || serviceIds.includes(id)) continue;
    serviceIds.push(id);
    if (serviceIds.length >= 200) break;
  }
  return { scope, serviceIds };
}

/** Keep scope and service ids on a profile save. Other deposit fields stay as sent. */
export function sanitizeDepositRecord(deposit) {
  if (!deposit || typeof deposit !== 'object' || Array.isArray(deposit)) return deposit;
  const next = Object.assign({}, deposit);
  const touched = Object.prototype.hasOwnProperty.call(next, 'scope')
    || Object.prototype.hasOwnProperty.call(next, 'serviceIds')
    || Object.prototype.hasOwnProperty.call(next, 'depositServiceIds');
  if (!touched) return next;
  const scope = readDepositScope({ deposit: next });
  if (next.scope != null && next.scope !== '') next.scope = scope.scope;
  else delete next.scope;
  if (Array.isArray(next.serviceIds) || Array.isArray(next.depositServiceIds)) next.serviceIds = scope.serviceIds;
  delete next.depositServiceIds;
  return next;
}

export function depositFeatureOn(tenant) {
  if (tenantPlanName(tenant) !== 'pro') return false;
  const d = depositRecord(tenant);
  if (d.enabled !== true) return false;
  if (d.type === 'fixed') return Math.max(0, roundMoney(d.amount)) >= 0.5;
  const percent = Math.min(100, Math.max(0, Number(d.percent) || 0));
  return percent > 0;
}

function serviceMatches(svc, ids) {
  if (!svc || !ids.length) return false;
  const id = svc.id !== undefined && svc.id !== null && String(svc.id).trim() !== '' ? String(svc.id).trim() : '';
  const name = String(svc.name || '').trim();
  if (id && ids.includes(id)) return true;
  if (name && ids.includes(name)) return true;
  return false;
}

function catalogServices(tenant) {
  return Array.isArray(tenant && tenant.services) ? tenant.services : [];
}

function lookupService(tenant, item) {
  const services = catalogServices(tenant);
  const byId = services.find((s) => s && item && item.serviceId !== undefined && item.serviceId !== null && String(item.serviceId) !== '' && String(s.id) === String(item.serviceId));
  if (byId) return byId;
  return services.find((s) => s && item && s.name && s.name === item.name) || null;
}

function servicePrice(svc) {
  if (!svc || !hasPriced(svc.price)) return null;
  return roundMoney(svc.price);
}

/**
 * Whether this booking or service is covered, and the price the percent is based on.
 * usePrice false means "use the price the caller already computed" (all services).
 */
export function depositCoverage(tenant, subject) {
  const { scope, serviceIds } = readDepositScope(tenant);
  if (scope !== 'selected') return { covered: true, usePrice: false, price: null };
  if (!serviceIds.length || !subject || typeof subject !== 'object') {
    return { covered: false, usePrice: false, price: null };
  }
  if (Array.isArray(subject.items) && subject.items.length) {
    const covered = [];
    for (const item of subject.items) {
      const svc = lookupService(tenant, item) || { id: item && item.serviceId, name: item && item.name };
      if (serviceMatches(svc, serviceIds)) covered.push({ svc, item });
    }
    if (!covered.length) return { covered: false, usePrice: false, price: null };
    let total = 0;
    let any = false;
    for (const row of covered) {
      const price = servicePrice(row.svc) != null ? servicePrice(row.svc) : (hasPriced(row.item && row.item.price) ? roundMoney(row.item.price) : null);
      if (price == null) continue;
      any = true;
      const qty = Math.max(1, Math.min(10, Math.round(Number(row.item && row.item.qty) || 1)));
      total += price * qty;
    }
    return { covered: true, usePrice: true, price: any ? roundMoney(total) : null };
  }
  const services = catalogServices(tenant);
  const named = subject.serviceName || (!subject.clientName && !subject.clientEmail ? subject.name : '');
  const sid = subject.serviceId;
  let svc = null;
  if (sid !== undefined && sid !== null && String(sid) !== '') {
    svc = services.find((s) => s && String(s.id) === String(sid)) || null;
  }
  if (!svc && named) svc = services.find((s) => s && s.name === named) || null;
  const probe = svc || (named || (sid !== undefined && sid !== null && String(sid) !== '') ? { id: sid, name: named } : null);
  if (!probe || !serviceMatches(probe, serviceIds)) return { covered: false, usePrice: false, price: null };
  return { covered: true, usePrice: true, price: servicePrice(probe) };
}

function readAmountSettings(tenant) {
  const d = depositRecord(tenant);
  return {
    type: d.type === 'fixed' ? 'fixed' : 'percent',
    percent: Math.min(100, Math.max(0, Number(d.percent) || 0)),
    amount: Math.max(0, roundMoney(d.amount)),
  };
}

/**
 * Deposit quote for a price. Pass the booking (or a service) as subject so a
 * selected scope can skip services that are not checked. Omitting subject keeps
 * the all-services quote; a selected scope with no subject does not charge.
 */
export function quoteDepositAmount(tenant, price, subject) {
  const pricedIn = hasPriced(price);
  const full = pricedIn ? roundMoney(price) : 0;
  const off = {
    required: false,
    price: pricedIn ? full : null,
    deposit: 0,
    balance: pricedIn ? full : null,
    priced: pricedIn,
  };
  if (!depositFeatureOn(tenant)) return off;
  const coverage = depositCoverage(tenant, subject);
  if (!coverage.covered) return Object.assign({}, off, { outOfScope: true });
  let priced = pricedIn;
  let basis = full;
  if (subject && coverage.usePrice) {
    if (coverage.price == null) {
      priced = false;
      basis = 0;
    } else {
      priced = true;
      basis = roundMoney(coverage.price);
    }
  }
  const d = readAmountSettings(tenant);
  if (d.type !== 'fixed' && !priced) {
    return { required: false, price: null, deposit: 0, balance: null, priced: false, skippedNoPrice: true };
  }
  let dep = d.type === 'fixed' ? d.amount : roundMoney((basis * d.percent) / 100);
  if (priced && basis > 0 && dep > basis) dep = basis;
  dep = roundMoney(dep);
  const required = dep >= 0.5;
  const deposit = required ? dep : 0;
  const balanceBase = pricedIn ? full : (priced ? basis : null);
  return {
    required,
    price: pricedIn ? full : (priced ? basis : null),
    deposit,
    balance: balanceBase == null ? null : roundMoney(Math.max(0, balanceBase - deposit)),
    priced: pricedIn || priced,
    tooSmall: !required,
  };
}

const DEPOSIT_STATUS = {
  card: 'AWAITING CARD CHECKOUT',
  cashapp: 'PENDING CASH APP',
  zelle: 'PENDING ZELLE',
  venmo: 'PENDING VENMO',
  paypal: 'PENDING PAYPAL',
};

/**
 * Public booking create. Puts the server's deposit on a covered service and
 * removes one the client attached to a service that does not require it.
 * Returns an error code, or '' when the booking may be saved.
 */
export function applyDepositToNewBooking(tenant, booking) {
  if (!booking || typeof booking !== 'object') return '';
  const method = String(booking.paymentMethod || '').toLowerCase();
  const price = hasPriced(booking.amount) ? roundMoney(booking.amount) : null;
  const quote = quoteDepositAmount(tenant, price, booking);
  const accepts = methodAcceptsDeposit(tenant, method);
  if (accepts && quote.tooSmall && method === 'card') return 'deposit_too_small';
  if (accepts && quote.required) {
    booking.depositAmount = quote.deposit;
    booking.depositPaid = false;
    if (quote.balance != null) booking.balanceDue = quote.balance;
    else delete booking.balanceDue;
    if (method === 'card') {
      booking.paymentStatus = 'AWAITING DEPOSIT';
      booking.paymentOptionLabel = 'Card deposit';
    }
    return '';
  }
  delete booking.depositAmount;
  delete booking.depositPaid;
  delete booking.balanceDue;
  if (String(booking.paymentStatus || '').toUpperCase().indexOf('DEPOSIT') !== -1 && DEPOSIT_STATUS[method]) {
    booking.paymentStatus = DEPOSIT_STATUS[method];
    if (method === 'card' && booking.paymentOptionLabel === 'Card deposit') booking.paymentOptionLabel = 'Card';
  }
  return '';
}

function stillPayable(booking) {
  if (!booking || booking.depositPaid === true) return false;
  const status = String(booking.paymentStatus || '').toUpperCase();
  if (status.indexOf('PAID') !== -1 && status.indexOf('AWAITING') === -1) return false;
  return true;
}

/**
 * One checkout purpose for every booking in the request.
 * Deposit only when each payable booking's service is in scope.
 */
export function chooseCheckoutPurpose(tenant, bookings, priceFor) {
  const payable = (Array.isArray(bookings) ? bookings : []).filter(stillPayable);
  if (!payable.length) return { purpose: 'card', alreadyPaid: true };
  const priceOf = typeof priceFor === 'function' ? priceFor : () => null;
  const quotes = payable.map((booking) => quoteDepositAmount(tenant, priceOf(booking), booking));
  if (quotes.some((quote) => quote.tooSmall)) return { purpose: '', error: 'deposit_too_small' };
  const need = quotes.filter((quote) => quote.required);
  if (need.length && need.length !== quotes.length) return { purpose: '', error: 'mixed_deposit_scope' };
  if (need.length) return { purpose: 'deposit' };
  return { purpose: 'card' };
}
