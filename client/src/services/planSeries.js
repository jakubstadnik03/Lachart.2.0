/** Writes for repeated workouts. The rules live in utils/planRepeat. */
import {
  createPlannedWorkout, deletePlannedWorkout, getPlannedWorkouts, updatePlannedWorkout,
} from './workoutPlannerApi';
import { notifyPlannedWorkoutDeleted, notifyPlannedWorkoutUpdated } from '../utils/activityEventPatches';
import {
  addDays, followingInSeries, planDateKey, repeatPayload, sharedPayload, takenDays,
} from '../utils/planRepeat';

const AT_ONCE = 4;

export function isPlanRefused(err) {
  const code = err?.response?.data?.code;
  return err?.response?.status === 403 && (code === 'PREMIUM_REQUIRED' || code === 'FEATURE_REQUIRES_UPGRADE');
}

/**
 * Run a write for every item, a few at a time. One failure does not lose the
 * others; a refusal (no plan) stops the lot, since each next one would be
 * refused too.
 */
async function writeEach(items, write) {
  const result = { done: 0, failed: 0, refused: false };
  const queue = [...items];
  const worker = async () => {
    while (queue.length && !result.refused) {
      const item = queue.shift();
      try {
        // eslint-disable-next-line no-await-in-loop
        await write(item);
        result.done += 1;
      } catch (err) {
        result.failed += 1;
        if (isPlanRefused(err)) result.refused = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, worker));
  result.failed += queue.length;
  return result;
}

/** Plan the same session again on each of `dates`. Days that already have it are left alone. */
export async function repeatPlan(plan, dates, seriesId) {
  if (!dates.length) return { done: 0, failed: 0, refused: false };
  const athleteId = plan.athleteId || null;
  let taken = new Set();
  try {
    taken = takenDays(await getPlannedWorkouts(
      { from: dates[0], to: dates[dates.length - 1], ...(athleteId ? { athleteId } : {}) },
      { force: true },
    ), plan);
  } catch { /* the check is a courtesy; planning goes ahead without it */ }
  const missing = dates.filter((d) => !taken.has(d));
  const result = await writeEach(missing, async (date) => {
    notifyPlannedWorkoutUpdated(
      await createPlannedWorkout(repeatPayload(plan, date, seriesId), athleteId, { inline: true }),
    );
  });
  return { ...result, done: result.done + (dates.length - missing.length) };
}

/** The later, still open sessions of the series this plan belongs to. */
export async function loadFollowing(plan) {
  const day = planDateKey(plan?.date);
  if (!plan?.seriesId || !day) return [];
  const list = await getPlannedWorkouts({
    from: addDays(day, 1),
    to: addDays(day, 800),
    ...(plan.athleteId ? { athleteId: plan.athleteId } : {}),
  }, { force: true });
  return followingInSeries(list, plan);
}

/** Make the following sessions read like this one. Each keeps its own day. */
export function applyToFollowing(plan, following) {
  const payload = sharedPayload(plan);
  return writeEach(following, async (p) => {
    notifyPlannedWorkoutUpdated(
      await updatePlannedWorkout(p._id, payload, plan.athleteId || null, { inline: true }),
    );
  });
}

export function deleteFollowing(plan, following) {
  return writeEach(following, async (p) => {
    await deletePlannedWorkout(p._id, plan.athleteId || null);
    notifyPlannedWorkoutDeleted(p._id);
  });
}
