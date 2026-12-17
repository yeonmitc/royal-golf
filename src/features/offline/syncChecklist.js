import { sbUpsert, sbSelect } from '../../db/supabaseRest';
import { createSyncLoop } from './queueHelpers';
import {
  getUnsyncedOfflineChecklist,
  removeOfflineChecklist,
  markOfflineChecklistFailed,
} from './checklistQueue';

const stableJson = (value) => JSON.stringify(value, (_, current) =>
  current && !Array.isArray(current) && typeof current === 'object'
    ? Object.fromEntries(Object.entries(current).sort(([left], [right]) => left.localeCompare(right)))
    : current);

export const syncOfflineChecklistToServer = createSyncLoop({
  queueName: 'checklists',
  getPending: getUnsyncedOfflineChecklist,
  removeItem: (r) => removeOfflineChecklist(r.key),
  markFailed: (r, msg) => markOfflineChecklistFailed(r.key, msg),
  async processItem(r) {
    if (r.type !== 'daily') throw new Error('Unsupported offline checklist type.');
    await sbUpsert('checklist_daily', [r.payload], { onConflict: 'check_date', returning: 'minimal' });
  },
  async verifyItem(r) {
    const confirmed = await sbSelect('checklist_daily', {
      select: 'check_date,total_count,employees',
      filters: [{ column: 'check_date', op: 'eq', value: r.payload.check_date }],
      limit: 1,
    });
    if (!confirmed?.length || Number(confirmed[0].total_count) !== Number(r.payload.total_count)
      || stableJson(confirmed[0].employees) !== stableJson(r.payload.employees)) {
      throw new Error('Checklist could not be verified on the server.');
    }
  },
});
