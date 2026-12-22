/**
 * Same-day reminder eligibility and dedup.
 * Email markers: booking.reminderSentAt, bookingReminders.sentAt, bookingReminders.emailId.
 * SMS markers: booking.smsReminderSentAt, bookingReminders.smsReminderSentAt.
 * Owner-notify stamps (ownerNotify*) share the bookingReminders doc and are not reminder markers.
 */

function reminderStatus(booking) {
  return String((booking && (booking.status || booking.state)) || '')
    .trim()
    .toLowerCase();
}

/**
 * Same-day reminders go to live appointments only:
 * accepted, confirmed, booked, or a legacy booking with empty/missing status.
 * pending, denied, cancelled, declined, deleted, and other request states are skipped.
 */
export function isReminderEligibleBooking(booking) {
  if (!booking) return false;
  if (booking.cancelled === true) return false;
  const status = reminderStatus(booking);
  if (!status) return true;
  return status === 'accepted' || status === 'confirmed' || status === 'booked';
}

/** Email reminder already sent. Owner-notify-only reminder docs do not count. */
export function emailReminderAlreadySent(booking, rec) {
  if (booking && booking.reminderSentAt) return true;
  if (!rec || rec.error || !rec.exists) return false;
  const f = rec.fields || {};
  return !!(f.sentAt || f.emailId);
}

/** SMS reminder already sent. Owner-notify-only reminder docs do not count. */
export function smsReminderAlreadySent(booking, rec) {
  if (booking && booking.smsReminderSentAt) return true;
  if (rec && rec.exists && rec.fields && rec.fields.smsReminderSentAt) return true;
  return false;
}
