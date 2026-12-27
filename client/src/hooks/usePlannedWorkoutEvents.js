import { useEffect } from 'react';
import { removePlannedWorkoutFromList, upsertPlannedWorkoutList } from '../utils/activityEventPatches';

/** Keep a page's list of plans in step with plans written anywhere else in the app. */
export function usePlannedWorkoutEvents(setPlanned) {
  useEffect(() => {
    const onUpdated = (e) => {
      const planned = e?.detail?.planned;
      if (planned?._id) setPlanned((prev) => upsertPlannedWorkoutList(prev, planned));
    };
    const onDeleted = (e) => {
      const id = e?.detail?.id;
      if (id) setPlanned((prev) => removePlannedWorkoutFromList(prev, id));
    };
    window.addEventListener('plannedWorkoutUpdated', onUpdated);
    window.addEventListener('plannedWorkoutDeleted', onDeleted);
    return () => {
      window.removeEventListener('plannedWorkoutUpdated', onUpdated);
      window.removeEventListener('plannedWorkoutDeleted', onDeleted);
    };
  }, [setPlanned]);
}
