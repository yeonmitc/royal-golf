import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from '../components/common/Button';
import Input from '../components/common/Input';
import Modal from '../components/common/Modal';
import { useToast } from '../context/ToastContext';
import { sbDelete, sbInsert, sbSelect, sbUpdate } from '../db/supabaseRest';
import { useEmployees } from '../features/employees/employeesHooks';
import { readFileDatabase } from '../features/offline/fileDatabase';
import { getMeta } from '../features/offline/offlineDB';
import { isBrowserOnline } from '../features/offline/networkUtils';
import { fetchReferenceExchangeRates, getShopExchangeRatesLocalFirst, readShopExchangeRates, saveShopExchangeRates, updateShopExchangeRates } from '../features/sales/shopExchangeRates';
import { getThreeStaffDailyRate, getThreeStaffShiftsForDate, getWeekendNewShiftsForDate } from '../features/employees/threeStaffSchedule';
import { useAdminStore } from '../store/adminStore';
import { normalizeAppError } from '../utils/errorHandler';

export default function SchedulerPage() {
  const { showToast, showToastTyped } = useToast();
  const isAdmin = useAdminStore((s) => s.isAuthorized());
  const { data: employees = [] } = useEmployees();
  const [shopRates, setShopRates] = useState(readShopExchangeRates);
  const [rateLoading, setRateLoading] = useState(false);
  const [rateError, setRateError] = useState('');
  const [rateSaving, setRateSaving] = useState(false);
  const refreshReferenceRates = useCallback(async () => {
    if (!isBrowserOnline()) return;
    setRateLoading(true);
    setRateError('');
    try {
      const reference = await fetchReferenceExchangeRates();
      const saved = readShopExchangeRates();
      saveShopExchangeRates({ ...saved, reference });
      setShopRates((current) => ({ ...current, reference }));
    } catch {
      setRateError('기준 환율을 가져오지 못했습니다. 인터넷 연결을 확인해 주세요.');
    } finally {
      setRateLoading(false);
    }
  }, []);
  useEffect(() => {
    let active = true;
    getShopExchangeRatesLocalFirst()
      .then((rates) => { if (active) setShopRates(rates); })
      .catch(() => { if (active) setRateError('Shop 환율을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'); });
    return () => { active = false; };
  }, []);
  const saveRates = async () => {
    if (rateSaving) return;
    const admin = useAdminStore.getState();
    if (!admin.isAuthorized()) {
      setRateError('관리자 모드를 다시 활성화해 주세요.');
      return;
    }
    const krw = Number(shopRates.krw);
    const usd = Number(shopRates.usd);
    if (!(krw > 0 && usd > 0)) {
      setRateError('Shop 환율은 모두 0보다 커야 합니다.');
      return;
    }
    setRateSaving(true);
    setRateError('');
    try {
      const saved = await updateShopExchangeRates(krw, usd, admin.adminPassword);
      setShopRates((current) => ({ ...current, krw: saved.krw, usd: saved.usd }));
      showToast('Shop 환율을 저장했습니다.');
    } catch {
      setRateError('환율을 저장하지 못했습니다. 서버 연결과 관리자 설정을 확인해 주세요.');
    } finally {
      setRateSaving(false);
    }
  };

  const toDateKey = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const parseDateKey = (key) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || '').trim());
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const dt = new Date(y, mo, d);
    if (Number.isNaN(dt.getTime())) return null;
    return dt;
  };

  const parseMonthKey = (key) => {
    const m = /^(\d{4})-(\d{2})$/.exec(String(key || '').trim());
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const dt = new Date(y, mo, 1);
    if (Number.isNaN(dt.getTime())) return null;
    return dt;
  };

  const toMonthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

  const addDays = (d, days) => {
    const x = new Date(d);
    x.setDate(x.getDate() + days);
    return x;
  };

  const getWeekMonday = (d) => {
    const base = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const dow = base.getDay();
    const diff = (dow + 6) % 7;
    base.setDate(base.getDate() - diff);
    return base;
  };

  const getWeekIndex = (monday, employeeCount) => {
    const epochMonday = new Date(1970, 0, 5);
    const a = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate()).getTime();
    const b = epochMonday.getTime();
    const weeks = Math.floor((a - b) / (7 * 24 * 60 * 60 * 1000));
    return Math.abs(weeks) % employeeCount;
  };

  const isPeakDay = (d) => {
    const dow = d.getDay();
    return dow === 5 || dow === 6 || dow === 0;
  };

  const parseHoursValue = (value) => {
    const n = Number(String(value ?? '').trim());
    if (!Number.isFinite(n)) return null;
    const rounded = Math.round(n * 2) / 2;
    if (rounded <= 0) return null;
    return rounded;
  };

  const timeToMinutes = (value) => {
    const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || '').trim());
    if (!m) return null;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  };

  const minutesToTimeLabel = (minutes) => {
    if (!Number.isFinite(minutes)) return '';
    const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440;
    const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
    const mm = String(normalized % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  };

  const getManualRangeLabel = (startTime, hours) => {
    const startMinutes = timeToMinutes(startTime);
    const parsedHours = parseHoursValue(hours);
    if (startMinutes == null || !parsedHours) return '';
    const endMinutes = startMinutes + parsedHours * 60;
    return `${minutesToTimeLabel(startMinutes)} - ${minutesToTimeLabel(endMinutes)}`;
  };

  const shiftTimeLabel = (d, shift) => {
    const peak = isPeakDay(d);
    if (shift === 'all_day') return '07:00 - 16:00';
    if (shift === 'morning') return peak ? '06:00 - 12:30' : '06:00 - 12:00';
    if (shift === 'manual') return 'manual';
    return peak ? '10:30 - 17:00' : '11:30 - 17:00';
  };

  const [isMobile, setIsMobile] = useState(false);
  const [monthFullscreenOpen, setMonthFullscreenOpen] = useState(false);
  useEffect(() => {
    const checkMobile = () => {
      const ua = navigator.userAgent;
      const isMobileUA =
        /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Tablet|Kindle|Silk|PlayBook/i.test(
          ua
        );
      const isIOSDesktop = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
      setIsMobile(isMobileUA || isIOSDesktop || window.innerWidth < 640);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const [monthStr, setMonthStr] = useState(() => toMonthKey(new Date()));
  const monthDate = useMemo(
    () => parseMonthKey(monthStr) || new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    [monthStr]
  );
  const monthStart = useMemo(
    () => new Date(monthDate.getFullYear(), monthDate.getMonth(), 1),
    [monthDate]
  );
  const monthEnd = useMemo(
    () => new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0),
    [monthDate]
  );
  const monthStartKey = toDateKey(monthStart);
  const monthEndKey = toDateKey(monthEnd);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState([]);
  const [selectedShift, setSelectedShift] = useState('morning');
  const [manualStartTime, setManualStartTime] = useState('07:00');
  const [manualHours, setManualHours] = useState('9');
  const [manualPreset, setManualPreset] = useState('custom');
  const [manualScheduleAvailable, setManualScheduleAvailable] = useState(true);
  const [selectedDateKey, setSelectedDateKey] = useState(() => toDateKey(new Date()));
  const [copiedDay, setCopiedDay] = useState(null);
  const [dragOverDateKey, setDragOverDateKey] = useState(null);
  const [payrollStartDate, setPayrollStartDate] = useState('');
  const [holidays, setHolidays] = useState(null);
  const [holidayError, setHolidayError] = useState('');
  const [payrollError, setPayrollError] = useState('');
  const [payrollCalculating, setPayrollCalculating] = useState(false);
  const payrollResultRef = useRef(null);
  useEffect(() => {
    if (!isBrowserOnline()) {
      setHolidays(new Map());
      return;
    }
    sbSelect('scheduler_holidays', { select: 'holiday_date,name,holiday_type,scope', limit: 500 })
      .then((data) => setHolidays(new Map((data || []).map((row) => [row.holiday_date, row]))))
      .catch(() => setHolidayError('공휴일 정보를 불러오지 못했습니다. 페이지를 새로고침해 주세요.'));
  }, []);
  const [payrollResult, setPayrollResult] = useState(null);
  useEffect(() => {
    if (isMobile && payrollResult) {
      requestAnimationFrame(() => payrollResultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  }, [isMobile, payrollResult]);
  const [janiceCopyText, setJaniceCopyText] = useState('');
  const [berlynCopyText, setBerlynCopyText] = useState('');
  const [thirdCopyText, setThirdCopyText] = useState('');
  const [payrollExtras, setPayrollExtras] = useState({});
  const [manualHolidayDays, setManualHolidayDays] = useState({});
  const [payrollSaving, setPayrollSaving] = useState(false);
  const extraDescription = (extra) => extra.description === 'Other'
    ? String(extra.customDescription || '').trim()
    : String(extra.description || '').trim();
  const getPayrollExtra = (name) => (payrollExtras[name] || []).reduce(
    (sum, extra) => sum + (extraDescription(extra) ? Math.max(0, Number(extra.amount) || 0) : 0), 0
  );
  const payrollExtrasIncomplete = Object.values(payrollExtras).some((rows) =>
    rows.some((extra) => !extraDescription(extra) || !(Number(extra.amount) > 0))
  );
  const getPayrollTotal = (name) =>
    (payrollResult?.employees[name]?.totalPay || 0) + (manualHolidayDays[name] || 0) * 150 + getPayrollExtra(name);
  const withPayrollExtras = (detail, name) => {
    const manualDays = manualHolidayDays[name] || 0;
    let text = detail;
    if (manualDays > 0) {
      const totalDays = (payrollResult?.employees[name]?.holidayDays || 0) + manualDays;
      const holidayLine = `Holiday extra\n₱150 × ${totalDays} days = ₱${(totalDays * 150).toLocaleString()}`;
      const automaticLine = /Holiday extra\n₱150 × \d+ days = ₱[\d,]+(?: \([^\n]*\))?/;
      if (automaticLine.test(text)) {
        text = text.replace(automaticLine, (line) => {
          const dates = line.match(/\(([^\n]*)\)$/)?.[1];
          return `${holidayLine} (${[dates, `${manualDays} manual`].filter(Boolean).join(', ')})`;
        });
      } else {
        text = text.replace('(No schedules found in this period)\n', '');
        text = text.replace(/Total = ₱[\d,]+/, `${holidayLine} (${manualDays} manual)\n\nTotal = ₱0`);
      }
    }
    const additions = (payrollExtras[name] || [])
      .filter((extra) => extraDescription(extra) && Number(extra.amount) > 0)
      .map((extra) => `${extraDescription(extra)} = ₱${Number(extra.amount).toLocaleString()}`);
    if (!additions.length && !manualDays) return text;
    return text.replace(/Total = ₱[\d,]+/, () => `${additions.length ? `${additions.join('\n')}\n\n` : ''}Total = ₱${getPayrollTotal(name).toLocaleString()}`);
  };
  const updatePayrollExtra = (name, index, field, value) => {
    setPayrollExtras((current) => ({
      ...current,
      [name]: current[name].map((extra, i) => i === index ? { ...extra, [field]: value } : extra),
    }));
  };
  const [paidPeriods, setPaidPeriods] = useState([]);
  const [paidPeriodsLoaded, setPaidPeriodsLoaded] = useState(false);
  const [payrollExpenseExists, setPayrollExpenseExists] = useState(false);
  const [payrollExpenseChecking, setPayrollExpenseChecking] = useState(false);

  useEffect(() => {
    if (paidPeriodsLoaded) return;
    if (!isBrowserOnline()) {
      setPaidPeriodsLoaded(true);
      return;
    }
    sbSelect('payroll_paid_periods', {
      select: 'pay_date,period_start,period_end',
      limit: 500,
    })
      .then(async (data) => {
        if (Array.isArray(data)) {
          const salaryCategories = await sbSelect('expense_categories', {
            select: 'id',
            filters: [{ column: 'name', op: 'eq', value: '직원 월급' }],
            limit: 1,
          });
          const salaryCategoryId = salaryCategories?.[0]?.id;
          const salaryExpenses = salaryCategoryId
            ? await sbSelect('expenses', {
                select: 'title,expense_date',
                filters: [{ column: 'category_id', op: 'eq', value: salaryCategoryId }],
              })
            : [];
          const validPaidPeriods = data
            .filter((period) => {
              const range = `${period.period_start.slice(5).replace('-', '/')}-${period.period_end.slice(5).replace('-', '/')}`;
              const legacyRange = `${period.period_start.slice(5).replace('-', '/')} - ${period.period_end.slice(5).replace('-', '/')}`;
              return salaryExpenses.some((expense) =>
                expense.expense_date === period.period_start &&
                (expense.title?.startsWith(range) || expense.title?.startsWith(legacyRange))
              );
            })
            .map((r) => ({
              payDate: r.pay_date,
              startDate: r.period_start,
              endDate: r.period_end,
            }));
          setPaidPeriods(validPaidPeriods);
          const latestEndDate = validPaidPeriods.reduce(
            (latest, period) => period.endDate > latest ? period.endDate : latest, ''
          );
          if (latestEndDate) {
            const nextStartDate = new Date(`${latestEndDate}T00:00:00Z`);
            nextStartDate.setUTCDate(nextStartDate.getUTCDate() + 1);
            setPayrollStartDate((current) => current || nextStartDate.toISOString().slice(0, 10));
          }
        }
        setPaidPeriodsLoaded(true);
      })
      .catch(() => setPaidPeriodsLoaded(true));
  }, [paidPeriodsLoaded]);

  const formatDateLabel = (dateKey) => {
    const d = parseDateKey(dateKey);
    if (!d) return dateKey;
    const monthNames = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];
    const day = d.getDate();
    const suffix =
      day === 1 || day === 21 || day === 31
        ? 'st'
        : day === 2 || day === 22
          ? 'nd'
          : day === 3 || day === 23
            ? 'rd'
            : 'th';
    return `${monthNames[d.getMonth()]} ${day}${suffix}`;
  };

  const calculatePayroll = async (startDateStr) => {
    if (!startDateStr || !holidays) return null;
    const startDate = parseDateKey(startDateStr);
    if (!startDate) return null;

    let berlynEmp = null;
    let janiceEmp = null;
    let thirdEmp = null;
    (employees || []).forEach((e) => {
      const key = normalizeName(e?.english_name || '');
      if (key === 'berlyn') berlynEmp = e;
      if (key === 'janice') janiceEmp = e;
      if (!thirdEmp && key !== 'berlyn' && key !== 'janice' && e?.id) thirdEmp = e;
    });

    if (!berlynEmp || !janiceEmp) return null;

    // Fetch schedule data for the 14-day payroll period
    const endDateKey = toDateKey(addDays(startDate, 13));
    let payrollRows = [];
    try {
      payrollRows = await sbSelect('employee_schedules', {
        select: 'id,employee_id,work_date,shift_type,manual_start_time,manual_hours',
        filters: [
          { column: 'work_date', op: 'gte', value: startDateStr },
          { column: 'work_date', op: 'lte', value: endDateKey },
        ],
        orders: [{ column: 'work_date', ascending: true }],
        limit: 500,
      });
      if (!Array.isArray(payrollRows)) payrollRows = [];
    } catch {
      setPayrollError('근무 기록을 불러오지 못했습니다. 다시 계산해 주세요.');
      return null;
    }

    const getEntryHours = (row, date) => {
      const shiftType = String(row.shift_type || '');
      if (shiftType === 'manual') {
        const h = Number(row.manual_hours || 0);
        return h > 0 ? h : 0;
      }
      if (shiftType === 'all_day') return 9;
      if (shiftType === 'morning') {
        return isPeakDay(date) ? 6.5 : 6;
      }
      if (shiftType === 'evening') {
        return isPeakDay(date) ? 6.5 : 5.5;
      }
      return 0;
    };

    let berlynSoloUnits = 0;
    let janiceSoloUnits = 0;
    let berlynTenHourUnits = 0;
    let janiceTenHourUnits = 0;
    let berlynSharedUnits = 0;
    let janiceSharedUnits = 0;
    let thirdSoloUnits = 0;
    let thirdTenHourUnits = 0;
    let thirdSharedUnits = 0;
    const janiceHolidayDates = [];
    const berlynHolidayDates = [];
    const thirdHolidayDates = [];

    for (let i = 0; i < 14; i++) {
      const d = addDays(startDate, i);
      const dateKey = toDateKey(d);

      const dayList = payrollRows.filter((r) => r.work_date === dateKey);
      const berlynEntries = dayList.filter((r) => String(r.employee_id) === String(berlynEmp.id));
      const janiceEntries = dayList.filter((r) => String(r.employee_id) === String(janiceEmp.id));
      const thirdEntries = thirdEmp
        ? dayList.filter((r) => String(r.employee_id) === String(thirdEmp.id))
        : [];
      // 근무시간에 따라 8시간 미만 ₱500, 8~10시간 미만 ₱650, 10시간 이상 ₱750.
      berlynEntries.forEach((r) => {
        const h = getEntryHours(r, d);
        const rate = getThreeStaffDailyRate(h);
        if (rate === 750) berlynTenHourUnits++;
        else if (rate === 650) berlynSoloUnits++;
        else if (rate === 500) berlynSharedUnits++;
      });
      janiceEntries.forEach((r) => {
        const h = getEntryHours(r, d);
        const rate = getThreeStaffDailyRate(h);
        if (rate === 750) janiceTenHourUnits++;
        else if (rate === 650) janiceSoloUnits++;
        else if (rate === 500) janiceSharedUnits++;
      });
      thirdEntries.forEach((r) => {
        const h = getEntryHours(r, d);
        const rate = getThreeStaffDailyRate(h);
        if (rate === 750) thirdTenHourUnits++;
        else if (rate === 650) thirdSoloUnits++;
        else if (rate === 500) thirdSharedUnits++;
      });
      if (holidays.has(dateKey)) {
        if (berlynEntries.some((r) => getThreeStaffDailyRate(getEntryHours(r, d)) > 0)) berlynHolidayDates.push(dateKey);
        if (janiceEntries.some((r) => getThreeStaffDailyRate(getEntryHours(r, d)) > 0)) janiceHolidayDates.push(dateKey);
        if (thirdEntries.some((r) => getThreeStaffDailyRate(getEntryHours(r, d)) > 0)) thirdHolidayDates.push(dateKey);
      }
    }

    const SHARED_RATE = 500;
    const SOLO_RATE = 650;
    const TEN_HOUR_RATE = 750;
    const HOLIDAY_RATE = 150;

    const jHoliday = janiceHolidayDates.length;
    const bHoliday = berlynHolidayDates.length;
    const tHoliday = thirdHolidayDates.length;

    const janiceSharedPay = janiceSharedUnits * SHARED_RATE;
    const janiceSoloPay = janiceSoloUnits * SOLO_RATE;
    const janiceTenHourPay = janiceTenHourUnits * TEN_HOUR_RATE;
    const janiceHolidayPay = jHoliday * HOLIDAY_RATE;
    const janiceTotal = janiceSharedPay + janiceSoloPay + janiceTenHourPay + janiceHolidayPay;

    const berlynSharedPay = berlynSharedUnits * SHARED_RATE;
    const berlynSoloPay = berlynSoloUnits * SOLO_RATE;
    const berlynTenHourPay = berlynTenHourUnits * TEN_HOUR_RATE;
    const berlynHolidayPay = bHoliday * HOLIDAY_RATE;
    const berlynTotal = berlynSharedPay + berlynSoloPay + berlynTenHourPay + berlynHolidayPay;
    const thirdSharedPay = thirdSharedUnits * SHARED_RATE;
    const thirdSoloPay = thirdSoloUnits * SOLO_RATE;
    const thirdTenHourPay = thirdTenHourUnits * TEN_HOUR_RATE;
    const thirdHolidayPay = tHoliday * HOLIDAY_RATE;
    const thirdTotal = thirdSharedPay + thirdSoloPay + thirdTenHourPay + thirdHolidayPay;

    const endDate = toDateKey(addDays(startDate, 13));
    const payDate = toDateKey(addDays(startDate, 14));

    const startLabel = formatDateLabel(startDateStr);
    const endLabel = formatDateLabel(endDate);
    const startMonth = startLabel.split(' ')[0];
    const endMonth = endLabel.split(' ')[0];
    const periodLabel =
      startMonth === endMonth
        ? `${startLabel} - ${endLabel.split(' ').slice(1).join(' ')}`
        : `${startLabel} - ${endLabel}`;

    const buildDetailText = (
      empName,
      sharedUnits,
      soloUnits,
      tenHourUnits,
      holidayDates,
      sharedPayAmt,
      soloPayAmt,
      tenHourPayAmt,
      holidayPayAmt,
      totalPayAmt
    ) => {
      const hDays = holidayDates.length;
      const lines = [empName, ''];
      if (sharedUnits > 0 || soloUnits > 0 || tenHourUnits > 0 || hDays > 0) {
        if (sharedUnits > 0) {
          lines.push(`₱500 × ${sharedUnits} = ₱${sharedPayAmt.toLocaleString()}`);
        }
        if (soloUnits > 0) {
          lines.push(`₱650 × ${soloUnits} = ₱${soloPayAmt.toLocaleString()}`);
        }
        if (tenHourUnits > 0) {
          lines.push(`₱750 × ${tenHourUnits} = ₱${tenHourPayAmt.toLocaleString()}`);
        }
        if (hDays > 0) {
          lines.push('Holiday extra');
          const dates = holidayDates.map((date) => date.slice(5).replace('-', '/')).join(', ');
          lines.push(`₱150 × ${hDays} days = ₱${holidayPayAmt.toLocaleString()} (${dates})`);
        }
        lines.push('');
        lines.push(`Total = ₱${totalPayAmt.toLocaleString()}`);
      } else {
        lines.push('(No schedules found in this period)');
        lines.push('');
        lines.push('Total = ₱0');
      }
      return lines.join('\n');
    };

    const janiceDetail = buildDetailText(
      'Janice',
      janiceSharedUnits,
      janiceSoloUnits,
      janiceTenHourUnits,
      janiceHolidayDates,
      janiceSharedPay,
      janiceSoloPay,
      janiceTenHourPay,
      janiceHolidayPay,
      janiceTotal
    );
    const berlynDetail = buildDetailText(
      'Berlyn',
      berlynSharedUnits,
      berlynSoloUnits,
      berlynTenHourUnits,
      berlynHolidayDates,
      berlynSharedPay,
      berlynSoloPay,
      berlynTenHourPay,
      berlynHolidayPay,
      berlynTotal
    );
    const thirdName = thirdEmp?.english_name || 'Employee 3';
    const thirdDetail = thirdEmp
      ? buildDetailText(
          thirdName,
          thirdSharedUnits,
          thirdSoloUnits,
          thirdTenHourUnits,
          thirdHolidayDates,
          thirdSharedPay,
          thirdSoloPay,
          thirdTenHourPay,
          thirdHolidayPay,
          thirdTotal
        )
      : '';

    return {
      employees: {
        Janice: {
          sharedDays: janiceSharedUnits,
          soloDays: janiceSoloUnits,
          tenHourDays: janiceTenHourUnits,
          holidayDays: jHoliday,
          sharedPay: janiceSharedPay,
          soloPay: janiceSoloPay,
          tenHourPay: janiceTenHourPay,
          holidayPay: janiceHolidayPay,
          totalPay: janiceTotal,
        },
        Berlyn: {
          sharedDays: berlynSharedUnits,
          soloDays: berlynSoloUnits,
          tenHourDays: berlynTenHourUnits,
          holidayDays: bHoliday,
          sharedPay: berlynSharedPay,
          soloPay: berlynSoloPay,
          tenHourPay: berlynTenHourPay,
          holidayPay: berlynHolidayPay,
          totalPay: berlynTotal,
        },
        ...(thirdEmp
          ? {
              [thirdName]: {
                sharedDays: thirdSharedUnits,
                soloDays: thirdSoloUnits,
                tenHourDays: thirdTenHourUnits,
                holidayDays: tHoliday,
                sharedPay: thirdSharedPay,
                soloPay: thirdSoloPay,
                tenHourPay: thirdTenHourPay,
                holidayPay: thirdHolidayPay,
                totalPay: thirdTotal,
              },
            }
          : {}),
      },
      sharedDays: Math.max(janiceSharedUnits, berlynSharedUnits),
      startDate: startDateStr,
      endDate,
      payDate,
      periodLabel,
      janiceDetail,
      berlynDetail,
      thirdDetail,
      thirdName,
    };
  };

  const normalizeName = (s) =>
    String(s || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '');

  const employeeOptions = useMemo(() => {
    return (employees || [])
      .slice()
      .sort((a, b) => String(a?.english_name || '').localeCompare(String(b?.english_name || '')));
  }, [employees]);

  const thirdEmployee = useMemo(
    () =>
      (employees || []).find((employee) => {
        const name = normalizeName(employee?.english_name || '');
        return employee?.id && name !== 'janice' && name !== 'berlyn';
      }),
    [employees]
  );

  const employeeNameById = useMemo(() => {
    const m = new Map();
    (employees || []).forEach((e) => {
      if (!e?.id) return;
      m.set(e.id, String(e.english_name || '').trim() || e.id);
    });
    return m;
  }, [employees]);

  const employeeKeyById = useMemo(() => {
    const m = new Map();
    (employees || []).forEach((e) => {
      if (!e?.id) return;
      m.set(e.id, normalizeName(e.english_name));
    });
    return m;
  }, [employees]);

  const loadMonth = useCallback(async () => {
    const loadCachedMonth = async () => {
      const snapshot = await readFileDatabase().catch(() => null);
      const schedules = Array.isArray(snapshot?.schedules) ? snapshot.schedules : await getMeta('schedules_cache');
      if (!Array.isArray(schedules)) return false;
      setManualScheduleAvailable(true);
      setRows(schedules.filter((row) => row.work_date >= monthStartKey && row.work_date <= monthEndKey));
      return true;
    };
    try {
      setLoading(true);
      if (!isBrowserOnline()) {
        if (await loadCachedMonth()) return;
        throw new Error('SCHEDULE_CACHE_MISSING');
      }
      const baseQuery = {
        filters: [
          { column: 'work_date', op: 'gte', value: monthStartKey },
          { column: 'work_date', op: 'lte', value: monthEndKey },
        ],
        orders: [
          { column: 'work_date', ascending: true },
          { column: 'shift_type', ascending: true },
        ],
        limit: 3000,
      };
      try {
        const data = await sbSelect('employee_schedules', {
          select: 'id,employee_id,work_date,shift_type,manual_start_time,manual_hours',
          ...baseQuery,
        });
        setManualScheduleAvailable(true);
        setRows(Array.isArray(data) ? data : []);
      } catch (innerError) {
        const innerMsg = String(innerError?.message || innerError || '').toLowerCase();
        const missingManualColumn =
          innerMsg.includes('manual_start_time') || innerMsg.includes('manual_hours');
        if (!missingManualColumn) throw innerError;

        const legacyData = await sbSelect('employee_schedules', {
          select: 'id,employee_id,work_date,shift_type',
          ...baseQuery,
        });
        setManualScheduleAvailable(false);
        setRows(
          (Array.isArray(legacyData) ? legacyData : []).map((row) => ({
            ...row,
            manual_start_time: null,
            manual_hours: null,
          }))
        );
      }
    } catch (e) {
      const msg = String(e?.message || e);
      if (!isBrowserOnline() || /failed to fetch|networkerror|load failed|offline_backend_unreachable/i.test(msg)) {
        try {
          if (await loadCachedMonth()) return;
        } catch (cacheError) {
          console.warn('[Scheduler] Local schedule unavailable:', cacheError);
        }
      }
      if (msg === 'SUPABASE_CONFIG_MISSING') {
        showToast(
          'Supabase 설정이 없습니다. .env에 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY를 넣어주세요.'
        );
        return;
      }
      console.error(e);
      showToastTyped(normalizeAppError(e, { code: 'SCHEDULE_FETCH_FAILED', fallbackMessage: 'Schedule data could not be loaded.' }));
    } finally {
      setLoading(false);
    }
  }, [monthStartKey, monthEndKey, showToast, showToastTyped]);

  useEffect(() => {
    void loadMonth();
  }, [loadMonth]);

  const scheduleByDate = useMemo(() => {
    const m = new Map();
    rows.forEach((r) => {
      const k = String(r.work_date || '');
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    });
    const order = { morning: 0, all_day: 1, evening: 2, manual: 3 };
    m.forEach((list, dateKey) => {
      const day = new Date(`${dateKey}T00:00:00`).getDay();
      const eveningStart = [0, 5, 6].includes(day) ? 630 : 690;
      const startMinutes = (row) => {
        const shiftType = String(row.shift_type || '');
        if (shiftType === 'morning') return 360;
        if (shiftType === 'all_day') return 420;
        if (shiftType === 'evening') return eveningStart;
        if (shiftType === 'manual') {
          const match = /^(\d{2}):(\d{2})/.exec(String(row.manual_start_time || ''));
          return match ? Number(match[1]) * 60 + Number(match[2]) : Infinity;
        }
        return Infinity;
      };
      list.sort((a, b) => {
        const startDiff = startMinutes(a) - startMinutes(b);
        if (!Number.isNaN(startDiff) && startDiff !== 0) return startDiff;
        const ao = order[String(a.shift_type || '')] ?? 99;
        const bo = order[String(b.shift_type || '')] ?? 99;
        if (ao !== bo) return ao - bo;
        return String(a.employee_id || '').localeCompare(String(b.employee_id || ''));
      });
    });
    return m;
  }, [rows]);

  const getDayList = (dateKey) => scheduleByDate.get(dateKey) || [];

  // Resolve any shift_type to concrete start time & hours for a given date
  const resolveShiftToManual = (dateKey, shiftType) => {
    const d = new Date(dateKey + 'T00:00:00');
    const peak = isPeakDay(d);
    const st = String(shiftType || '');
    if (st === 'manual') return null; // already manual; caller uses row values
    if (st === 'all_day') return { manual_start_time: '07:00', manual_hours: 9 };
    if (st === 'morning') {
      return peak
        ? { manual_start_time: '06:00', manual_hours: 6.5 }
        : { manual_start_time: '06:00', manual_hours: 6 };
    }
    if (st === 'evening') {
      return peak
        ? { manual_start_time: '10:30', manual_hours: 6.5 }
        : { manual_start_time: '11:30', manual_hours: 5.5 };
    }
    return null;
  };

  const copyDay = (dateKey) => {
    const dayRows = getDayList(dateKey);
    if (!isAdmin || !dayRows.length) return;
    setCopiedDay({
      dateKey,
      schedules: dayRows.map((row) => {
        if (manualScheduleAvailable) {
          const resolved = resolveShiftToManual(dateKey, row.shift_type);
          return {
            employee_id: row.employee_id,
            shift_type: resolved ? 'manual' : row.shift_type,
            manual_start_time: resolved ? resolved.manual_start_time : row.manual_start_time,
            manual_hours: resolved ? resolved.manual_hours : row.manual_hours,
          };
        }
        return {
          employee_id: row.employee_id,
          shift_type: row.shift_type,
          manual_start_time: row.manual_start_time,
          manual_hours: row.manual_hours,
        };
      }),
    });
    showToast(`${dateKey} 스케줄 ${dayRows.length}건을 복사했습니다.`);
  };

  const pasteDay = async (dateKey) => {
    if (!isAdmin || !copiedDay || busy || loading) return;
    if (getDayList(dateKey).length) {
      showToast('스케줄이 없는 날짜에만 붙여넣을 수 있습니다.');
      return;
    }
    try {
      setBusy(true);
      const existing = await sbSelect('employee_schedules', {
        select: 'id',
        filters: [{ column: 'work_date', op: 'eq', value: dateKey }],
        limit: 1,
      });
      if (existing.length) {
        showToast('해당 날짜에 이미 스케줄이 있습니다. 새로고침 후 확인해주세요.');
        await loadMonth();
        return;
      }
      const payload = copiedDay.schedules.map((row) => ({
        employee_id: row.employee_id,
        work_date: dateKey,
        shift_type: row.shift_type,
        ...(manualScheduleAvailable
          ? { manual_start_time: row.manual_start_time, manual_hours: row.manual_hours }
          : {}),
      }));
      await sbInsert('employee_schedules', payload, { returning: 'minimal' });
      const saved = await sbSelect('employee_schedules', {
        select: 'id',
        filters: [{ column: 'work_date', op: 'eq', value: dateKey }],
        limit: payload.length + 1,
      });
      if (saved.length !== payload.length) throw new Error('SCHEDULE_PASTE_VERIFY_FAILED');
      await loadMonth();
      showToast(`${dateKey}에 스케줄 ${payload.length}건을 붙여넣었습니다.`);
    } catch (err) {
      console.error(err);
      showToastTyped(normalizeAppError(err, { code: 'SCHEDULE_UPDATE_FAILED', fallbackMessage: 'Schedule paste failed.' }));
      await loadMonth();
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!isAdmin || busy || loading) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;

      if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
        e.preventDefault();
        copyDay(selectedDateKey);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
        e.preventDefault();
        pasteDay(selectedDateKey);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAdmin, busy, loading, selectedDateKey, copiedDay]);

  const buildManualSchedulePayload = useCallback(() => {
    if (!manualScheduleAvailable) {
      return {
        ok: false,
        message: '현재 DB에는 manual schedule 컬럼이 없어 수동 스케줄을 사용할 수 없습니다.',
      };
    }
    const startTime = String(manualStartTime || '').trim();
    const hours = parseHoursValue(manualHours);
    if (!startTime || timeToMinutes(startTime) == null) {
      return { ok: false, message: '수동 스케줄 시작 시간을 입력해주세요.' };
    }
    if (!hours) {
      return { ok: false, message: '수동 스케줄 시간을 0.5시간 단위 이상으로 입력해주세요.' };
    }
    return {
      ok: true,
      values: {
        manual_start_time: startTime,
        manual_hours: hours,
      },
    };
  }, [manualHours, manualScheduleAvailable, manualStartTime]);

  const getScheduleTimeLabel = (date, row) => {
    const shiftType = String(row?.shift_type || '');
    if (shiftType === 'manual') {
      const label = getManualRangeLabel(row?.manual_start_time, row?.manual_hours);
      return label || '';
    }
    if (shiftType === 'FT-M') return '06:00 - 15:00';
    if (shiftType === 'FT-E') return '08:00 - 17:00';
    if (shiftType === 'M') return '06:00 - 12:00';
    if (shiftType === 'E') return '11:00 - 17:00';
    if (shiftType === 'F') return '07:00 - 16:00';
    return shiftTimeLabel(date, shiftType);
  };

  const getScheduleMetaLabel = (date, row) => getScheduleTimeLabel(date, row);

  const filterVisibleSchedules = useCallback(
    (list) => {
      if (isAdmin) return list || [];
      if (!employees || employees.length === 0) return [];
      return (list || []).filter((r) => employeeKeyById.get(r.employee_id) !== 'maeshi');
    },
    [isAdmin, employeeKeyById, employees]
  );

  const grid = useMemo(() => {
    const blanks = Array.from({ length: monthStart.getDay() }).map((_, i) => ({
      kind: 'blank',
      key: `b:${i}`,
    }));
    const daysInMonth = monthEnd.getDate();
    const days = Array.from({ length: daysInMonth }).map((_, i) => {
      const d = new Date(monthStart.getFullYear(), monthStart.getMonth(), i + 1);
      const dateKey = toDateKey(d);
      return { kind: 'day', date: d, dateKey, dayNum: i + 1, key: `d:${dateKey}` };
    });
    return blanks.concat(days);
  }, [monthStart, monthEnd]);

  const autoGenerateMonthForRange = async ({ startDate, endDate, startMorningKey, employeeIds, weekendNew = false }) => {
    const selectedIds = new Set(employeeIds.map(String));
    const staff = employeeOptions.filter(
      (employee) => employee?.id && employee?.english_name && selectedIds.has(String(employee.id))
    );
    if (staff.length === 0) {
      showToast('Auto month에 사용할 직원을 선택해주세요.');
      return;
    }
    if (staff.length > 3) {
      showToast('Auto month에는 직원을 최대 3명까지 선택할 수 있습니다.');
      return;
    }
    if (staff.length === 3 && !manualScheduleAvailable) {
      showToast('3인 자동 스케줄에는 수동 근무시간 저장 기능이 필요합니다.');
      return;
    }
    const startKey = toDateKey(startDate);
    const endKey = toDateKey(endDate);

    if (staff.length === 3) {
      const janice = staff.find((employee) => normalizeName(employee.english_name) === 'janice');
      const berlyn = staff.find((employee) => normalizeName(employee.english_name) === 'berlyn');
      const newEmployee = staff.find((employee) => normalizeName(employee.english_name) === 'new');
      if (weekendNew && (!janice || !berlyn || !newEmployee)) {
        showToast('Auto month - weekend에는 Janice, Berlyn, New를 선택해주세요.');
        return;
      }
      const cycleStaff = janice && berlyn
        ? [janice, berlyn, staff.find((employee) => employee.id !== janice.id && employee.id !== berlyn.id)]
        : staff;
      const existingRows = await sbSelect('employee_schedules', {
        select: 'employee_id,work_date,shift_type,manual_start_time,manual_hours',
        filters: [
          { column: 'work_date', op: 'gte', value: startKey },
          { column: 'work_date', op: 'lte', value: endKey },
        ],
        limit: 3000,
      });
      const existingByDate = new Map();
      (Array.isArray(existingRows) ? existingRows : []).forEach((row) => {
        const dayRows = existingByDate.get(row.work_date) || [];
        dayRows.push(row);
        existingByDate.set(row.work_date, dayRows);
      });

      const rowsToInsert = [];
      for (let d = new Date(startDate); d <= endDate; d = addDays(d, 1)) {
        const dateKey = toDateKey(d);
        const expected = (weekendNew ? getWeekendNewShiftsForDate : getThreeStaffShiftsForDate)(d, cycleStaff).map((slot) => ({
          employee_id: slot.employee.id,
          work_date: dateKey,
          shift_type: 'manual',
          manual_start_time: slot.start,
          manual_hours: slot.hours,
        }));
        const actual = existingByDate.get(dateKey) || [];
        const matches = (row, shift) =>
          String(row.employee_id) === String(shift.employee_id) &&
          row.shift_type === shift.shift_type &&
          String(row.manual_start_time || '').slice(0, 5) === shift.manual_start_time &&
          (weekendNew ? Number(row.manual_hours) === shift.manual_hours : Number(row.manual_hours) >= shift.manual_hours);
        if (actual.length > expected.length ||
            new Set(actual.map((row) => String(row.employee_id))).size !== actual.length ||
            actual.some((row) => !expected.some((shift) => matches(row, shift)))) {
          showToast(`기존 배정이 ${weekendNew ? '주말 신입' : '3인'} 규칙과 다릅니다: ${dateKey}. 해당 날짜를 수정하거나 월 초기화 후 다시 생성해주세요.`);
          return;
        }
        expected.forEach((shift) => {
          if (!actual.some((row) => matches(row, shift))) rowsToInsert.push(shift);
        });
      }
      if (rowsToInsert.length > 0) {
        await sbInsert('employee_schedules', rowsToInsert, { returning: 'minimal' });
      }
      showToast(`${weekendNew ? 'Auto month - weekend' : 'Auto'} 생성 완료 (빈칸만 채움): ${startKey} ~ ${endKey} (${rowsToInsert.length}건 추가)`);
      return;
    }

    const employeeIndex = (employee) =>
      Math.max(0, staff.findIndex((item) => String(item.id) === String(employee?.id)));
    const nextEmployee = (employee) => staff[(employeeIndex(employee) + 1) % staff.length];
    const defaultMorningForWeek = (monday) => staff[getWeekIndex(monday, staff.length)];

    const firstWeekMonday = getWeekMonday(startDate);
    const prevWeekMonday = addDays(firstWeekMonday, -7);
    const prevWeekStartKey = toDateKey(prevWeekMonday);
    const prevWeekEndKey = toDateKey(addDays(prevWeekMonday, 6));

    let firstWeekMorning = null;
    firstWeekMorning = staff.find((employee) => String(employee.id) === String(startMorningKey)) || null;
    try {
      const prevRows = await sbSelect('employee_schedules', {
        select: 'employee_id,work_date,shift_type,manual_start_time,manual_hours',
        filters: [
          { column: 'work_date', op: 'gte', value: prevWeekStartKey },
          { column: 'work_date', op: 'lte', value: prevWeekEndKey },
          { column: 'shift_type', op: 'eq', value: 'morning' },
        ],
        orders: [{ column: 'work_date', ascending: true }],
        limit: 50,
      });
      const hit = (Array.isArray(prevRows) ? prevRows : []).find(
        (r) => staff.some((employee) => String(r.employee_id) === String(employee.id))
      );
      if (hit) {
        const previousMorning = staff.find(
          (employee) => String(employee.id) === String(hit.employee_id)
        );
        if (previousMorning) firstWeekMorning = nextEmployee(previousMorning);
      }
    } catch {
      firstWeekMorning = null;
    }
    if (!firstWeekMorning) firstWeekMorning = defaultMorningForWeek(firstWeekMonday);

    const existingRows = await sbSelect('employee_schedules', {
      select: 'employee_id,work_date,shift_type,manual_start_time,manual_hours',
      filters: [
        { column: 'work_date', op: 'gte', value: startKey },
        { column: 'work_date', op: 'lte', value: endKey },
      ],
      limit: 3000,
    });
    const existingSet = new Set(
      (Array.isArray(existingRows) ? existingRows : []).map(
        (r) => `${String(r.work_date)}__${String(r.employee_id)}`
      )
    );
    const isExisting = (dateKey, empId) =>
      existingSet.has(`${String(dateKey)}__${String(empId)}`);

    const weekMorningByMondayKey = new Map();
    const rowsToInsert = [];
    for (let d = new Date(startDate); d <= endDate; d = addDays(d, 1)) {
      const dateKey = toDateKey(d);
      const dow = d.getDay();
      const weekMonday = getWeekMonday(d);
      const weekMondayKey = toDateKey(weekMonday);
      if (!weekMorningByMondayKey.has(weekMondayKey)) {
        const prevMondayKey = toDateKey(addDays(weekMonday, -7));
        if (weekMorningByMondayKey.has(prevMondayKey)) {
          weekMorningByMondayKey.set(
            weekMondayKey,
            nextEmployee(weekMorningByMondayKey.get(prevMondayKey))
          );
        } else if (weekMondayKey === toDateKey(firstWeekMonday)) {
          weekMorningByMondayKey.set(weekMondayKey, firstWeekMorning);
        } else {
          weekMorningByMondayKey.set(weekMondayKey, defaultMorningForWeek(weekMonday));
        }
      }
      const weekMorning = weekMorningByMondayKey.get(weekMondayKey);
      const weekEvening = staff.length > 1 ? nextEmployee(weekMorning) : null;

      if (dow === 3) {
        continue;
      }

      if (dow === 4) {
        continue;
      }

      if (dow === 1) {
        if (!isExisting(dateKey, weekMorning.id)) {
          rowsToInsert.push({ employee_id: weekMorning.id, work_date: dateKey, shift_type: 'manual', manual_start_time: '06:00', manual_hours: 9 });
        }
        if (weekEvening && !isExisting(dateKey, weekEvening.id)) {
          rowsToInsert.push({ employee_id: weekEvening.id, work_date: dateKey, shift_type: 'manual', manual_start_time: '08:00', manual_hours: 9 });
        }
        continue;
      }

      if (!isExisting(dateKey, weekMorning.id)) {
        rowsToInsert.push({ employee_id: weekMorning.id, work_date: dateKey, shift_type: 'morning', manual_start_time: null, manual_hours: null });
      }
      if (weekEvening && !isExisting(dateKey, weekEvening.id)) {
        rowsToInsert.push({ employee_id: weekEvening.id, work_date: dateKey, shift_type: 'evening', manual_start_time: null, manual_hours: null });
      }
    }

    if (rowsToInsert.length > 0) {
      await sbInsert('employee_schedules', rowsToInsert, { returning: 'minimal' });
    }
    showToast(`Auto 생성 완료 (빈칸만 채움): ${startKey} ~ ${endKey} (${rowsToInsert.length}건 추가)`);
  };

  // Manual schedule: only block exact duplicate (same date + employee + shift)
  const upsertSchedule = async ({ dateKey, shiftType, employeeId, manualValues }) => {
    if (!employeeId) return;
    const isExactDuplicate = (rows || []).some(
      (r) =>
        String(r.work_date) === String(dateKey) &&
        String(r.employee_id) === String(employeeId) &&
        String(r.shift_type) === String(shiftType)
    );
    if (isExactDuplicate) {
      showToast('동일한 직원/날짜/shift가 이미 존재합니다.');
      return;
    }
    const payload =
      shiftType === 'manual'
        ? { employee_id: employeeId, work_date: dateKey, shift_type: shiftType, ...manualValues }
        : {
            employee_id: employeeId,
            work_date: dateKey,
            shift_type: shiftType,
            manual_start_time: null,
            manual_hours: null,
          };
    await sbInsert('employee_schedules', [payload], { returning: 'minimal' });
  };

  const moveSchedule = async ({
    scheduleId,
    toDateKey: targetDateKey,
    employeeId,
    nextShift,
    manualValues,
  }) => {
    if (!scheduleId) return;
    const isExactDuplicate = rows.some(
      (r) =>
        String(r.id) !== String(scheduleId) &&
        String(r.work_date) === String(targetDateKey) &&
        String(r.employee_id) === String(employeeId) &&
        String(r.shift_type) === String(nextShift)
    );
    if (isExactDuplicate) {
      showToast('동일한 직원/날짜/shift가 이미 존재합니다.');
      return;
    }
    const updateValues =
      nextShift === 'manual'
        ? { work_date: targetDateKey, shift_type: nextShift, ...manualValues }
        : {
            work_date: targetDateKey,
            shift_type: nextShift,
            manual_start_time: null,
            manual_hours: null,
          };
    await sbUpdate('employee_schedules', updateValues, {
      filters: [{ column: 'id', op: 'eq', value: scheduleId }],
      returning: 'minimal',
    });
  };

  const deleteSchedule = async (scheduleId) => {
    if (!scheduleId) return;
    await sbDelete('employee_schedules', {
      filters: [{ column: 'id', op: 'eq', value: scheduleId }],
    });
  };

  const setDragData = (e, obj) => {
    try {
      e.dataTransfer.setData('application/x-royal-scheduler', JSON.stringify(obj));
    } catch {
      e.dataTransfer.setData('text/plain', JSON.stringify(obj));
    }
    e.dataTransfer.effectAllowed = 'move';
  };

  const getDragData = (e) => {
    const raw =
      e.dataTransfer.getData('application/x-royal-scheduler') ||
      e.dataTransfer.getData('text/plain');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };

  const onDropDate = async (e, dateKey) => {
    e.preventDefault();
    if (!isAdmin) return;
    const data = getDragData(e);
    if (!data) return;
    try {
      setBusy(true);
      const manualPayload =
        selectedShift === 'manual' ? buildManualSchedulePayload() : { ok: true, values: null };
      if (!manualPayload.ok) {
        showToast(manualPayload.message);
        return;
      }
      if (data.kind === 'employee') {
        await upsertSchedule({
          dateKey,
          shiftType: selectedShift,
          employeeId: data.employeeId,
          manualValues: manualPayload.values,
        });
        await loadMonth();
        return;
      }
      if (data.kind === 'schedule') {
        await moveSchedule({
          scheduleId: data.scheduleId,
          fromDateKey: data.workDate,
          toDateKey: dateKey,
          employeeId: data.employeeId,
          nextShift: selectedShift,
          manualValues: manualPayload.values,
        });
        await loadMonth();
      }
    } catch (err) {
      console.error(err);
      showToastTyped(normalizeAppError(err, { code: 'SCHEDULE_UPDATE_FAILED', fallbackMessage: 'Schedule update failed.' }));
    } finally {
      setBusy(false);
      setDragOverDateKey(null);
    }
  };

  const monthLabel = `${monthDate.getFullYear()}.${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
  const dowLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const badgeStyle = (row) => {
    const shiftType = String(row.shift_type || '');
    const employeeId = row.employee_id;
    const manualHours = Number(row.manual_hours);
    if (shiftType === 'manual' && manualHours > 0 &&
        ![9, 6, 6.5, 5.5].some((hours) => Math.abs(hours - manualHours) < 0.001)) {
      return {
        bg: 'rgba(34, 197, 94, 0.136)',
        border: 'rgba(74, 222, 128, 0.75)',
        accent: '#86efac',
      };
    }
    const employeeKey = employeeKeyById.get(employeeId);
    const fullTime = isFullTimeSchedule(row);
    if (employeeKey === 'berlyn') {
      return {
        bg: 'rgba(29, 78, 216, 0.376)',
        border: fullTime ? 'rgba(56, 189, 248, 0.80)' : 'rgba(37, 99, 235, 0.50)',
        accent: '#eff6ff',
        leftAccent: fullTime ? '#7dd3fc' : null,
        badgeBg: '#7dd3fc',
        badgeText: '#172554',
        outlineBg: 'rgba(23, 37, 84, 0.60)',
        outlineText: '#bae6fd',
      };
    }
    if (employeeKey === 'janice') {
      return {
        bg: 'rgba(180, 83, 9, 0.376)',
        border: fullTime ? 'rgba(251, 191, 36, 0.80)' : 'rgba(217, 119, 6, 0.50)',
        accent: '#fffbeb',
        leftAccent: fullTime ? '#fcd34d' : null,
        badgeBg: '#fcd34d',
        badgeText: '#451a03',
        outlineBg: 'rgba(69, 26, 3, 0.60)',
        outlineText: '#fde68a',
      };
    }
    if (employeeKey === 'new' || String(employeeId) === String(thirdEmployee?.id)) {
      return {
        bg: 'rgba(126, 34, 206, 0.376)',
        border: fullTime ? 'rgba(192, 132, 252, 0.80)' : 'rgba(147, 51, 234, 0.50)',
        accent: '#faf5ff',
        leftAccent: fullTime ? '#d8b4fe' : null,
        badgeBg: '#d8b4fe',
        badgeText: '#3b0764',
        outlineBg: 'rgba(59, 7, 100, 0.60)',
        outlineText: '#e9d5ff',
      };
    }
    if (shiftType === 'manual') {
      return {
        bg: 'rgba(236, 72, 153, 0.128)',
        border: 'rgba(244, 114, 182, 0.58)',
        accent: '#f9a8d4',
      };
    }
    if (employeeKey === 'maeshi') {
      return {
        bg: 'rgba(168, 85, 247, 0.104)',
        border: 'rgba(168, 85, 247, 0.45)',
        accent: '#d8b4fe',
      };
    }
    const bg =
      shiftType === 'morning'
        ? 'rgba(250, 204, 21, 0.104)'
        : shiftType === 'evening'
          ? 'rgba(59, 130, 246, 0.104)'
          : 'rgba(168, 85, 247, 0.104)';
    const border =
      shiftType === 'morning'
        ? 'rgba(250, 204, 21, 0.45)'
        : shiftType === 'evening'
          ? 'rgba(59, 130, 246, 0.45)'
          : 'rgba(168, 85, 247, 0.45)';
    return { bg, border, accent: 'white' };
  };

  const isFullTimeSchedule = (row) => {
    const type = String(row?.shift_type || '').toUpperCase();
    return ['ALL_DAY', 'F', 'FT-M', 'FT-E'].includes(type) ||
      (type === 'MANUAL' && Math.abs(Number(row.manual_hours) - 9) < 0.001);
  };

  const getScheduleTag = (row) => {
    const shiftType = String(row.shift_type || '').toUpperCase();
    const startTime = String(row.manual_start_time || '').slice(0, 5);
    if (shiftType === 'ALL_DAY' || shiftType === 'F') return 'F';
    if (shiftType === 'FT-M' || shiftType === 'FT-E') return shiftType;
    if (shiftType === 'MORNING' || shiftType === 'M') return 'M';
    if (shiftType === 'EVENING' || shiftType === 'E') return 'E';
    if (isFullTimeSchedule(row)) {
      if (startTime === '06:00') return 'FT-M';
      if (startTime === '08:00') return 'FT-E';
      return 'F';
    }
    if (shiftType === 'MANUAL' && startTime) return startTime < '10:30' ? 'M' : 'E';
    return shiftType || 'MAN';
  };

  const ShiftName = ({ row, fontSize = 12 }) => {
    const fullTime = isFullTimeSchedule(row);
    const { border, badgeBg = '#e2e8f0', badgeText = '#0f172a', outlineBg = 'rgba(15, 23, 42, 0.60)', outlineText = '#f1f5f9' } = badgeStyle(row);
    const name = employeeNameById.get(row.employee_id) || row.employee_id;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 36px', height: 17, boxSizing: 'border-box', borderRadius: 4, border: `1px solid ${border}`, background: fullTime ? badgeBg : outlineBg, color: fullTime ? badgeText : outlineText, fontSize: 9, lineHeight: 1, fontWeight: 900 }}>
          {getScheduleTag(row)}
        </span>
        <span style={{ color: 'white', fontWeight: fullTime ? 1000 : 900, fontSize: fullTime ? fontSize + 1 : fontSize, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
          {name}
        </span>
      </div>
    );
  };

  const ShiftButton = ({ value, label, detail, active: activeOverride, onClick, disabled = false }) => {
    const active = activeOverride ?? selectedShift === value;
    return (
      <button
        type="button"
        onClick={onClick || (() => setSelectedShift(value))}
        disabled={!isAdmin || busy || loading || disabled}
        style={{
          width: '100%',
          minHeight: 78,
          borderRadius: 14,
          border: `1px solid ${active ? 'rgba(250, 204, 21, 0.6)' : 'rgba(255,255,255,0.16)'}`,
          background: active ? 'rgba(250, 204, 21, 0.14)' : 'rgba(255,255,255,0.06)',
          color: 'white',
          fontWeight: 900,
          display: 'grid',
          alignContent: 'center',
          justifyItems: 'center',
          gap: 4,
          padding: '8px 6px',
          whiteSpace: 'normal',
          cursor: !isAdmin ? 'default' : 'pointer',
          opacity: !isAdmin ? 0.7 : 1,
        }}
      >
        <span>{label}</span>
        {detail && <span style={{ fontSize: 12, fontWeight: 700, color: active ? 'var(--gold-soft)' : 'var(--text-muted)' }}>{detail}</span>}
      </button>
    );
  };

  const ScheduleBadge = ({ row, date, dateKey, compact = false }) => {
    const { bg, border, accent, leftAccent } = badgeStyle(row);
    const name = employeeNameById.get(row.employee_id) || row.employee_id;
    const metaTextColor = accent;
    if (isMobile && compact) {
      const shiftTag = getScheduleTag(row);
      const shortShift = shiftTag === 'FT-M' ? 'FM' : shiftTag === 'FT-E' ? 'FE' : shiftTag.length <= 2 ? shiftTag : 'X';
      const mobileLabel = `${shortShift}:${String(name).trim().charAt(0).toUpperCase()}`;
      return (
        <div
          className="text-xs"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '2px 1px',
            minHeight: 20,
            borderRadius: 4,
            border: `1px solid ${border}`,
            borderLeft: leftAccent ? `2px solid ${leftAccent}` : undefined,
            background: bg,
            maxWidth: '100%',
            boxSizing: 'border-box',
            overflow: 'hidden',
          }}
          title={`${shiftTag} ${name} ${getScheduleMetaLabel(date, row)}`}
        >
          <span style={{ color: 'white', fontSize: '8.5px', fontWeight: 700, letterSpacing: '-0.04em', lineHeight: 1, whiteSpace: 'nowrap' }}>
            {mobileLabel}
          </span>
        </div>
      );
    }
    if (isMobile) {
      return (
        <div
          className="text-xs"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            padding: '6px 8px',
            minHeight: 44,
            borderRadius: 12,
            border: `1px solid ${border}`,
            borderLeft: leftAccent ? `4px solid ${leftAccent}` : undefined,
            background: bg,
            maxWidth: '100%',
            boxSizing: 'border-box',
            overflow: 'hidden',
          }}
          title={name}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <ShiftName row={row} fontSize={11} />
            <div style={{ fontSize: 10, color: metaTextColor, fontWeight: 800 }}>
              {getScheduleMetaLabel(date, row)}
            </div>
          </div>
        </div>
      );
    }
    return (
      <div
        draggable={isAdmin}
        onDragStart={(e) =>
          setDragData(e, {
            kind: 'schedule',
            scheduleId: row.id,
            employeeId: row.employee_id,
            workDate: dateKey,
            shiftType: row.shift_type,
          })
        }
        onContextMenu={async (e) => {
          if (!isAdmin) return;
          e.preventDefault();
          try {
            setBusy(true);
            await deleteSchedule(row.id);
            await loadMonth();
          } catch (err) {
            console.error(err);
            showToastTyped(normalizeAppError(err, { code: 'SCHEDULE_DELETE_FAILED', fallbackMessage: 'Schedule delete failed.' }));
          } finally {
            setBusy(false);
          }
        }}
        className="text-xs"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '6px 8px',
          minHeight: 48,
          borderRadius: 12,
          border: `1px solid ${border}`,
          borderLeft: leftAccent ? `4px solid ${leftAccent}` : undefined,
          background: bg,
          cursor: isAdmin ? 'grab' : 'default',
          userSelect: 'none',
          maxWidth: '100%',
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <ShiftName row={row} fontSize={12} />
          <div style={{ fontSize: 11, color: metaTextColor, fontWeight: 800 }}>
            {getScheduleMetaLabel(date, row)}
          </div>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={async (e) => {
              e.stopPropagation();
              try {
                setBusy(true);
                await deleteSchedule(row.id);
                await loadMonth();
              } catch (err) {
                console.error(err);
                showToastTyped(normalizeAppError(err, { code: 'SCHEDULE_DELETE_FAILED', fallbackMessage: 'Schedule delete failed.' }));
              } finally {
                setBusy(false);
              }
            }}
            disabled={busy || loading}
            style={{
              width: 22,
              height: 22,
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.18)',
              background: 'rgba(0,0,0,0.25)',
              color: 'white',
              fontWeight: 900,
              cursor: 'pointer',
              flex: '0 0 auto',
            }}
            aria-label="Delete schedule"
          >
            ✕
          </button>
        )}
      </div>
    );
  };

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailDateKey, setDetailDateKey] = useState(null);
  const detailDate = useMemo(
    () => (detailDateKey ? parseDateKey(detailDateKey) : null),
    [detailDateKey]
  );
  const detailList = useMemo(() => {
    if (!detailDateKey) return [];
    return filterVisibleSchedules(scheduleByDate.get(detailDateKey) || []);
  }, [detailDateKey, scheduleByDate, filterVisibleSchedules]);

  const openDetail = (dateKey) => {
    setSelectedDateKey(dateKey);
    setDetailDateKey(dateKey);
    if (isMobile || !isAdmin) setDetailOpen(true);
  };

  const [autoMonthStartMorning, setAutoMonthStartMorning] = useState('');
  const [autoMonthEmployeeIds, setAutoMonthEmployeeIds] = useState(null);
  const autoMonthEmployees = useMemo(
    () => employeeOptions.filter(
      (employee) => employee?.id && employee?.english_name &&
        (autoMonthEmployeeIds === null || autoMonthEmployeeIds.includes(String(employee.id)))
    ),
    [employeeOptions, autoMonthEmployeeIds]
  );
  const selectedAutoMonthMorning = autoMonthEmployees.some(
    (employee) => String(employee.id) === String(autoMonthStartMorning)
  ) ? autoMonthStartMorning : autoMonthEmployees[0]?.id;

  const toggleAutoMonthEmployee = (employeeId) => {
    setAutoMonthEmployeeIds((current) => {
      const ids = current ?? employeeOptions
        .filter((employee) => employee?.id && employee?.english_name)
        .map((employee) => String(employee.id));
      const id = String(employeeId);
      return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
    });
  };

  const [resetMonthOpen, setResetMonthOpen] = useState(false);
  const handleResetMonth = async () => {
    if (!isAdmin) return;
    try {
      setBusy(true);
      await sbDelete('employee_schedules', {
        filters: [
          { column: 'work_date', op: 'gte', value: monthStartKey },
          { column: 'work_date', op: 'lte', value: monthEndKey },
        ],
      });
      showToast(`월 스케줄 초기화 완료: ${monthStartKey} ~ ${monthEndKey}`);
      await loadMonth();
    } catch (err) {
      console.error(err);
      showToastTyped(normalizeAppError(err, { code: 'SCHEDULE_UPDATE_FAILED', fallbackMessage: 'Schedule reset failed.' }));
    } finally {
      setBusy(false);
      setResetMonthOpen(false);
    }
  };

  const handleAutoMonth = async (weekendNew = false) => {
    if (!isAdmin) return;
    try {
      setBusy(true);
      await autoGenerateMonthForRange({
        startDate: monthStart,
        endDate: monthEnd,
        startMorningKey: autoMonthEmployees.length === 3
          ? autoMonthEmployees.find((employee) => normalizeName(employee.english_name) === 'janice')?.id
          : selectedAutoMonthMorning,
        employeeIds: autoMonthEmployees.map((employee) => employee.id),
        weekendNew,
      });
      await loadMonth();
    } catch (err) {
      console.error(err);
      showToastTyped(normalizeAppError(err, { code: 'SCHEDULE_UPDATE_FAILED', fallbackMessage: 'Auto month generation failed.' }));
    } finally {
      setBusy(false);
    }
  };

  const todayKey = useMemo(() => toDateKey(new Date()), []);
  const isTodayInView = todayKey >= monthStartKey && todayKey <= monthEndKey;
  const todayDate = useMemo(() => parseDateKey(todayKey), [todayKey]);
  const todayList = useMemo(
    () => filterVisibleSchedules(scheduleByDate.get(todayKey) || []),
    [filterVisibleSchedules, scheduleByDate, todayKey]
  );
  const payrollCalculator = isAdmin ? (
    <div
      style={{
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ fontWeight: 1000, letterSpacing: '0.08em', color: 'var(--gold-soft)' }}>
        PAYROLL CALCULATOR
      </div>
      <div>
        <label
          className="text-sm"
          style={{
            color: 'var(--text-muted)',
            fontWeight: 800,
            display: 'block',
            marginBottom: 4,
          }}
        >
          Payroll start date (14-day period)
        </label>
        <Input
          type="date"
          value={payrollStartDate}
          onChange={(e) => {
            setPayrollStartDate(e.target.value);
            setPayrollResult(null);
            setPayrollError('');
          }}
        />
      </div>
      {payrollStartDate &&
        (() => {
          const sd = parseDateKey(payrollStartDate);
          if (!sd) return null;
          const endDate = toDateKey(addDays(sd, 13));
          const payDate = toDateKey(addDays(sd, 14));
          return (
            <div
              className="text-xs"
              style={{
                color: 'var(--text-muted)',
                fontWeight: 800,
                display: 'grid',
                gap: 2,
              }}
            >
              <div>
                Pay period: {payrollStartDate} ~ {endDate}
              </div>
              <div>Pay date: {payDate}</div>
              <div>
                Holidays: {holidays
                  ? Array.from(holidays.keys())
                      .filter((date) => date >= payrollStartDate && date <= endDate)
                      .map((date) => date.slice(5).replace('-', '/'))
                      .join(', ') || '없음'
                  : '불러오는 중…'}
              </div>
            </div>
          );
        })()}
      <div className="text-sm" style={{ color: 'var(--text-muted)', fontWeight: 800 }}>
        Holiday extra (₱150 per worked holiday, automatic)
      </div>
      {holidayError && <div role="alert" style={{ color: '#ef4444' }}>{holidayError}</div>}
      <Button
        variant="primary"
        size="sm"
        onClick={async () => {
          if (payrollCalculating) return;
          setPayrollError('');
          setPayrollResult(null);
          setPayrollCalculating(true);
          try {
            const result = await calculatePayroll(payrollStartDate);
            if (!result) {
              setPayrollError((current) => current || '급여를 계산하지 못했습니다. 직원과 근무 기록을 확인해 주세요.');
              return;
            }
            setPayrollExpenseExists(false);
            setPayrollExtras({});
            setManualHolidayDays({});
            setPayrollExpenseChecking(true);
            setPayrollResult(result);
            setJaniceCopyText(result.janiceDetail);
            setBerlynCopyText(result.berlynDetail);
            setThirdCopyText(result.thirdDetail || '');
            try {
              const categories = await sbSelect('expense_categories', {
                select: 'id',
                filters: [{ column: 'name', op: 'eq', value: '직원 월급' }],
                limit: 1,
              });
              const categoryId = Array.isArray(categories) ? categories[0]?.id : null;
              if (categoryId) {
                const expenseTitle = `${result.startDate.slice(5).replace('-', '/')}-${result.endDate.slice(5).replace('-', '/')}`;
                const expenses = await sbSelect('expenses', {
                  select: 'id,title',
                  filters: [
                    { column: 'category_id', op: 'eq', value: categoryId },
                    { column: 'expense_date', op: 'eq', value: result.startDate },
                  ],
                });
                const legacyTitle = `${result.startDate.slice(5).replace('-', '/')} - ${result.endDate.slice(5).replace('-', '/')}`;
                setPayrollExpenseExists(
                  Array.isArray(expenses) &&
                    expenses.some((expense) => expense.title?.startsWith(expenseTitle) || expense.title === legacyTitle)
                );
              }
            } catch (error) {
              console.error('Failed to check payroll expense:', error);
            } finally {
              setPayrollExpenseChecking(false);
            }
          } finally {
            setPayrollCalculating(false);
          }
        }}
        disabled={!payrollStartDate || !holidays || busy || loading || payrollExpenseChecking || payrollCalculating}
        style={{ width: '100%', whiteSpace: 'nowrap', justifyContent: 'center' }}
      >
        {payrollCalculating ? 'Calculating…' : 'Calculate 14-day Payroll'}
      </Button>
      {payrollError && <div role="alert" style={{ color: '#ef4444' }}>{payrollError}</div>}
      {payrollResult && (
        <>
          <div
            ref={payrollResultRef}
            style={{
              fontWeight: 1000,
              letterSpacing: '0.06em',
              color: 'var(--gold-soft)',
              fontSize: 14,
            }}
          >
            Payroll Results ({payrollResult.periodLabel})
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 12,
                fontWeight: 800,
              }}
            >
              <thead>
                <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
                  <th
                    style={{
                      textAlign: 'left',
                      padding: '6px 8px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Employee
                  </th>
                  <th
                    style={{
                      textAlign: 'center',
                      padding: '6px 8px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Half
                  </th>
                  <th
                    style={{
                      textAlign: 'center',
                      padding: '6px 8px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Full
                  </th>
                  <th
                    style={{
                      textAlign: 'center',
                      padding: '6px 8px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Over
                  </th>
                  <th
                    style={{
                      textAlign: 'center',
                      padding: '6px 8px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Holiday
                  </th>
                  <th
                    style={{
                      textAlign: 'right',
                      padding: '6px 8px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(payrollResult.employees).map((name) => {
                  const r = payrollResult.employees[name];
                  return (
                    <tr key={name} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                      <td style={{ padding: '6px 8px', color: 'white' }}>{name}</td>
                      <td style={{ textAlign: 'center', padding: '6px 8px' }}>{r.sharedDays}</td>
                      <td style={{ textAlign: 'center', padding: '6px 8px' }}>{r.soloDays}</td>
                      <td style={{ textAlign: 'center', padding: '6px 8px' }}>{r.tenHourDays}</td>
                      <td style={{ textAlign: 'center', padding: '6px 8px' }}>
                        <span>{r.holidayDays + (manualHolidayDays[name] || 0)} </span>
                        <span title="Add holiday days manually">+</span>
                        <input
                          type="number"
                          min="0"
                          max={Math.max(0, 14 - r.holidayDays)}
                          step="1"
                          inputMode="numeric"
                          aria-label={`${name} additional holiday days`}
                          value={manualHolidayDays[name] ?? 0}
                          onChange={(e) => {
                            const value = e.target.value === '' ? 0 : Number(e.target.value);
                            if (!Number.isInteger(value) || value < 0 || value > 14 - r.holidayDays) return;
                            setManualHolidayDays((current) => ({ ...current, [name]: value }));
                          }}
                          disabled={payrollExpenseExists || payrollSaving}
                          style={{ width: 40, textAlign: 'center', boxSizing: 'border-box' }}
                        />
                      </td>
                      <td style={{ textAlign: 'right', padding: '6px 8px', fontWeight: 1000 }}>
                        ₱{getPayrollTotal(name).toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {Object.keys(payrollResult.employees).map((name) => (
              <div key={name} style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong>{name} — Additional Pay</strong>
                  <button
                    type="button"
                    aria-label={`Add ${name} pay item`}
                    onClick={() => setPayrollExtras((current) => ({
                      ...current, [name]: [...(current[name] || []), { description: '', customDescription: '', amount: '' }],
                    }))}
                    style={{ width: 28, height: 28, flex: '0 0 28px', borderRadius: '50%', border: '1px solid var(--gold-soft)', background: 'transparent', color: 'var(--gold-soft)', fontSize: 20, lineHeight: 1, cursor: 'pointer' }}
                  >+
                  </button>
                </div>
                {(payrollExtras[name] || []).map((extra, index) => (
                  <div key={index} style={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr) auto', gap: 6 }}>
                    <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
                      <select
                      aria-label={`${name} description ${index + 1}`}
                      value={extra.description}
                      onChange={(e) => updatePayrollExtra(name, index, 'description', e.target.value)}
                      style={{ minWidth: 0, width: '100%', background: '#171722', color: 'white', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 8 }}
                    >
                      <option value="">Select item</option>
                      <option value="OT">OT</option>
                      <option value="Bonus">Bonus</option>
                      <option value="Tip">Tip</option>
                      <option value="GoodJob">GoodJob</option>
                      <option value="Other">Other</option>
                      <option value="Holiday">Holiday</option>
                      </select>
                      {extra.description === 'Other' && (
                        <input
                          aria-label={`${name} other description ${index + 1}`}
                          placeholder="Description"
                          value={extra.customDescription || ''}
                          onChange={(e) => updatePayrollExtra(name, index, 'customDescription', e.target.value)}
                          style={{ minWidth: 0, width: '100%', boxSizing: 'border-box' }}
                        />
                      )}
                    </div>
                    <input
                      aria-label={`${name} pesos ${index + 1}`}
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      placeholder="₱"
                      value={extra.amount}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0)) return;
                        updatePayrollExtra(name, index, 'amount', value);
                      }}
                      style={{ minWidth: 0, width: '100%', boxSizing: 'border-box' }}
                    />
                    <Button variant="outline" size="sm" onClick={() => setPayrollExtras((current) => ({
                      ...current, [name]: current[name].filter((_, i) => i !== index),
                    }))}>×</Button>
                  </div>
                ))}
              </div>
            ))}
          </div>
          {payrollExtrasIncomplete && <div role="alert">Enter a description and an amount above ₱0 for each added item.</div>}
          <div style={{ display: 'grid', gap: 8 }}>
            <div>
              <label
                style={{
                  color: 'white',
                  fontWeight: 900,
                  fontSize: 12,
                  display: 'block',
                  marginBottom: 4,
                }}
              >
                Janice
              </label>
              <textarea
                readOnly
                value={withPayrollExtras(janiceCopyText, 'Janice')}
                onClick={(e) => e.target.select()}
                style={{
                  width: '100%',
                  height: 160,
                  borderRadius: 12,
                  border: '1px solid rgba(255,255,255,0.12)',
                  background: 'rgba(255,255,255,0.04)',
                  color: 'white',
                  fontWeight: 800,
                  padding: 10,
                  fontSize: 12,
                  fontFamily: 'monospace',
                  resize: 'vertical',
                  boxSizing: 'border-box',
                }}
              />
            </div>
            <div>
              <label
                style={{
                  color: 'white',
                  fontWeight: 900,
                  fontSize: 12,
                  display: 'block',
                  marginBottom: 4,
                }}
              >
                Berlyn
              </label>
              <textarea
                readOnly
                value={withPayrollExtras(berlynCopyText, 'Berlyn')}
                onClick={(e) => e.target.select()}
                style={{
                  width: '100%',
                  height: 160,
                  borderRadius: 12,
                  border: '1px solid rgba(255,255,255,0.12)',
                  background: 'rgba(255,255,255,0.04)',
                  color: 'white',
                  fontWeight: 800,
                  padding: 10,
                  fontSize: 12,
                  fontFamily: 'monospace',
                  resize: 'vertical',
                  boxSizing: 'border-box',
                }}
              />
            </div>
            {payrollResult.thirdName && (
              <div>
                <label
                  style={{
                    color: 'white',
                    fontWeight: 900,
                    fontSize: 12,
                    display: 'block',
                    marginBottom: 4,
                  }}
                >
                  {payrollResult.thirdName}
                </label>
                <textarea
                  readOnly
                  value={withPayrollExtras(thirdCopyText, payrollResult.thirdName)}
                  onClick={(e) => e.target.select()}
                  style={{
                    width: '100%',
                    height: 160,
                    borderRadius: 12,
                    border: '1px solid rgba(255,255,255,0.12)',
                    background: 'rgba(255,255,255,0.04)',
                    color: 'white',
                    fontWeight: 800,
                    padding: 10,
                    fontSize: 12,
                    fontFamily: 'monospace',
                    resize: 'vertical',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            )}
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              const allText = `Payroll: ${payrollResult.periodLabel}\n\n${withPayrollExtras(janiceCopyText, 'Janice')}\n\n${withPayrollExtras(berlynCopyText, 'Berlyn')}\n\n${withPayrollExtras(thirdCopyText, payrollResult.thirdName)}`;
              navigator.clipboard
                .writeText(allText)
                .then(() => showToast('All text copied!'))
                .catch(() => showToast('Failed to copy'));
            }}
            style={{ width: '100%', whiteSpace: 'nowrap', justifyContent: 'center' }}
          >
            Copy All
          </Button>
          <Button
            variant="success"
            size="sm"
            onClick={async () => {
              if (payrollExpenseExists || payrollSaving) return;
              setPayrollSaving(true);
              try {
                const salaryCategories = await sbSelect('expense_categories', {
                  select: 'id,name',
                  filters: [{ column: 'name', op: 'eq', value: '직원 월급' }],
                  limit: 1,
                });
                const salaryCategory = Array.isArray(salaryCategories) ? salaryCategories[0] : null;
                if (!salaryCategory?.id) {
                  throw new Error('Salary expense category is not configured.');
                }

                const totalPayroll = Object.keys(payrollResult.employees).reduce(
                  (sum, name) => sum + getPayrollTotal(name),
                  0
                );
                const payrollTitle =
                  `${payrollResult.startDate.slice(5).replace('-', '/')}-${payrollResult.endDate.slice(5).replace('-', '/')} ` +
                  `B:${getPayrollTotal('Berlyn')} ` +
                  `J:${getPayrollTotal('Janice')}`;
                const extraDetails = Object.keys(payrollResult.employees).flatMap((name) => [
                  ...(manualHolidayDays[name] > 0
                    ? [`${name}: Manual holiday ${manualHolidayDays[name]} × ₱150 = ₱${(manualHolidayDays[name] * 150).toLocaleString()}`]
                    : []),
                  ...(payrollExtras[name] || [])
                    .filter((extra) => extraDescription(extra) && Number(extra.amount) > 0)
                    .map((extra) => `${name}: ${extraDescription(extra)} ₱${Number(extra.amount).toLocaleString()}`),
                ]);
                await sbInsert(
                  'expenses',
                  [
                    {
                      category_id: salaryCategory.id,
                      title: payrollTitle,
                      amount_php: totalPayroll,
                      amount_krw: 0,
                      amount_cny: 0,
                      method: 'cash',
                      expense_date: payrollResult.startDate,
                      note: [`Payroll: ${payrollResult.periodLabel}`, ...extraDetails].join('\n'),
                    },
                  ],
                  { returning: 'minimal' }
                );
                setPayrollExpenseExists(true);
                await sbInsert(
                  'payroll_paid_periods',
                  [
                    {
                      pay_date: payrollResult.payDate,
                      period_start: payrollResult.startDate,
                      period_end: payrollResult.endDate,
                    },
                  ],
                  { returning: 'minimal' }
                );
                setPaidPeriods((prev) => {
                  const exists = prev.some((p) => p.payDate === payrollResult.payDate);
                  if (exists) return prev;
                  return [
                    ...prev,
                    {
                      payDate: payrollResult.payDate,
                      startDate: payrollResult.startDate,
                      endDate: payrollResult.endDate,
                    },
                  ];
                });
                showToast(`Marked paid: ${payrollResult.startDate} ~ ${payrollResult.endDate}`);
              } catch (e) {
                console.error(e);
                showToastTyped(normalizeAppError(e, { code: 'PAYROLL_SAVE_FAILED', fallbackMessage: 'Payroll save failed.' }));
              } finally {
                setPayrollSaving(false);
              }
            }}
            disabled={payrollExpenseExists || payrollExpenseChecking || payrollSaving || payrollExtrasIncomplete}
            style={{ width: '100%', whiteSpace: 'nowrap', justifyContent: 'center' }}
          >
            {payrollExpenseExists
              ? 'Already Paid'
              : 'Mark as Paid'}
          </Button>
        </>
      )}
    </div>
  ) : null;

  return (
    <div className="page-root">
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
            <div className="page-title">Scheduler</div>
            {!isAdmin && (
              <span className="text-sm" style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
                Shop 환율 · 1 PHP = {shopRates.krw ? Number(shopRates.krw).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'} KRW · 1 USD = {shopRates.usd ? Number(shopRates.usd).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'} PHP
              </span>
            )}
          </div>
          {isAdmin && <div className="page-subtitle">Admin: drag & drop</div>}
        </div>
        <div className="page-actions">
          <button
            type="button"
            disabled={busy || loading}
            onClick={() =>
              setMonthStr(
                toMonthKey(new Date(monthDate.getFullYear(), monthDate.getMonth() - 1, 1))
              )
            }
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--gold-soft)',
              fontSize: 26,
              fontWeight: 1000,
              cursor: busy || loading ? 'not-allowed' : 'pointer',
              padding: '4px 10px',
              borderRadius: 999,
              lineHeight: 1,
              opacity: busy || loading ? 0.55 : 1,
            }}
            aria-label="Previous month"
          >
            &lt;
          </button>
          <div
            style={{
              fontWeight: 1000,
              letterSpacing: '0.12em',
              color: 'var(--text-main)',
              textTransform: 'uppercase',
              padding: '4px 6px',
              whiteSpace: 'nowrap',
            }}
          >
            {monthLabel}
          </div>
          <button
            type="button"
            disabled={busy || loading}
            onClick={() =>
              setMonthStr(
                toMonthKey(new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 1))
              )
            }
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--gold-soft)',
              fontSize: 26,
              fontWeight: 1000,
              cursor: busy || loading ? 'not-allowed' : 'pointer',
              padding: '4px 10px',
              borderRadius: 999,
              lineHeight: 1,
              opacity: busy || loading ? 0.55 : 1,
            }}
            aria-label="Next month"
          >
            &gt;
          </button>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMonthFullscreenOpen(true)}
              aria-label="스케줄 크게 보기"
              style={{
                border: '1px solid var(--border-soft)',
                borderRadius: 10,
                background: 'rgba(255,255,255,0.06)',
                color: 'var(--text-main)',
                padding: '7px 9px',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              크게 보기
            </button>
          )}
        </div>
      </div>

      {isAdmin && (
        <section className="page-card" style={{ marginBottom: 16, padding: 16 }}>
          <div style={{ fontWeight: 800, color: 'var(--gold-soft)' }}>SHOP EXCHANGE RATES</div>
          <div style={{ display: 'flex', alignItems: 'end', flexWrap: 'wrap', gap: 10, marginTop: 12, minWidth: 0 }}>
            <Button type="button" variant="outline" size="sm" onClick={() => refreshReferenceRates()} loading={rateLoading} style={{ width: 'auto', flex: '0 0 auto', whiteSpace: 'nowrap' }}>
              기준 환율 새로고침
            </Button>
            <Input label={shopRates.reference ? `Shop KRW / PHP · 기준 ${Number(shopRates.reference.krw).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'Shop KRW / PHP · 기준 환율 없음'} type="number" min="0.000001" step="any" value={shopRates.krw} onChange={(e) => setShopRates((current) => ({ ...current, krw: e.target.value }))} containerStyle={{ flex: '1 1 180px', minWidth: 0 }} />
            <Input label={shopRates.reference ? `Shop PHP / USD · 기준 ${Number(shopRates.reference.usd).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'Shop PHP / USD · 기준 환율 없음'} type="number" min="0.000001" step="any" value={shopRates.usd} onChange={(e) => setShopRates((current) => ({ ...current, usd: e.target.value }))} containerStyle={{ flex: '1 1 180px', minWidth: 0 }} />
            {shopRates.reference && (
              <Button type="button" variant="outline" size="sm" onClick={() => setShopRates((current) => ({ ...current, krw: current.reference.krw, usd: current.reference.usd }))} style={{ width: 'auto', flex: '0 0 auto', whiteSpace: 'nowrap' }}>
                기준 환율 적용
              </Button>
            )}
            <Button type="button" variant="primary" size="sm" onClick={saveRates} loading={rateSaving} disabled={rateSaving} style={{ width: 'auto', flex: '0 0 auto', whiteSpace: 'nowrap' }}>Shop 환율 저장</Button>
          </div>
          {rateError && <div role="alert" style={{ color: '#ef4444', marginTop: 8 }}>{rateError}</div>}
        </section>
      )}

      <section className="page-card scheduler-page-card">
        <div
          className="flex gap-4 stack-mobile"
          style={{ display: 'flex', gap: 16, alignItems: 'stretch', minWidth: 0 }}
        >
          {isAdmin && !isMobile && (
            <div
              style={{
                width: 320,
                flex: '0 0 320px',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ fontWeight: 1000, letterSpacing: '0.08em', color: 'var(--gold-soft)' }}>
                SCHEDULER CONTROL
              </div>
              <div className="text-sm" style={{ color: 'var(--text-muted)', fontWeight: 800 }}>
                1. 배정할 Shift 선택
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                <ShiftButton value="morning" label="Morning" detail="06:00 - 12:00" />
                <ShiftButton value="evening" label="Evening" detail="11:00 - 17:00" />
                <ShiftButton
                  value="ft_m"
                  label="FT-M"
                  detail="06:00 - 15:00"
                  active={selectedShift === 'manual' && manualPreset === 'ft_m'}
                  onClick={() => {
                    setSelectedShift('manual');
                    setManualPreset('ft_m');
                    setManualStartTime('06:00');
                    setManualHours('9');
                  }}
                  disabled={!manualScheduleAvailable}
                />
                <ShiftButton
                  value="ft_e"
                  label="FT-E"
                  detail="08:00 - 17:00"
                  active={selectedShift === 'manual' && manualPreset === 'ft_e'}
                  onClick={() => {
                    setSelectedShift('manual');
                    setManualPreset('ft_e');
                    setManualStartTime('08:00');
                    setManualHours('9');
                  }}
                  disabled={!manualScheduleAvailable}
                />
                <ShiftButton value="all_day" label="All Day" detail="07:00 - 16:00" />
                <ShiftButton
                  value="manual"
                  label="Manual"
                  detail="직접 입력"
                  active={selectedShift === 'manual' && manualPreset === 'custom'}
                  onClick={() => {
                    setSelectedShift('manual');
                    setManualPreset('custom');
                  }}
                  disabled={!manualScheduleAvailable}
                />
              </div>
              <div
                style={{
                  display: 'grid',
                  gap: 10,
                  padding: 12,
                  borderRadius: 14,
                  border:
                    selectedShift === 'manual' && manualPreset === 'custom'
                      ? '1px solid rgba(250, 204, 21, 0.6)'
                      : '1px solid rgba(255,255,255,0.12)',
                  background:
                    selectedShift === 'manual' && manualPreset === 'custom'
                      ? 'rgba(250, 204, 21, 0.08)'
                      : 'rgba(255,255,255,0.03)',
                }}
              >
                {selectedShift === 'manual' && manualPreset === 'custom' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <Input
                      label="시작 시간"
                      type="time"
                      value={manualStartTime}
                      onChange={(e) => {
                        setManualPreset('custom');
                        setManualStartTime(e.target.value);
                      }}
                      disabled={!isAdmin || busy || loading || !manualScheduleAvailable}
                    />
                    <Input
                      label="몇 시간"
                      type="number"
                      min="0.5"
                      step="0.5"
                      value={manualHours}
                      onChange={(e) => {
                        setManualPreset('custom');
                        setManualHours(e.target.value);
                      }}
                      disabled={!isAdmin || busy || loading || !manualScheduleAvailable}
                      placeholder="4"
                    />
                  </div>
                )}
              </div>
              <div
                className="text-sm"
                style={{ color: 'var(--text-muted)', fontWeight: 800, marginTop: 4 }}
              >
                2. 직원 목록 (드래그 하세요)
              </div>
              <div style={{ display: 'grid', gap: 8, maxHeight: 420, overflow: 'auto' }}>
                {employeeOptions.map((e) => (
                  <div
                    key={e.id}
                    draggable
                    onDragStart={(evt) => setDragData(evt, { kind: 'employee', employeeId: e.id })}
                    style={{
                      borderRadius: 14,
                      border: '1px solid rgba(255,255,255,0.16)',
                      background: 'rgba(255,255,255,0.05)',
                      padding: '10px 12px',
                      cursor: 'grab',
                      fontWeight: 900,
                    }}
                  >
                    {e.english_name}
                  </div>
                ))}
              </div>
              <div className="text-sm" style={{ color: 'var(--text-muted)', fontWeight: 800 }}>
                3. Auto month 직원 선택 ({autoMonthEmployees.length}명)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
                {employeeOptions.filter((employee) => employee?.id && employee?.english_name).map((employee) => {
                  const active = autoMonthEmployees.some((selected) => selected.id === employee.id);
                  return (
                    <button
                      key={employee.id}
                      type="button"
                      onClick={() => toggleAutoMonthEmployee(employee.id)}
                      disabled={busy || loading}
                      aria-pressed={active}
                      style={{
                        width: '100%', height: 44, borderRadius: 14,
                        border: `1px solid ${active ? 'rgba(250, 204, 21, 0.65)' : 'rgba(255,255,255,0.16)'}`,
                        background: active ? 'rgba(250, 204, 21, 0.14)' : 'rgba(255,255,255,0.06)',
                        color: 'white', fontWeight: 950, cursor: busy || loading ? 'not-allowed' : 'pointer',
                        opacity: busy || loading ? 0.6 : 1,
                      }}
                    >
                      {active ? '✓ ' : ''}{employee.english_name}
                    </button>
                  );
                })}
              </div>
              {autoMonthEmployees.length === 3 ? (
                <div className="text-sm" style={{ color: 'var(--text-muted)', fontWeight: 800 }}>
                  Auto month는 기존 3인 순환 규칙을 사용합니다. Auto month - weekend는 Janice, Berlyn, New를 선택했을 때 New가 토·일 06:00 오픈을 맡는 주간 규칙을 사용합니다.
                </div>
              ) : <>
                <div className="text-sm" style={{ color: 'var(--text-muted)', fontWeight: 800 }}>
                  Auto month 시작 Morning
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
                    gap: 10,
                  }}
                >
                {autoMonthEmployees.map((employee, index) => {
                  const active = selectedAutoMonthMorning === employee.id;
                  return (
                    <button
                      key={employee.id}
                      type="button"
                      onClick={() => setAutoMonthStartMorning(employee.id)}
                      disabled={busy || loading}
                      style={{
                        width: '100%',
                        height: 44,
                        borderRadius: 14,
                        border: `1px solid ${
                          active ? 'rgba(250, 204, 21, 0.65)' : 'rgba(255,255,255,0.16)'
                        }`,
                        background: active ? 'rgba(250, 204, 21, 0.14)' : 'rgba(255,255,255,0.06)',
                        color: 'white',
                        fontWeight: 950,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        padding: '0 14px',
                        whiteSpace: 'nowrap',
                        cursor: busy || loading ? 'not-allowed' : 'pointer',
                        opacity: busy || loading ? 0.6 : 1,
                      }}
                      aria-pressed={active}
                    >
                      <span style={{ width: 14, textAlign: 'center', opacity: active ? 1 : 0.25 }}>
                        ✓
                      </span>
                      <span>{employee.english_name || `직원 ${index + 1}`}</span>
                    </button>
                  );
                })}
                </div>
              </>}
              <Button
                variant="primary"
                size="sm"
                onClick={() => handleAutoMonth()}
                disabled={busy || loading || autoMonthEmployees.length === 0 || autoMonthEmployees.length > 3}
                style={{ width: '100%', whiteSpace: 'nowrap', justifyContent: 'center' }}
              >
                Auto month
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => handleAutoMonth(true)}
                disabled={busy || loading || autoMonthEmployees.length !== 3}
                style={{ width: '100%', whiteSpace: 'nowrap', justifyContent: 'center' }}
              >
                Auto month - weekend
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => setResetMonthOpen(true)}
                disabled={busy || loading}
                style={{ width: '100%', whiteSpace: 'nowrap', justifyContent: 'center' }}
              >
                Reset month
              </Button>
              <div className="text-xs" style={{ color: 'var(--text-muted)', fontWeight: 800 }}>
                Tip: 배지는 드래그로 날짜 이동 가능 · 우클릭 또는 X로 삭제
              </div>
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', margin: '8px 0' }} />
              {payrollCalculator}
            </div>
          )}
          <div style={{ flex: 1, minWidth: 0, maxWidth: '100%' }}>
            {isMobile && (
              <div
                style={{
                  display: 'grid',
                  gap: 8,
                  marginBottom: 10,
                  padding: '10px 12px',
                  borderRadius: 16,
                  border: '1px solid var(--border-soft)',
                  background: 'rgba(255,255,255,0.03)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ fontWeight: 1000, letterSpacing: '0.06em' }}>TODAY</div>
                  <div style={{ color: 'var(--text-muted)', fontWeight: 900, fontSize: 12 }}>
                    {todayKey}
                  </div>
                </div>
                {!isTodayInView ? (
                  <div style={{ color: 'var(--text-muted)', fontWeight: 800, fontSize: 12 }}>
                    현재 보고 있는 달에 오늘 날짜가 없습니다.
                  </div>
                ) : todayDate ? (
                  <div style={{ display: 'grid', gap: 6 }}>
                    {todayList.length === 0 ? (
                      <div style={{ color: 'var(--text-muted)', fontWeight: 800, fontSize: 12 }}>
                        No schedule.
                      </div>
                    ) : (
                      todayList.map((r) => {
                        const { bg, border, accent, leftAccent } = badgeStyle(r);
                        return (
                          <div
                            key={r.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              fontSize: 12,
                              padding: '5px 7px',
                              borderRadius: 8,
                              border: `1px solid ${border}`,
                              borderLeft: leftAccent ? `4px solid ${leftAccent}` : undefined,
                              background: bg,
                            }}
                          >
                            <ShiftName row={r} fontSize={12} />
                            <div style={{ color: accent, flex: '0 0 auto' }}>
                              {getScheduleMetaLabel(todayDate, r)}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : null}
              </div>
            )}
            {loading ? (
              <div className="text-[var(--text-muted)]">Loading…</div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                  gap: isMobile ? 6 : 10,
                }}
              >
                {dowLabels.map((l) => (
                  <div
                    key={l}
                    className="text-sm"
                    style={{
                      color: 'var(--text-muted)',
                      fontWeight: 900,
                      textAlign: 'center',
                      paddingBottom: isMobile ? 2 : 4,
                      fontSize: isMobile ? 11 : 14,
                    }}
                  >
                    {l}
                  </div>
                ))}
                {grid.map((cell) => {
                  if (cell.kind === 'blank') return <div key={cell.key} />;
                  const list = filterVisibleSchedules(getDayList(cell.dateKey));
                  const isToday = (() => {
                    const now = new Date();
                    return (
                      now.getFullYear() === cell.date.getFullYear() &&
                      now.getMonth() === cell.date.getMonth() &&
                      now.getDate() === cell.date.getDate()
                    );
                  })();
                  const weekend = cell.date.getDay() === 0 || cell.date.getDay() === 6;
                  const holiday = holidays?.get(cell.dateKey);
                  const selected = selectedDateKey === cell.dateKey;
                  const dragging = dragOverDateKey === cell.dateKey;
                  return (
                    <div
                      key={cell.key}
                      onClick={() => openDetail(cell.dateKey)}
                      onDragOver={(e) => {
                        if (!isAdmin) return;
                        e.preventDefault();
                        setDragOverDateKey(cell.dateKey);
                      }}
                      onDragLeave={() => {
                        if (dragOverDateKey === cell.dateKey) setDragOverDateKey(null);
                      }}
                      onDrop={(e) => onDropDate(e, cell.dateKey)}
                      style={{
                        borderRadius: isMobile ? 14 : 16,
                        border: `1px solid ${
                          dragging
                            ? 'rgba(250, 204, 21, 0.7)'
                            : isToday
                              ? 'rgba(250, 204, 21, 0.55)'
                              : selected
                                ? 'rgba(59, 130, 246, 0.55)'
                                : 'var(--border-soft)'
                        }`,
                        background: dragging
                          ? 'rgba(250, 204, 21, 0.06)'
                          : 'rgba(255,255,255,0.03)',
                        padding: isMobile ? 2 : 10,
                        minHeight: isMobile ? 92 : 124,
                        maxHeight: isMobile ? 128 : 176,
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                        cursor: 'pointer',
                        boxSizing: 'border-box',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'baseline',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div
                          style={{
                            fontWeight: 1000,
                            fontSize: isMobile ? 10 : 14,
                            lineHeight: isMobile ? 1 : undefined,
                            letterSpacing: isMobile ? 0 : '0.04em',
                            color: holiday ? '#ef4444' : weekend ? 'var(--gold-soft)' : 'var(--text-main)',
                          }}
                          title={holiday?.name}
                        >
                          {cell.dayNum}
                        </div>
                        {(() => {
                          const paid = paidPeriods.find((p) => p.payDate === cell.dateKey);
                          if (!paid) return null;
                          const shortLabel = `${paid.startDate.slice(5)}~${paid.endDate.slice(5)} paid`;
                          return (
                            <div
                              style={{
                                fontSize: 9,
                                fontWeight: 900,
                                color: '#ef4444',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                lineHeight: 1.2,
                              }}
                              title={`${paid.startDate} ~ ${paid.endDate} paid`}
                            >
                              {shortLabel}
                            </div>
                          );
                        })()}
                      </div>
                      <div
                        style={{
                          marginTop: isMobile ? 2 : 8,
                          display: 'grid',
                          alignContent: 'start',
                          gridAutoRows: 'max-content',
                          gap: isMobile ? 2 : 6,
                          minHeight: 0,
                          flex: 1,
                          overflowY: 'auto',
                          overflowX: 'hidden',
                        }}
                      >
                        {list.map((r) => (
                          <ScheduleBadge
                            key={r.id}
                            row={r}
                            dateKey={cell.dateKey}
                            date={cell.date}
                            compact={isMobile}
                          />
                        ))}
                        {list.length === 0 && (
                          <div
                            className="text-xs"
                            style={{ color: 'var(--text-muted)', fontWeight: 800, opacity: 0.7 }}
                          >
                            -
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {isMobile && payrollCalculator && (
              <div
                className="scheduler-mobile-payroll"
                style={{
                  marginTop: 12,
                  display: 'grid',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 16,
                  border: '1px solid var(--border-soft)',
                  background: 'rgba(255,255,255,0.03)',
                  overflow: 'visible',
                }}
              >
                {payrollCalculator}
              </div>
            )}
          </div>
        </div>
      </section>

      <Modal
        open={isMobile && monthFullscreenOpen}
        onClose={() => setMonthFullscreenOpen(false)}
        title={`${monthLabel} 스케줄`}
        fullScreen
        className="scheduler-fullscreen"
      >
        {loading ? (
          <div>Loading…</div>
        ) : (
          <div className="scheduler-fullscreen-grid">
            {grid.filter((cell) => cell.kind !== 'blank').map((cell) => {
              const list = filterVisibleSchedules(getDayList(cell.dateKey));
              const holiday = holidays?.get(cell.dateKey);
              return (
                <div key={cell.key} className="scheduler-fullscreen-day">
                  <div className="scheduler-fullscreen-date" style={holiday ? { color: '#ef4444' } : undefined} title={holiday?.name}>
                    {cell.dayNum} {dowLabels[cell.date.getDay()]}
                  </div>
                  {list.length === 0 ? (
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>-</div>
                  ) : (
                    list.map((row) => {
                      const { bg, border, accent, leftAccent } = badgeStyle(row);
                      return (
                        <div
                          key={row.id}
                          className="scheduler-fullscreen-shift"
                          style={{ background: bg, borderColor: border, borderLeft: leftAccent ? `4px solid ${leftAccent}` : undefined }}
                        >
                          <ShiftName row={row} fontSize={11} />
                          <span style={{ color: accent }}>
                            {getScheduleMetaLabel(cell.date, row)}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <Modal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={isMobile ? null : detailDateKey ? detailDateKey : 'Schedule'}
        size="content"
      >
        {isMobile ? (
          <div style={{ display: 'grid', gap: 10 }}>
            {detailDate && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  paddingBottom: 4,
                }}
              >
                <div style={{ fontWeight: 1000, fontSize: 18 }}>{detailDate.getDate()}</div>
              </div>
            )}
            {detailDate && (
              <div style={{ display: 'grid', gap: 8 }}>
                {detailList.length === 0 ? (
                  <div style={{ color: 'var(--text-muted)', fontWeight: 800 }}>No schedule.</div>
                ) : (
                  detailList.map((r) => {
                    const { bg, border, accent, leftAccent } = badgeStyle(r);
                    return (
                      <div
                        key={r.id}
                        style={{
                          padding: '12px 12px',
                          borderRadius: 16,
                          border: `1px solid ${border}`,
                          borderLeft: leftAccent ? `4px solid ${leftAccent}` : undefined,
                          background: bg,
                          display: 'grid',
                          gap: 4,
                        }}
                      >
                        <ShiftName row={r} fontSize={14} />
                        <div style={{ fontWeight: 900, fontSize: 12, color: accent }}>
                          {getScheduleMetaLabel(detailDate, r)}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="text-sm" style={{ display: 'grid', gap: 10 }}>
            <div style={{ color: 'var(--text-muted)', fontWeight: 900 }}>
              {isAdmin ? '관리자는 PC에서 드래그로 배정/수정합니다.' : '조회 전용 화면입니다.'}
            </div>
            {detailDate && (
              <div style={{ display: 'grid', gap: 8 }}>
                {detailList.length === 0 ? (
                  <div style={{ color: 'var(--text-muted)', fontWeight: 800 }}>No schedule.</div>
                ) : (
                  detailList.map((r) => (
                    <ScheduleBadge key={r.id} row={r} dateKey={detailDateKey} date={detailDate} />
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={resetMonthOpen}
        onClose={() => setResetMonthOpen(false)}
        title="Reset month"
        size="content"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
            <Button variant="outline" size="sm" onClick={() => setResetMonthOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={handleResetMonth}
              disabled={busy || loading}
            >
              Reset
            </Button>
          </div>
        }
      >
        <div style={{ width: 'min(520px, 90vw)', whiteSpace: 'pre-line', fontWeight: 800 }}>
          {`해당 월 스케줄을 모두 삭제합니다.\n${monthStartKey} ~ ${monthEndKey}`}
        </div>
      </Modal>
    </div>
  );
}
