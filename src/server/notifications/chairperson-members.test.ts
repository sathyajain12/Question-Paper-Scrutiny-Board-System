/**
 * The appointment letter lists the HoD once — as Chairperson — even when they
 * were also picked as a member. Pure; nothing is sent.
 */
import { describe, expect, it } from 'vitest';
import type { FacultyMember } from '@shared/types';
import { personKey, withoutChairperson } from './board-notifications';

const member = (name: string, email: string): FacultyMember => ({
  name,
  email,
  campus: 'Prasanthi Nilayam',
  department: 'DUG-QPSB-PHY',
});

describe('withoutChairperson', () => {
  const chair = [{ name: 'Dr. K. Ramesh Kumar', email: 'hod.phy@sssihl.edu.in' }];

  it('drops the HoD when listed with the same address', () => {
    const out = withoutChairperson(
      [member('Dr. K. Ramesh Kumar', 'hod.phy@sssihl.edu.in'), member('Dr. A. Rao', 'arao@sssihl.edu.in')],
      chair,
    );
    expect(out.map((m) => m.name)).toEqual(['Dr. A. Rao']);
  });

  it('drops the HoD listed under another address, matching the name', () => {
    const out = withoutChairperson(
      [member('Prof. K Ramesh Kumar', 'kramesh@sssihl.edu.in'), member('Dr. A. Rao', 'arao@sssihl.edu.in')],
      chair,
    );
    expect(out.map((m) => m.name)).toEqual(['Dr. A. Rao']);
  });

  it('keeps everyone else', () => {
    const members = [member('Dr. A. Rao', 'arao@sssihl.edu.in'), member('Dr. K. Ramesh', 'kr@sssihl.edu.in')];
    expect(withoutChairperson(members, chair)).toEqual(members);
  });

  it('ignores titles, case and punctuation in names', () => {
    expect(personKey('Dr. K. Ramesh Kumar')).toBe(personKey('prof k ramesh  KUMAR'));
  });
});
