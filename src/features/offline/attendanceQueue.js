import { db } from './shared';
import {
  createAddSingle,
  createGetUnsynced,
  createCountUnsynced,
  createMarkFailed,
  createRemove,
} from './queueHelpers';

const TABLE = 'offline_attendance';

export const addOfflineAttendance = createAddSingle(TABLE);
export const getUnsyncedOfflineAttendance = createGetUnsynced(TABLE);
export const countUnsyncedOfflineAttendance = createCountUnsynced(TABLE);
export const markOfflineAttendanceFailed = createMarkFailed(TABLE);
export const removeOfflineAttendance = createRemove(TABLE);

export async function getOfflineAttendanceInRange(startIso, endIso) {
  try {
    const rows = await db
      .table(TABLE)
      .where('attendance_time')
      .between(String(startIso || ''), String(endIso || ''), true, true)
      .toArray();
    return (rows || []).map((r) => ({
      id: r.local_id,
      employee_name: r.employee_name,
      shift_type: r.shift_type,
      location: r.location || {},
      is_tardy: Boolean(r.is_tardy),
      attendance_time: r.attendance_time,
      _offline: true,
    }));
  } catch (e) {
    console.warn('[offlineDB] getOfflineAttendanceInRange failed:', e);
    return [];
  }
}
