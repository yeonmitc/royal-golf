import assert from 'node:assert/strict';
import test from 'node:test';
import { getThreeStaffDailyRate, getThreeStaffShiftsForDate } from './threeStaffSchedule.js';

const staff = ['Janice', 'Berlyn', 'New'];
const shiftsOn = (day) => getThreeStaffShiftsForDate(new Date(2026, 10, 29 + day), staff);
const isFull = ({ type }) => type === 'FT-M' || type === 'FT-E';
const isMorning = ({ type }) => type === 'M' || type === 'FT-M';

function workBlocks(days) {
  const blocks = [];
  for (const day of days) {
    const last = blocks.at(-1);
    if (last && last.at(-1) === day - 1) last.push(day);
    else blocks.push([day]);
  }
  return blocks.map((block) => block.length);
}

test('four-week cycle follows staffing, FT, and work-block rules', () => {
  for (let week = 0; week < 4; week++) {
    const workdays = new Map(staff.map((name) => [name, []]));
    const fullDays = new Map(staff.map((name) => [name, []]));

    for (let day = 0; day < 7; day++) {
      const shifts = shiftsOn(week * 7 + day);
      assert.equal(shifts.length, 2);
      assert.equal(new Set(shifts.map(({ employee }) => employee)).size, 2);
      assert.equal(shifts.filter(isMorning).length, 1);
      assert.equal(shifts.filter((shift) => !isMorning(shift)).length, 1);
      assert.equal(shifts.filter(isFull).length, [0, 1].includes(day) ? 2 : [5, 6].includes(day) ? 1 : 0);

      for (const shift of shifts) {
        workdays.get(shift.employee).push(day);
        if (isFull(shift)) fullDays.get(shift.employee).push(day);
      }
    }

    assert.deepEqual([...workdays.values()].map((days) => days.length), [6, 4, 4]);
    assert.deepEqual([...fullDays.values()].map((days) => days.length), [2, 2, 2]);
    assert.deepEqual(workBlocks(workdays.get('Janice')), [3, 3]);
    assert.deepEqual(workBlocks(workdays.get('New')), [4]);
    assert.deepEqual(fullDays.get('Berlyn'), [5, 6]);
    for (const name of ['Janice', 'Berlyn']) {
      if (workdays.get(name).length === 5) {
        assert.deepEqual([...workBlocks(workdays.get(name))].sort(), [2, 3]);
      }
    }
  }
});

test('adjacent workdays keep one time band through all four week boundaries', () => {
  for (let day = 0; day < 28; day++) {
    const today = shiftsOn(day);
    const tomorrow = shiftsOn(day + 1);
    for (const shift of today) {
      const next = tomorrow.find(({ employee }) => employee === shift.employee);
      if (next) assert.equal(isMorning(shift), isMorning(next));
    }
  }
});

test('cycle repeats across month and year boundaries', () => {
  for (const day of [-28, -1, 0, 1, 6, 20, 21, 27, 28, 365]) {
    assert.deepEqual(shiftsOn(day), shiftsOn(day + 28));
  }
});

test('daily pay uses actual hours for automatic and manual schedules', () => {
  for (const hours of [4.5, 5, 5.5, 6, 6.5, 7, 7.99]) assert.equal(getThreeStaffDailyRate(hours), 500);
  for (const hours of [8, 8.5, 9, 9.5]) assert.equal(getThreeStaffDailyRate(hours), 650);
  for (const hours of [10, 10.5, 11]) assert.equal(getThreeStaffDailyRate(hours), 750);
  for (const hours of [0, -1, NaN, Infinity]) assert.equal(getThreeStaffDailyRate(hours), null);
});
