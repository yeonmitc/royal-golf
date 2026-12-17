import { sbInsert, sbSelect } from '../../db/supabaseRest';
import { createSyncLoop } from './queueHelpers';
import {
  getUnsyncedOfflineAttendance,
  removeOfflineAttendance,
  markOfflineAttendanceFailed,
} from './attendanceQueue';

export const syncOfflineAttendanceToServer = createSyncLoop({
  queueName: 'attendance records',
  getPending: getUnsyncedOfflineAttendance,
  removeItem: (r) => removeOfflineAttendance(r.local_id),
  markFailed: (r, msg) => markOfflineAttendanceFailed(r.local_id, msg),
  async processItem(r) {
    const filters = [
      { column: 'employee_name', op: 'eq', value: r.employee_name },
      { column: 'attendance_time', op: 'eq', value: r.attendance_time },
    ];
    const existing = await sbSelect('attendance_logs', { select: 'id', filters, limit: 1 });
    if (!existing?.length) {
      await sbInsert('attendance_logs', [{
        employee_name: r.employee_name, shift_type: r.shift_type,
        location: r.location || {}, is_tardy: Boolean(r.is_tardy),
        attendance_time: r.attendance_time,
      }], { returning: 'minimal' });
    }
  },
  async verifyItem(r) {
    const filters = [
      { column: 'employee_name', op: 'eq', value: r.employee_name },
      { column: 'attendance_time', op: 'eq', value: r.attendance_time },
    ];
    const confirmed = await sbSelect('attendance_logs', { select: 'id', filters, limit: 1 });
    if (!confirmed?.length) throw new Error('Attendance could not be verified on the server.');
  },
});
