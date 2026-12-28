// The fields that each action of the care site can return to its agents. See shared/results.js.
import { NUMBER, TEXT, WHOLE, YES, list, object } from "../../shared/results.js";

const BOOKING = object({ clinic: TEXT, place: TEXT, slot_time: TEXT, status: TEXT, meaning: TEXT, reference: TEXT, leave_home_by: TEXT }, ["clinic", "slot_time", "status"]);
/** Every answer that can be a refusal says so with ok false and a reason. */
const answer = (properties) => object({ ok: YES, reason: TEXT, next_step: TEXT, ...properties }, ["ok"]);

export const RESULTS = {
  get_visit_state: object({
    signed_in: YES, patients_place: TEXT, sign_in: TEXT, which_clinic: TEXT, demo_time: TEXT, doctor_deadline: TEXT, deadline_note: TEXT, service_code: TEXT,
    clinics_site_contact: TEXT, has_booking: YES, booking: BOOKING, visits: list(object({ provider: TEXT, time: TEXT, status: TEXT })), callback_requested: YES,
    coordinator: TEXT, clinics_link: TEXT, emergency: TEXT, demo: TEXT,
  }, ["signed_in", "demo_time", "doctor_deadline", "has_booking"]),
  find_care: answer({
    type_of_doctor: TEXT, only_step_free: TEXT, child: TEXT, say_this: TEXT,
    providers: list(object({
      provider_id: TEXT, name: TEXT, type: TEXT, visit_time: TEXT, seen_at_about: TEXT, about_drive_minutes: WHOLE, usual_delay_minutes: WHOLE, fee_inr: NUMBER, placed_lower_because: TEXT,
    }, ["provider_id", "name"])),
    patient_chosen: YES, advice: TEXT, demo: TEXT, version: WHOLE,
  }),
  book_care: answer({ status: TEXT, provider: TEXT, visit_time: TEXT, leave_home_by: TEXT, answer_by: TEXT, meaning: TEXT }),
  find_times: answer({ provider: TEXT, today: TEXT, visit_now: TEXT, times: list(object({ time_id: TEXT, time: TEXT }, ["time_id", "time"])), none: TEXT, version: WHOLE }),
  move_care: answer({ status: TEXT, provider: TEXT, old_time: TEXT, visit_time: TEXT, leave_home_by: TEXT, meaning: TEXT }),
  show_emergency_help: answer({ say_this: TEXT, meaning: TEXT }),
  use_demo_patient: answer({ signed_in: YES, meaning: TEXT }),
  set_place: answer({ meaning: TEXT, version: WHOLE }),
  find_slots: answer({
    directory_updated: TEXT, directory_without_slots: list(object({ name: TEXT, place: TEXT, distance: TEXT, drive: TEXT })),
    leaving_at: TEXT, what_if: TEXT, doctor_deadline: TEXT, slots_published_at: TEXT, say_this: TEXT, also_possible: TEXT, best_offer_id: TEXT, no_clinic: TEXT,
    offers: list(object({
      offer_id: TEXT, clinic: TEXT, place: TEXT, slot_time: TEXT, travel_minutes: WHOLE, road_km: NUMBER, reachable: YES, leave_home_by: TEXT, why: TEXT,
    }, ["offer_id", "clinic", "reachable"])),
    clinics_link: TEXT, version: WHOLE,
  }),
  find_hospitals: answer({
    say_this: TEXT, from: TEXT, within_20_km: WHOLE, shortest_drives: list(object({ name: TEXT, about_drive_minutes: WHOLE, straight_km: NUMBER })),
    not_known: TEXT, advice: TEXT, source: TEXT,
  }),
  find_doctor: answer({
    type_of_doctor: TEXT, patient_age: WHOLE, child: TEXT, near: TEXT, say_this: TEXT,
    hospitals: list(object({ hospital_id: TEXT, name: TEXT, about_km_straight: NUMBER, phone: TEXT, why: TEXT }, ["hospital_id", "name"])),
    not_known: TEXT, today: TEXT, advice: TEXT,
  }),
  request_visit: answer({ say_this: TEXT, status: TEXT, hospital: TEXT, type_of_doctor: TEXT, day: TEXT, part: TEXT, meaning: TEXT }),
  book_slot: answer({ say_this: TEXT, booking: BOOKING }),
  request_callback: answer({ requested_at: TEXT, note: TEXT }),
};
