import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GoogleLogin } from '@react-oauth/google';
import axios from 'axios';
import tceBanner from './tce-banner.png';
import tceLogo from './tce-logo.png';
import tceLogo12 from './TCE-LOGO12.png';
import AppraisalPrintDocument from './AppraisalPrintDocument.jsx';
import { exportAppraisalToExcel } from './excelExporter.js';
import { exportAppraisalToPDF, exportIqacRosterPDF } from './pdfExporter.js';
import { computeEffectiveScores, SUBSECTION_MAX_MARKS, SUBSECTION_MAX_MARKS_ARCH, SECTION_MAX_MARKS } from './scoringEngine.js';
import DepartmentManagementModal from './DepartmentManagementModal.jsx';
import FacultyRegistrationModal from './FacultyRegistrationModal.jsx';
import AnalyticsDashboard from './AnalyticsDashboard.jsx';
import AcademicTimelinePicker, { FIRST_ACADEMIC_YEAR, isAcademicYearStarted } from './AcademicTimelinePicker.jsx';
import AppDateInput, {
  parseDateStringToIso,
  formatIsoToDisplay,
  getCalendarRangeForBatch,
  computeExpectedEndDate,
  calculateInclusiveDays,
  CALENDAR_BY_SUBSECTION,
} from './AppDateInput.jsx';
import AppLinkInput, { parseLink } from './AppLinkInput.jsx';
import { API_BASE_URL } from './apiBase.js';
import {
  isAidedFacultyRecord,
  isNonMarkableAppraisal,
  AIDED_SECTION_SUBTITLES,
  getAidedSubsectionDescription,
} from './aidedFaculty.js';

// ── Module-level constants ────────────────────────────────────────────────────

// Resolves the active JWT from every known localStorage key slot (prioritizing the active user profile).
const getAuthToken = () => {
  try {
    const raw = window.localStorage.getItem('tce_appraisal_user') || window.localStorage.getItem('STORAGE_USER_KEY');
    if (raw) {
      const parsedToken = JSON.parse(raw)?.token;
      if (parsedToken) return parsedToken;
    }
  } catch { /* ignore parse errors */ }
  const directToken = window.localStorage.getItem('token') || window.localStorage.getItem('userToken');
  if (directToken) return directToken;
  return null;
};

const STATS = [
  { value: '1957', label: 'Founded' },
  { value: 'A++', label: 'NAAC Grade' },
  { value: '140+', label: 'Acre Campus' },
  { value: '350+', label: 'Faculty' },
];

export const KNOWN_HOD_EMAIL_SET = new Set([
  'spmcse@tce.edu',
  'jjlkarch@tce.edu', 'jinujoshua@tce.edu', 'jjkarch@tce.edu',
  'vvchem@tce.edu', 'velkannan@tce.edu',
  'samciv@tce.edu',
  'mkkdit@tce.edu',
  'bmece@tce.edu', 'naveenmegaa@tce.edu',
  'r_rajanprakash@tce.edu', 'rrpeee@tce.edu',
  'gjjeng@tce.edu',
  'cdcse@tce.edu', 'cdit@tce.edu',
  'aaamat@tce.edu', 'anithavalli@tce.edu',
  'pmmech@tce.edu', 'psmeee@tce.edu',
  'mmphy@tce.edu', 'manickam-mahendran@tce.edu',
  'rpift@tce.edu',
]);

export const FORMER_HOD_EMAIL_SET = new Set([
  'jeyamala@tce.edu',
  'mseee@tce.edu',
  'gsjarch@tce.edu',
  'gkmech@tce.edu',
]);

export const KNOWN_DEAN_EMAIL_SET = new Set([
  'sbeee@tce.edu', 'deanacad@tce.edu',
  'shalinie@tce.edu', 'smscse@tce.edu', 'deanmis@tce.edu',
  'gkgmech@tce.edu', 'deancd@tce.edu',
  'smmroomi@tce.edu', 'smmrece@tce.edu', 'deaninfra@tce.edu',
  'khh@tce.edu', 'khhece@tce.edu', 'deanind@tce.edu',
  'gbarch@tce.edu', 'deanstud@tce.edu',
  'spcse@tce.edu', 'sps@tce.edu', 'deancce@tce.edu',
  'pccse@tce.edu', 'pchitracse@tce.edu', 'headiqac@tce.edu',
  'deaneca@tce.edu', 'rvchem@tce.edu',
]);

export const KNOWN_REGISTRAR_EMAIL_SET = new Set([
  'rajaram_siva@tce.edu', 'srrece@tce.edu', 'registrar@tce.edu',
]);

export const hasFullDeanTitle = (str) =>
  /\b(dean|head\s*iqac)\b/i.test(
    String(str || '').replace(/\b(?:associate|assoc|asst|assistant|deputy|dy)\s*\.?\s*deans?\b/gi, '')
  );

export const hasFullRegistrarTitle = (str) =>
  /\bregistrar\b/i.test(
    String(str || '').replace(/\b(?:deputy|dy|asst|assistant)\s*\.?\s*registrar\b/gi, '')
  );

export const isRegistrarSubmissionRecord = (r) => {
  if (!r || typeof r !== 'object') return false;
  const em = String(r.email || r.facultyEmail || '').toLowerCase().trim();
  if (em === 'siddharthk@student.tce.edu' || em.endsWith('@student.tce.edu') || em.endsWith('@gmail.com')) {
    return false;
  }
  const desig = String(r.designation || '');
  const adminRows = r.section9Data?.adminResponsibilities || r.sectionData?.adminResponsibilities || [];
  return (
    Boolean(r.isRegistrarSubmission) ||
    KNOWN_REGISTRAR_EMAIL_SET.has(em) ||
    hasFullRegistrarTitle(desig) ||
    (Array.isArray(adminRows) && adminRows.some((a) => hasFullRegistrarTitle(a?.role || '')))
  );
};

// Hierarchy Precedence: Registrar > Dean (including Head IQAC) > Current HOD > Faculty
// Any member holding both a Dean / Head IQAC and HOD position (e.g. Dr. S. Parthasarathy, Dr. S. Mercy Shalinie, Dr. P. Chitra)
// is classified under Dean (the higher authority) and NOT under HOD.
export const isDeanSubmissionRecord = (r) => {
  if (!r || typeof r !== 'object' || isRegistrarSubmissionRecord(r)) return false;
  const em = String(r.email || r.facultyEmail || '').toLowerCase().trim();
  if (em === 'gkmech@tce.edu') return false;
  const desig = String(r.designation || '');
  // Note: Do NOT check section9Data.adminResponsibilities here — Associate Deans often select "Dean" in 9.3,
  // but must remain under Normal Faculty submissions rather than the Dean category.
  return Boolean(r.isDeanSubmission) || KNOWN_DEAN_EMAIL_SET.has(em) || hasFullDeanTitle(desig);
};

export const isHodSubmissionRecord = (r) => {
  if (!r || typeof r !== 'object' || isRegistrarSubmissionRecord(r) || isDeanSubmissionRecord(r)) return false;
  const em = String(r.email || r.facultyEmail || '').toLowerCase().trim();
  if (FORMER_HOD_EMAIL_SET.has(em)) return false;
  const desig = String(r.designation || '');
  // Exclude non-departmental "Center Head" titles (e.g., BEST - Center Head) unless explicitly in KNOWN_HOD_EMAIL_SET
  const cleanDesigForHod = desig.replace(/\bcent(?:er|re)\s+head\b/gi, '');
  return (
    Boolean(r.isHodSubmission) ||
    KNOWN_HOD_EMAIL_SET.has(em) ||
    /^hod[a-z]{2,6}@tce\.edu$/i.test(em) ||
    /\b(head|hod)\b/i.test(cleanDesigForHod)
  );
};

export const isRegistrarIqacApproved = (row) => {
  const iqStatus = String(row?.iqacStatus || '').toUpperCase().trim();
  return iqStatus === 'APPROVED' || iqStatus === 'IQAC APPROVED';
};

export const isRegistrarPrincipalApproved = (row) => {
  const prStatus = String(row?.principalApprovalStatus || '').toUpperCase().trim();
  const apStatus = String(row?.appraisalStatus || '').toUpperCase().trim();
  return ['APPROVED', 'RATIFIED', 'ENDORSED', 'PRINCIPAL APPROVED'].includes(prStatus) || apStatus === 'RATIFIED';
};

// ── Department inference from email suffix (mirrors server/index.js) ──────────
export function inferDepartmentFromEmail(email) {
  const clean = String(email || '').toLowerCase().trim();
  if (!clean) return '';
  if (clean === 'gkmech@tce.edu') return 'MECT';
  if (clean === 'dnjayakumar@tce.edu') return 'EEE';
  if (clean === 'govardhanans@tce.edu' || clean === 'msgmech@tce.edu' || clean === 'govardhanans07@gmail.com') return 'MECH';
  if (/eee@tce\.edu$/i.test(clean)) return 'EEE';
  if (/ece@tce\.edu$/i.test(clean)) return 'ECE';
  if (/mech@tce\.edu$/i.test(clean)) return 'MECH';
  if (/civ@tce\.edu$/i.test(clean)) return 'CIVIL';
  if (/it@tce\.edu$/i.test(clean)) return 'IT';
  if (/mect@tce\.edu$/i.test(clean)) return 'MECT';
  if (/csbs@tce\.edu$/i.test(clean)) return 'CSBS';
  if (/ca@tce\.edu$/i.test(clean)) return 'MCA';
  if (/(?:amcs|ds)@tce\.edu$/i.test(clean)) return 'AMCS';
  if (/arch@tce\.edu$/i.test(clean)) return 'ARCH';
  if (/mat@tce\.edu$/i.test(clean)) return 'MATH';
  if (/phy@tce\.edu$/i.test(clean)) return 'PHY';
  if (/chem@tce\.edu$/i.test(clean)) return 'CHEM';
  if (/eng@tce\.edu$/i.test(clean)) return 'ENG';
  if (/ft@tce\.edu$/i.test(clean)) return 'FT';
  if (/cse@tce\.edu$/i.test(clean)) return 'CSE';
  return '';
}

export const isHodApprovedOrLater = (recordOrStatus) => {
  if (!recordOrStatus) return false;
  if (typeof recordOrStatus === 'object') {
    const isReg = isRegistrarSubmissionRecord(recordOrStatus);
    const isDean = !isReg && isDeanSubmissionRecord(recordOrStatus);
    // isHodSubmission flag is authoritative; isDeanSubmission takes precedence over HOD
    const isHod = !isReg && !isDean && recordOrStatus.isHodSubmission === true;
    if (isReg || isDean || isHod) return true;
  }
  const status = typeof recordOrStatus === 'string'
    ? recordOrStatus
    : (recordOrStatus.appraisalStatus || '');
  const normStatus = String(status).toUpperCase().trim();
  // Explicitly block pending statuses so they never leak into "Approved by HOD" tab
  const PENDING_STATUSES = [
    'PENDING', 'SUBMITTED', 'PENDING REVIEW', 'PENDING HOD REVIEW',
    'FIX NEEDED', 'NOT APPROVED', 'DRAFT', 'REJECTED', 'NOT SUBMITTED'
  ];
  if (PENDING_STATUSES.includes(normStatus)) return false;
  const HOD_APPROVED_OR_LATER_STATUSES = [
    'APPROVED',
    'HOD APPROVED',
    'IQAC APPROVED',
    'NOT APPROVED BY IQAC',
    'RATIFIED',
    'ENDORSED',
    'PRINCIPAL APPROVED'
  ];
  return HOD_APPROVED_OR_LATER_STATUSES.includes(normStatus);
};

export const isIqacApprovedRecord = (row) => {
  if (!row) return false;
  const iqStatus = String(row.iqacStatus || '').toUpperCase().trim();
  if (iqStatus === 'APPROVED' || iqStatus === 'IQAC APPROVED') {
    return true;
  }
  if (!iqStatus || iqStatus === 'PENDING' || iqStatus.includes('PENDING')) {
    const prStatus = String(row.principalApprovalStatus || '').toUpperCase().trim();
    const apStatus = String(row.appraisalStatus || '').toUpperCase().trim();
    if (['RATIFIED', 'ENDORSED', 'APPROVED', 'PRINCIPAL APPROVED'].includes(prStatus) ||
        ['RATIFIED', 'ENDORSED', 'IQAC APPROVED', 'PRINCIPAL APPROVED'].includes(apStatus)) {
      return true;
    }
    return false;
  }
  return iqStatus === 'APPROVED' || iqStatus === 'IQAC APPROVED' || (iqStatus.includes('APPROVED') && !iqStatus.includes('NOT'));
};

export const isIqacNotApprovedRecord = (_row) => {
  // NEW RULE: "Not Approved" no longer exists anywhere in leadership roles.
  return false;
};

export const isIqacPendingRecord = (row) => {
  if (!row) return false;
  return !isIqacApprovedRecord(row);
};

export const SUBSECTION_LABEL_MAP = {
  '1.1': '1.1 Courses Handled',
  '1.2': '1.2 Course Files',
  '1.3': '1.3 Course Design',
  '1.4': '1.4 Value-Added Courses',
  '1.5': '1.5 Innovative Methods',
  '1.6': '1.6 Academic Collaborations',
  '1.7': '1.7 Mentoring System',
  '1.8': '1.8 NPTEL / Certifications',
  '1.9': '1.9 Student Feedback',
  '1.10': '1.10 Result Analysis',
  '1.11': '1.11 CO Attainment',
  '2.1': '2.1 Journal Publications',
  '2.2': '2.2 Citations Received',
  '2.3': '2.3 Total Q1 Citations',
  '2.4': '2.4 Books / Chapters',
  '2.5': '2.5 Conference Publications',
  '2.6': '2.6 Research Collaborations',
  '2.7': '2.7 PhD Scholars (Registered)',
  '2.8': '2.8 PhD Scholars (Awarded)',
  '3.1': '3.1 Patents Published',
  '3.2': '3.2 Patents Granted',
  '3.3': '3.3 Transfer of Technology',
  '3.4': '3.4 Prototypes Developed',
  '3.5': '3.5 Hackathon Mentoring & Prizes',
  '3.6': '3.6 Architectural Design Competitions',
  '4.1': '4.1 Sponsored Research Projects',
  '4.2': '4.2 Consultancy Work',
  '5.1': '5.1 International Engagement',
  '5.2': '5.2 Visiting Positions',
  '5.3': '5.3 Foreign Student Mentoring',
  '5.4': '5.4 Global Research Grants',
  '5.5': '5.5 International Advisory Boards',
  '5.6': '5.6 International Design Studio or other Collaborations',
  '6.1': '6.1 FDP / Workshops Attended',
  '6.2': '6.2 Programs / FDPs Organized',
  '6.3': '6.3 Invited Talks / Resource Person',
  '6.4': '6.4 Professional Body Memberships',
  '6.5': '6.5 Awards and Recognitions',
  '6.6': '6.6 Editorial / Reviewer Roles',
  '7.1': '7.1 Partial Delivery by Industry',
  '7.2': '7.2 Industrial Visits Organized',
  '7.3': '7.3 Student Internship Mentoring',
  '7.4': '7.4 Industry MoUs Signed',
  '8.1': '8.1 Student Project Publications',
  '8.2': '8.2 Student Co-curricular Mentoring',
  '8.3': '8.3 Student Innovation / Startups',
  '8.4': '8.4 Architectural Exhibition Guidance',
  '9.1': '9.1 Department Level Activities',
  '9.2': '9.2 College Level Activities',
  '9.3': '9.3 Institutional Development Responsibilities',
};

export const getSectionAndSubsectionLabel = (subKey) => {
  const sectionPrefixMap = {
    '1': 'Section I - Teaching & Learning',
    '2': 'Section II - Research Publications',
    '3': 'Section III - Patents and Innovation',
    '4': 'Section IV - Sponsored Research and Consultancy',
    '5': 'Section V - International Engagement & Rankings',
    '6': 'Section VI - Faculty Development & Professional Activities',
    '7': 'Section VII - Industry Interaction & Internship',
    '8': 'Section VIII - Student Development Activities',
    '9': 'Section IX - Institutional Development',
  };
  const subName = SUBSECTION_LABEL_MAP[subKey] || `Subsection ${subKey}`;
  const majorSec = String(subKey).split('.')[0];
  const secName = sectionPrefixMap[majorSec];
  if (secName) {
    return `${secName} (${subName})`;
  }
  return subName;
};

export const getScoreboardSectionConfig = (sectionId, isArch, scores = {}) => {
  const configs = {
    'I': {
      title: 'SECTION I SUBTOTAL',
      sectionName: 'Teaching & Learning',
      fullTitle: 'SECTION I: Teaching & Learning',
      score: scores.total || 0,
      max: 50,
      items: [
        { key: '1.1', label: '1.1 Courses Handled', value: scores.sub1_1 || 0, max: 8 },
        { key: '1.2', label: '1.2 Course File', value: scores.sub1_2 || 0, max: 5 },
        { key: '1.3', label: '1.3 Course Design', value: scores.sub1_3 || 0, max: 5 },
        { key: '1.4', label: '1.4 Value-Added', value: scores.sub1_4 || 0, max: 4 },
        ...(isArch ? [
          { key: '1.5.1', label: '1.5.1 Innovative Teaching Methods (Pedagogy & Fieldwork)', value: scores.sub1_5 || 0, max: 5 },
          { key: '1.5.2', label: '1.5.2 Studio Based Teaching and Design Education', value: scores.sub1_5_2 || 0, max: 3 },
          { key: '1.6', label: '1.6 Educational Tours & Case Study Visits', value: scores.sub1_6 || 0, max: 4 },
        ] : [
          { key: '1.5', label: '1.5 Innovative Methods', value: scores.sub1_5 || 0, max: 5 },
          { key: '1.6', label: '1.6 Academic Collaborations', value: scores.sub1_6 || 0, max: 4 },
        ]),
        { key: '1.7', label: '1.7 Mentoring System', value: scores.sub1_7 || 0, max: 2 },
        { key: '1.8', label: '1.8 NPTEL Certifications', value: scores.sub1_8 || 0, max: 4 },
        { key: '1.9', label: '1.9 Student Feedback', value: scores.sub1_9 || 0, max: 4 },
        { key: '1.10', label: '1.10 Result Analysis', value: scores.sub1_10 || 0, max: isArch ? 3 : 5 },
        { key: '1.11', label: '1.11 CO Attainment %', value: scores.sub1_11 || 0, max: isArch ? 3 : 4 },
      ],
    },
    'II': {
      title: 'SECTION II SUBTOTAL',
      sectionName: 'Research Publications',
      fullTitle: 'SECTION II: Research Publications',
      score: scores.section2Total || 0,
      max: 55,
      items: [
        { key: '2.1', label: '2.1 Journal Publications (SCI / Scopus Indexed)', value: scores.sub2_1 || 0, max: 15 },
        { key: '2.2', label: '2.2 Citations Received (Last 3 Years)', value: scores.sub2_2 || 0, max: 8 },
        { key: '2.3', label: '2.3 Total Q1 Citations', value: scores.sub2_3 || 0, max: 7 },
        { key: '2.4', label: '2.4 Books / Book Chapters Published', value: scores.sub2_4 || 0, max: 5 },
        { key: '2.5', label: '2.5 Conference Publications (Scopus / Web of Science)', value: scores.sub2_5 || 0, max: 4 },
        { key: '2.6', label: isArch ? '2.6 Creative Scholarship and Professional Writing' : '2.6 Research Collaborations & Projects', value: scores.sub2_6 || 0, max: isArch ? 6 : 5 },
        { key: '2.7', label: '2.7 PhD Scholars Guided (Registered)', value: scores.sub2_7 || 0, max: 5 },
        { key: '2.8', label: '2.8 PhD Scholars Guided (Degree Awarded)', value: scores.sub2_8 || 0, max: 6 },
      ],
    },
    'III': {
      title: 'SECTION III SUBTOTAL',
      sectionName: 'Patents and Innovation',
      fullTitle: 'SECTION III: Patents and Innovation',
      score: scores.section3Total || 0,
      max: 15,
      items: [
        { key: '3.1', label: '3.1 Number of Patents Published', value: scores.sub3_1 || 0, max: isArch ? 1 : 2 },
        { key: '3.2', label: '3.2 Number of Patents Granted', value: scores.sub3_2 || 0, max: isArch ? 3 : 6 },
        { key: '3.3', label: '3.3 Number of Transfer of Technology', value: scores.sub3_3 || 0, max: isArch ? 2 : 3 },
        { key: '3.4', label: '3.4 Number of Prototype / Product Developed (with Students)', value: scores.sub3_4 || 0, max: isArch ? 3 : 2 },
        { key: '3.5', label: '3.5 Hackathon Mentoring & Prizes (with Students)', value: scores.sub3_5 || 0, max: 2 },
        ...(isArch ? [{ key: '3.6', label: '3.6 Design Patents', value: scores.sub3_6 || 0, max: 4 }] : []),
      ],
    },
    'IV': {
      title: 'SECTION IV SUBTOTAL',
      sectionName: 'Sponsored Research and Consultancy',
      fullTitle: 'SECTION IV: Sponsored Research and Consultancy',
      score: scores.section4Total || 0,
      max: 15,
      items: [
        { key: '4.1', label: '4.1 Sponsored Research Project - PI / Co-PI', value: scores.sub4_1 || 0, max: 8 },
        { key: '4.2', label: '4.2 Consultancy Work', value: scores.sub4_2 || 0, max: 7 },
      ],
    },
    'V': {
      title: 'SECTION V SUBTOTAL',
      sectionName: 'International Engagement & Rankings Contribution',
      fullTitle: 'SECTION V: International Engagement & Rankings Contribution',
      score: scores.section5Total || 0,
      max: 10,
      items: [
        { key: '5.1', label: '5.1 International Engagement / MoU', value: scores.sub5_1 || 0, max: isArch ? 1 : 2 },
        { key: '5.2', label: '5.2 Visiting / Adjunct Position Abroad', value: scores.sub5_2 || 0, max: 4 },
        { key: '5.3', label: '5.3 Foreign Faculty / Student Hosted or Engaged', value: scores.sub5_3 || 0, max: isArch ? 1 : 2 },
        { key: '5.4', label: '5.4 QS / THE Reputation Survey Nominations Contribution', value: scores.sub5_4 || 0, max: 1 },
        { key: '5.5', label: '5.5 NIRF Survey Nomination', value: scores.sub5_5 || 0, max: 1 },
        ...(isArch ? [{ key: '5.6', label: '5.6 International Design Studio or other Collaborations', value: scores.sub5_6 || 0, max: 4 }] : []),
      ],
    },
    'VI': {
      title: 'SECTION VI SUBTOTAL',
      sectionName: 'Faculty Development & Professional Activities',
      fullTitle: 'SECTION VI: Faculty Development & Professional Activities',
      score: scores.section6Total || 0,
      max: 20,
      items: [
        { key: '6.1', label: '6.1 FDP / STTP Attended (5 days and above)', value: scores.sub6_1 || 0, max: 3 },
        { key: '6.2', label: '6.2 Programs (FDP/STTP/Workshops/others) Organized', value: scores.sub6_2 || 0, max: 4 },
        { key: '6.3', label: '6.3 Resource Person / Keynote Speaker', value: scores.sub6_3 || 0, max: 4 },
        { key: '6.4', label: '6.4 Professional Society Membership', value: scores.sub6_4 || 0, max: 1 },
        { key: '6.5', label: '6.5 Designation in Professional Body / Editorial Board', value: scores.sub6_5 || 0, max: 2 },
        { key: '6.6', label: '6.6 MOOCs Content Developed (TCE MOOC)', value: scores.sub6_6 || 0, max: 6 },
      ],
    },
    'VII': {
      title: 'SECTION VII SUBTOTAL',
      sectionName: 'Industry Interaction & Internship',
      fullTitle: 'SECTION VII: Industry Interaction & Internship',
      score: scores.section7Total || 0,
      max: 10,
      items: [
        { key: '7.1', label: '7.1 Partial delivery of regular courses by industry experts', value: scores.sub7_1 || 0, max: 4 },
        { key: '7.2', label: '7.2 Accompanying Industrial Visit', value: scores.sub7_2 || 0, max: 2 },
        { key: '7.3', label: '7.3 Faculty Internship in Industries', value: scores.sub7_3 || 0, max: 3 },
        { key: '7.4', label: '7.4 Employer / Alumni Engagement Activity', value: scores.sub7_4 || 0, max: 1 },
      ],
    },
    'VIII': {
      title: 'SECTION VIII SUBTOTAL',
      sectionName: 'Student Development Activities',
      fullTitle: 'SECTION VIII: Student Development Activities',
      score: scores.section8Total || 0,
      max: 5,
      items: [
        { key: '8.1', label: '8.1 UG/PG Student Project Publication- Journal/ Conference (Scopus indexed)', value: scores.sub8_1 || 0, max: isArch ? 1 : 2 },
        { key: '8.2', label: '8.2 Hackathon / Competition Mentoring', value: scores.sub8_2 || 0, max: 2 },
        { key: '8.3', label: '8.3 Startup / Incubation Support / Tech-Club', value: scores.sub8_3 || 0, max: 1 },
        ...(isArch ? [{ key: '8.4', label: '8.4 Student Exhibitions', value: scores.sub8_4 || 0, max: 1 }] : []),
      ],
    },
    'IX': {
      title: 'SECTION IX SUBTOTAL',
      sectionName: 'Institutional Development',
      fullTitle: 'SECTION IX: Institutional Development',
      score: scores.section9Total || 0,
      max: 20,
      items: [
        { key: '9.1', label: '9.1 Department Level Activities', value: scores.sub9_1 || 0, max: 10 },
        { key: '9.2', label: '9.2 College Level Activities', value: scores.sub9_2 || 0, max: 10 },
        { key: '9.3', label: '9.3 Administrative Responsibilities', value: scores.sub9_3 || 0, max: 20 },
      ],
    },
  };
  return configs[sectionId] || configs['I'];
};

export const getCurrentAcademicYear = () => {
  // Institutional active evaluation cycle at TCE is 2025-2026
  // For years past 2026, rolls automatically based on June cutoff
  const now = new Date();
  const year = now.getFullYear();
  if (year <= 2026) return '2025-2026';
  const month = now.getMonth() + 1; // 1-indexed (Jan = 1, June = 6)
  return month >= 6 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
};

export const getReviewerAppraisalYear = () => {
  // Appraisal year for leadership/reviewers is the previous academic year of the ongoing year
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1; // 1-indexed (Jan = 1, June = 6)
  const currentAcademicStart = month >= 6 ? year : year - 1;
  const appraisalStart = Math.max(2025, currentAcademicStart - 1);
  return `${appraisalStart}-${appraisalStart + 1}`;
};

export const generateTimelines = (startYear = 2025, endYear = 2100) => {
  const list = [];
  for (let y = startYear; y < endYear; y++) {
    list.push(`${y}-${y + 1}`);
  }
  return list;
};

const TIMELINES = generateTimelines(2025, 2100);
const MENTORING_BATCH_GROUPS = [
  {
    label: '4-Year UG Programs (B.E. / B.Tech)',
    options: ['2021 - 2025', '2022 - 2026', '2023 - 2027', '2024 - 2028', '2025 - 2029']
  },
  {
    label: '2-Year PG Programs (M.C.A. / M.E. / M.Tech)',
    options: ['2023 - 2025', '2024 - 2026', '2025 - 2027', '2026 - 2028']
  },
  {
    label: '5-Year Integrated Programs (M.Sc. Data Science / B.Arch)',
    options: ['2020 - 2025', '2021 - 2026', '2022 - 2027', '2023 - 2028', '2024 - 2029', '2025 - 2030']
  }
];

const MENTORING_BATCH_OPTIONS = [
  '2021 - 2025', '2022 - 2026', '2023 - 2027', '2024 - 2028', '2025 - 2029',
  '2023 - 2025', '2024 - 2026', '2025 - 2027', '2026 - 2028',
  '2020 - 2025', '2021 - 2026', '2022 - 2027', '2023 - 2028', '2024 - 2029', '2025 - 2030'
];
const SEMESTER_OPTIONS = [
  'Semester I',
  'Semester II',
  'Semester III',
  'Semester IV',
  'Semester V',
  'Semester VI',
  'Semester VII',
  'Semester VIII',
  'Semester IX',
  'Semester X',
];

const COURSE_SECTION_OPTIONS = ['A', 'B', 'C', 'D', '-'];

const ACADEMIC_COLLABORATION_TYPES = [
  'Joint Research Project',
  'Joint Publication / Patent',
  'Faculty Exchange Program',
  'Student Exchange Program',
  'Joint Course Design / Curriculum Development',
  'Joint/Adjunct Faculty Engagement',
  'Joint Conference / Seminar / Workshop',
  'Institutional MoU Activity',
  'Other Academic Collaboration',
];

const ACADEMIC_PERIOD_OPTIONS = (() => {
  const options = [];
  // 1-year academic periods from 2020 to 2100 (e.g., 2025 - 2026)
  for (let y = 2020; y <= 2099; y++) {
    options.push(`${y} - ${y + 1}`);
  }
  // 2-year periods (e.g., 2024 - 2026)
  for (let y = 2020; y <= 2098; y++) {
    options.push(`${y} - ${y + 2}`);
  }
  // 3-year project periods (e.g., 2023 - 2026)
  for (let y = 2020; y <= 2097; y++) {
    options.push(`${y} - ${y + 3}`);
  }
  // 5-year CAS / NAAC periods (e.g., 2020 - 2025)
  for (let y = 2020; y <= 2095; y++) {
    options.push(`${y} - ${y + 5}`);
  }
  return options;
})();

const STARTUP_DURATION_OPTIONS = [
  '1 Month',
  '3 Months',
  '6 Months',
  '1 Year',
  '2 Years',
  '3 Years',
  'Ongoing',
];

const COURSE_CODE_REGEX = /^[A-Z0-9]{5,7}$/i;

function isPlaceholderValue(v) {
  if (v === null || v === undefined) return true;
  const s = String(v).trim();
  if (s === '') return true;
  if (/^select\b/i.test(s)) return true;
  if (s.toLowerCase() === 'semester') return true;
  return false;
}

export const NUMERIC_FIELD_MAX_LIMITS = {
  attainmentPct: 100,
  passPercentage: 100,
  feedbackPct: 100,
};

export function getNumericFieldMax(columnOrName) {
  if (!columnOrName) return undefined;
  if (typeof columnOrName === 'object') {
    if (columnOrName.max !== undefined) return columnOrName.max;
    return NUMERIC_FIELD_MAX_LIMITS[columnOrName.name];
  }
  return NUMERIC_FIELD_MAX_LIMITS[columnOrName];
}

function sanitizeCountInput(val, max) {
  if (val === '' || val === null || val === undefined) return '';
  const trimmed = String(val).trim();
  if (trimmed === '') return '';
  if (trimmed.startsWith('-')) return '0';
  const cleaned = trimmed.replace(/[^0-9.]/g, '');
  if (cleaned === '' || cleaned === '.') return '';
  const parts = cleaned.split('.');
  const normalized = parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : parts[0];
  const num = parseFloat(normalized);
  if (Number.isNaN(num) || num < 0) return '0';
  if (max !== undefined && max !== null && num > max) return String(max);
  return normalized;
}

function handleCountKeyDown(e) {
  if (['-', '+', 'e', 'E'].includes(e.key)) {
    e.preventDefault();
  }
}

function handleWholeNumberKeyDown(e) {
  if (['-', '+', 'e', 'E', '.', ','].includes(e.key)) {
    e.preventDefault();
  }
}

function sanitizeWholeNumberInput(val, max) {
  if (val === '' || val === null || val === undefined) return '';
  const trimmed = String(val).trim();
  if (trimmed === '') return '';
  const cleaned = trimmed.replace(/[^0-9]/g, '');
  if (cleaned === '') return '';
  const num = parseInt(cleaned, 10);
  if (Number.isNaN(num) || num < 0) return '0';
  if (max !== undefined && max !== null && num > max) return String(max);
  return String(num);
}

export const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/i;
export const isValidDoi = (val) => {
  if (!val || typeof val !== 'string') return false;
  return parseLink(val).valid;
};
export const normalizeEventName = (str) => (!str ? '' : String(str).trim().toLowerCase().replace(/\s+/g, ' '));

export function convertToLakhs(raw) {
  if (raw === '' || raw === null || raw === undefined) return '';
  const num = parseFloat(raw);
  if (isNaN(num)) return raw;
  if (num < 0) return '0';
  if (num >= 1000) {
    const inLakhs = num / 100000;
    return parseFloat(inLakhs.toFixed(5)).toString();
  }
  return num.toString();
}

export const AppraisalFormContext = React.createContext({
  selectedTimeline: '2025-2026',
  activeSubsection: '1.1',
  setActiveSubsection: () => {},
  hackathonPrizes: [],
  hackathonMentoring: [],
  hideMarkingScheme: false,
  skipValidation: false,
  isArch: false,
});

const DEFAULT_ONLY_KEYS = new Set(['id', 'role', 'type', 'category', 'mode', 'status', 'level', 'evidenceSubmitted', 'approval', 'compliance']);

function isMeaningfullyFilledRow(row) {
  if (!row || typeof row !== 'object') return false;
  return Object.entries(row).some(([k, v]) => {
    if (k === 'id') return false;
    if (isPlaceholderValue(v)) return false;
    return !DEFAULT_ONLY_KEYS.has(k) || k === 'evidenceLink';
  });
}

function isAidedFilledRow(row) {
  if (!row || typeof row !== 'object') return false;
  return Object.entries(row).some(([k, v]) => {
    if (k === 'id' || k === 'evidenceSubmitted') return false;
    if (isPlaceholderValue(v)) return false;
    return String(v).trim() !== '';
  });
}

function cleanSectionArray(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.filter(isMeaningfullyFilledRow);
}

// Retains any row with at least one filled field during draft saves so work is never lost across devices
function cleanDraftArray(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    return Object.entries(row).some(([k, v]) => {
      if (k === 'id') return false;
      return v !== null && v !== undefined && String(v).trim() !== '';
    });
  });
}

function createRowId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Section I data vectors stay completely empty until the user starts adding rows.
function createEmptySectionState() {
  return {
    appraisalStatus: 'Draft',
    submittedAt: '',
    hodRemarks: '',
    coursesHandled: [],
    courseFiles: [],
    coursesDesigned: [],
    valueAdded: [],
    innovativeMethods: [],
    academicCollaborations: [],
    mentoring: [
      {
        id: 'mentoring-1',
        menteeCount: '',
        batch: '',
        description: '',
        evidenceLink: '',
      },
    ],
    certifications: [],
    studentFeedback: [],
    resultAnalysis: [],
    coAttainment: [],
    journalPapers: [],
    citationsReceived: { totalCount: '', evidenceLink: '' },
    q1Citations: { totalCount: '', evidenceLink: '' },
    bookPublications: [],
    conferencePapers: [],
    researchCollaborations: [],
    phdRegistered: [],
    phdAwarded: [],
    // Section III
    patentsPublished: [],
    patentsGranted: [],
    transferOfTechnology: [],
    prototypesDeveloped: [],
    hackathonPrizes: [],
    // Section IV
    researchProjects: [],
    consultancyProjects: [],
    // Section V
    internationalEngagement: [],
    visitingPositions: [],
    foreignFaculty: [],
    reputationSurvey: [],
    nirfSurvey: [],
    // Section VI
    fdpAttended: [],
    programsOrganized: [],
    resourcePerson: [],
    professionalMembership: [],
    editorialBoard: [],
    moocDeveloped: [],
    // Section VII
    partialDelivery: [],
    industrialVisits: [],
    facultyInternships: [],
    employerEngagement: [],
    // Section VIII
    projectPublications: [],
    hackathonMentoring: [],
    startupSupport: [],
    // Section IX
    deptActivities: [],
    collegeActivities: [],
    adminResponsibilities: [],
    // Architecture Specific Subsections (TSEDA)
    studioPedagogy: [],
    educationalTours: [],
    creativeScholarship: [],
    designPatents: [],
    internationalDesignStudio: [],
    studentExhibitions: [],
  };
}


function extractStringId(input) {
  if (!input) return '';
  if (typeof input === 'string') return input.trim();
  if (typeof input === 'object') {
    if (input._id) return extractStringId(input._id);
    if (input.id) return extractStringId(input.id);
    if (typeof input.toString === 'function') {
      const str = input.toString();
      if (str !== '[object Object]') return str.trim();
    }
  }
  return String(input).trim();
}

const CRITERIA_SECTION_MAP = [
  { key: '1.1', dataKey: 'coursesHandled', label: '1.1 Courses Handled', fields: ['courseCode', 'courseName', 'semester', 'studentsPassed', 'passPct', 'evidenceLink'] },
  { key: '1.2', dataKey: 'courseFiles', label: '1.2 Course Files', fields: ['courseCode', 'courseName', 'evidenceLink'] },
  { key: '1.3', dataKey: 'valueAdded', label: '1.3 Value Added / Add-on Courses', fields: ['courseName', 'durationHours', 'studentCount', 'evidenceLink'] },
  { key: '1.4', dataKey: 'innovativeMethods', label: '1.4 Innovative Teaching Methods', fields: ['courseCode', 'courseName', 'methodology', 'description', 'evidenceLink'] },
  { key: '1.5', dataKey: 'mentoring', label: '1.5 Mentoring & Student Guidance', fields: ['batch', 'menteeCount', 'description', 'evidenceLink'], isObject: true },
  { key: '1.6', dataKey: 'certifications', label: '1.6 Professional Certifications', fields: ['courseName', 'offeredBy', 'duration', 'evidenceLink'] },
  { key: '1.7', dataKey: 'studentFeedback', label: '1.7 Student Feedback', fields: ['courseCode', 'feedbackPct', 'evidenceLink'] },
  { key: '1.8', dataKey: 'resultAnalysis', label: '1.8 Result Analysis', fields: ['courseCode', 'passPct', 'evidenceLink'] },
  { key: '1.9', dataKey: 'coAttainment', label: '1.9 CO Attainment', fields: ['courseCode', 'coTargetMet', 'evidenceLink'] },
  { key: '2.1', dataKey: 'journalPapers', label: '2.1 Journal Publications (SCI / Scopus)', fields: ['paperTitle', 'journalName', 'tier', 'doi', 'evidenceLink'] },
  { key: '2.2', dataKey: 'citationsReceived', label: '2.2 Citations Received', fields: ['totalCount', 'evidenceLink'], isObject: true },
  { key: '2.3', dataKey: 'q1Citations', label: '2.3 Total Q1 Citations', fields: ['totalCount', 'evidenceLink'], isObject: true },
  { key: '2.4', dataKey: 'bookPublications', label: '2.4 Books & Book Chapters Published', fields: ['title', 'publisher', 'type', 'evidenceLink'] },
  { key: '2.5', dataKey: 'conferencePapers', label: '2.5 Conference Publications', fields: ['paperTitle', 'proceedingName', 'evidenceLink'] },
  { key: '2.6', dataKey: 'researchCollaborations', label: '2.6 Research Collaborations', fields: ['title', 'partner', 'type', 'nirfRanking', 'qsRanking', 'evidenceLink'] },
  { key: '2.7', dataKey: 'phdRegistered', label: '2.7 PhD Scholars Registered', fields: ['scholarName', 'researchArea', 'evidenceLink'] },
  { key: '2.8', dataKey: 'phdAwarded', label: '2.8 PhD Scholars Awarded', fields: ['scholarName', 'researchArea', 'evidenceLink'] },
  { key: '3.1', dataKey: 'patentsPublished', label: '3.1 Patents Published', fields: ['title', 'refNumber', 'evidenceLink'] },
  { key: '3.2', dataKey: 'patentsGranted', label: '3.2 Patents Granted', fields: ['title', 'refNumber', 'evidenceLink'] },
  { key: '3.3', dataKey: 'transferOfTechnology', label: '3.3 Transfer of Technology', fields: ['title', 'industryPartner', 'evidenceLink'] },
  { key: '3.4', dataKey: 'prototypesDeveloped', label: '3.4 Prototypes Developed', fields: ['title', 'description', 'evidenceLink'] },
  { key: '3.5', dataKey: 'hackathonPrizes', label: '3.5 Hackathons Mentoring & Prizes', fields: ['eventName', 'prize', 'evidenceLink'] },
  { key: '4.1', dataKey: 'researchProjects', label: '4.1 Sponsored Research Projects', fields: ['projectName', 'fundingAgency', 'amount', 'evidenceLink'] },
  { key: '4.2', dataKey: 'consultancyProjects', label: '4.2 Consultancy Work', fields: ['projectName', 'clientName', 'amount', 'evidenceLink'] },
  { key: '5.1', dataKey: 'internationalEngagement', label: '5.1 International Engagement', fields: ['university', 'description', 'evidenceLink'] },
  { key: '5.2', dataKey: 'visitingPositions', label: '5.2 Adjunct / Visiting Positions', fields: ['institution', 'role', 'evidenceLink'] },
  { key: '6.1', dataKey: 'fdpAttended', label: '6.1 FDP / Workshops Attended', fields: ['programTitle', 'organizer', 'duration', 'evidenceLink'] },
  { key: '6.2', dataKey: 'programsOrganized', label: '6.2 Programs / FDPs Organized', fields: ['programTitle', 'role', 'duration', 'evidenceLink'] },
  { key: '6.3', dataKey: 'resourcePerson', label: '6.3 Invited Talks / Resource Person', fields: ['talkTitle', 'eventHost', 'evidenceLink'] },
  { key: '7.1', dataKey: 'partialDelivery', label: '7.1 Partial Delivery by Industry', fields: ['courseName', 'expertName', 'company', 'evidenceLink'] },
  { key: '7.2', dataKey: 'industrialVisits', label: '7.2 Industrial Visits Organized', fields: ['companyName', 'batch', 'evidenceLink'] },
  { key: '8.1', dataKey: 'projectPublications', label: '8.1 Student Project Publications', fields: ['projectTitle', 'studentNames', 'journalName', 'evidenceLink'] },
  { key: '9.1', dataKey: 'deptActivities', label: '9.1 Department Level Activities', fields: ['description', 'type', 'role', 'approval', 'evidenceLink'] },
  { key: '9.2', dataKey: 'collegeActivities', label: '9.2 College Level Activities', fields: ['description', 'category', 'role', 'approval', 'evidenceLink'] },
];

function mergeArrayRows(baseRows = [], overlayRows = []) {
  if (!Array.isArray(baseRows) || baseRows.length === 0) return (overlayRows || []).filter(isMeaningfullyFilledRow);
  if (!Array.isArray(overlayRows) || overlayRows.length === 0) return (baseRows || []).filter(isMeaningfullyFilledRow);

  const cleanOverlay = overlayRows.filter(isMeaningfullyFilledRow);
  const cleanBase = baseRows.filter(isMeaningfullyFilledRow);

  if (cleanOverlay.length === 0) return cleanBase;
  if (cleanBase.length === 0) return cleanOverlay;

  // Track existing row identities from overlay (overlay has freshest edits)
  const overlayKeys = new Set();
  cleanOverlay.forEach((row) => {
    if (row.id) overlayKeys.add(String(row.id));
    const ident = row.courseCode || row.paperTitle || row.title || row.projectTitle || row.programTitle || row.description;
    if (ident) overlayKeys.add(String(ident).toLowerCase().trim());
  });

  const result = [...cleanOverlay];

  // Retain non-duplicate rows from base so no faculty entries from other laptops are lost
  cleanBase.forEach((row) => {
    const rowId = row.id ? String(row.id) : null;
    const ident = (row.courseCode || row.paperTitle || row.title || row.projectTitle || row.programTitle || row.description)
      ? String(row.courseCode || row.paperTitle || row.title || row.projectTitle || row.programTitle || row.description).toLowerCase().trim()
      : null;

    const alreadyExists = (rowId && overlayKeys.has(rowId)) || (ident && overlayKeys.has(ident));
    if (!alreadyExists) {
      result.push(row);
    }
  });

  return result;
}

function mergeSectionState(baseState, overlayState) {
  if (!baseState) return overlayState || createEmptySectionState();
  if (!overlayState) return baseState || createEmptySectionState();

  const merged = { ...baseState };
  Object.keys(overlayState).forEach((key) => {
    const val = overlayState[key];
    if (Array.isArray(val)) {
      merged[key] = mergeArrayRows(baseState[key], val);
    } else if (val && typeof val === 'object') {
      merged[key] = {
        ...(merged[key] || {}),
        ...val,
      };
    } else if (val !== undefined && val !== null && val !== '') {
      merged[key] = val;
    }
  });

  return merged;
}

function normalizeSection6Data(sec6 = {}) {
  const fdpAttended = (sec6.fdpAttended || []).map((r) => {
    if (r.dateRange && r.endDate) {
      const calc = calculateInclusiveDays(r.dateRange, r.endDate);
      if (calc) {
        return { ...r, duration: calc };
      }
    }
    return r;
  });

  const programsOrganized = (sec6.programsOrganized || []).map((r) => {
    if (r.dateRange && r.endDate) {
      const calc = calculateInclusiveDays(r.dateRange, r.endDate);
      if (calc) {
        return { ...r, days: calc };
      }
    }
    return r;
  });

  const editorialBoard = (sec6.editorialBoard || []).map((r) => {
    let fromDate = r.fromDate || '';
    let toDate = r.toDate || '';
    let isTillDate = Boolean(r.isTillDate);

    if (!fromDate && !toDate && !isTillDate && r.period) {
      const p = String(r.period).trim();
      if (p.toLowerCase().includes('present')) {
        isTillDate = true;
        fromDate = p.split(/\s+to\s+/i)[0] || '';
        toDate = '';
      } else if (p.includes(' to ')) {
        const parts = p.split(/\s+to\s+/i);
        fromDate = parts[0] || '';
        toDate = parts[1] || '';
      } else {
        fromDate = p;
      }
    }

    if (isTillDate) {
      toDate = '';
    }

    const computedPeriod = (fromDate || toDate || isTillDate)
      ? (isTillDate ? `${fromDate} to Present` : (fromDate && toDate ? `${fromDate} to ${toDate}` : fromDate))
      : (r.period || '');

    return {
      ...r,
      fromDate,
      toDate: isTillDate ? '' : toDate,
      isTillDate,
      period: computedPeriod,
    };
  });

  const moocDeveloped = (sec6.moocDeveloped || []).map((r) => {
    let internalStudents = r.internalStudents ?? '';
    let externalStudents = r.externalStudents ?? '';

    if ((internalStudents === '' || internalStudents === undefined) && (externalStudents === '' || externalStudents === undefined) && r.takersCount) {
      const tc = String(r.takersCount);
      const intMatch = tc.match(/Internal:\s*(\d+)/i);
      const extMatch = tc.match(/External:\s*(\d+)/i);

      if (intMatch || extMatch) {
        internalStudents = intMatch ? intMatch[1] : '';
        externalStudents = extMatch ? extMatch[1] : '';
      } else if (/^\d+$/.test(tc.trim())) {
        internalStudents = tc.trim();
        externalStudents = '0';
      }
    }

    const computedTakersCount = (internalStudents !== '' || externalStudents !== '')
      ? `Internal: ${internalStudents || 0}, External: ${externalStudents || 0}`
      : (r.takersCount || '');

    return {
      ...r,
      internalStudents,
      externalStudents,
      takersCount: computedTakersCount,
    };
  });

  return {
    ...sec6,
    fdpAttended,
    programsOrganized,
    editorialBoard,
    moocDeveloped,
  };
}

function flattenAppraisalRecord(record) {
  if (!record) return createEmptySectionState();
  const rawSec = record.sectionData || {};
  const ensureCourseSection = (rows) => {
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => {
      if (r && typeof r === 'object' && r.courseCode && !r.section) {
        return { ...r, section: 'A' };
      }
      return r;
    });
  };
  const res = {
    ...createEmptySectionState(),
    ...rawSec,
    ...(record.section1Data || {}),
    ...(record.section2Data || {}),
    ...(record.section3Data || {}),
    ...(record.section4Data || {}),
    ...(record.section5Data || {}),
    ...(normalizeSection6Data(record.section6Data || rawSec.section6Data || {})),
    ...(record.section7Data || {}),
    ...(record.section8Data || {}),
    ...(record.section9Data || {}),
  };
  if (res.coursesHandled) res.coursesHandled = ensureCourseSection(res.coursesHandled);
  if (res.courseFiles) res.courseFiles = ensureCourseSection(res.courseFiles);
  if (res.innovativeMethods) res.innovativeMethods = ensureCourseSection(res.innovativeMethods);
  if (res.resultAnalysis) res.resultAnalysis = ensureCourseSection(res.resultAnalysis);
  if (res.coAttainment) res.coAttainment = ensureCourseSection(res.coAttainment);
  if (res.mentoring && !Array.isArray(res.mentoring)) {
    const m = res.mentoring;
    res.mentoring = [
      {
        id: 'mentoring-1',
        menteeCount: m.menteeCount || '',
        batch: m.batch || '',
        description: m.description || '',
        evidenceLink: m.evidenceLink || '',
      },
    ];
  } else if (!res.mentoring) {
    res.mentoring = [];
  }
  let effectiveIqacStatus = record.iqacStatus || 'Pending';
  let effectiveAppraisalStatus = record.appraisalStatus || 'Pending';
  let effectivePrincipalStatus = record.principalApprovalStatus || 'Pending';
  const normIq = String(effectiveIqacStatus).toUpperCase().trim();
  const normPr = String(effectivePrincipalStatus).toUpperCase().trim();
  const normAp = String(effectiveAppraisalStatus).toUpperCase().trim();
  const isRegDoc = isRegistrarSubmissionRecord(record);

  if (isRegDoc) {
    if (normIq === 'APPROVED' || normIq === 'IQAC APPROVED') {
      effectiveIqacStatus = 'Approved';
    } else if (['NOT APPROVED', 'NOT APPROVED BY IQAC', 'REJECTED', 'NEEDS CLARIFICATION'].includes(normIq)) {
      effectiveIqacStatus = 'Pending';
    }
    if (['NOT APPROVED', 'REJECTED', 'NEEDS CLARIFICATION'].includes(normPr)) {
      effectivePrincipalStatus = 'Pending';
    } else if (['APPROVED', 'ENDORSED', 'PRINCIPAL APPROVED'].includes(normPr)) {
      effectivePrincipalStatus = 'Approved';
    } else if (normPr === 'RATIFIED') {
      effectivePrincipalStatus = 'Ratified';
    } else if (!record.principalApprovalStatus) {
      effectivePrincipalStatus = 'Pending';
    }
    if (['NOT APPROVED', 'FIX NEEDED', 'REJECTED', 'NOT APPROVED BY IQAC'].includes(normAp)) {
      effectiveAppraisalStatus = 'Pending';
    }
  } else {
    if (normIq === 'APPROVED' || normIq === 'IQAC APPROVED') {
      effectiveIqacStatus = 'Approved';
    } else if (normIq === 'NOT APPROVED' || normIq === 'NOT APPROVED BY IQAC' || normIq === 'REJECTED' || normIq === 'NEEDS CLARIFICATION') {
      effectiveIqacStatus = 'Pending';
    } else if (['RATIFIED', 'ENDORSED', 'APPROVED', 'PRINCIPAL APPROVED'].includes(normPr) || ['RATIFIED', 'ENDORSED', 'IQAC APPROVED', 'PRINCIPAL APPROVED'].includes(normAp)) {
      effectiveIqacStatus = 'Approved';
    } else if (normAp === 'NOT APPROVED BY IQAC' || normPr === 'NOT APPROVED') {
      effectiveIqacStatus = 'Pending';
    }

    if (normAp === 'NOT APPROVED BY IQAC') {
      effectiveAppraisalStatus = 'Approved';
    } else if (normAp === 'NOT APPROVED' || normAp === 'FIX NEEDED' || normAp === 'REJECTED') {
      effectiveAppraisalStatus = 'Pending';
    }
    effectivePrincipalStatus = record.principalApprovalStatus || (effectiveIqacStatus === 'Approved' ? 'Approved' : 'Pending');
  }

  return {
    ...res,
    ...(record.section9Data || {}),
    department: record.department || rawSec.department || '',
    departmentName: record.departmentName || rawSec.departmentName || '',
    submittedAt: record.submittedAt,
    ...(typeof record.nonMarkable === 'boolean' ? { nonMarkable: record.nonMarkable } : {}),
    ...(record.isAidedSubmission !== undefined ? { isAidedSubmission: record.isAidedSubmission } : {}),
    appraisalStatus: effectiveAppraisalStatus,
    hodRemarks: record.hodRemarks || rawSec.hodRemarks || '',
    subsectionRemarks: record.subsectionRemarks || rawSec.subsectionRemarks || {},
    hodSubsectionScores: record.hodSubsectionScores || rawSec.hodSubsectionScores || {},
    systemScore: record.systemScore || 0,
    iqacStatus: effectiveIqacStatus,
    iqacAuditRemarks: record.iqacAuditRemarks || '',
    iqacExcluded: Boolean(record.iqacExcluded),
    iqacEvaluatedAt: record.iqacEvaluatedAt || null,
    iqacEvaluatedBy: record.iqacEvaluatedBy || '',
    principalRemarks: record.principalRemarks || '',
    principalApprovalStatus: effectivePrincipalStatus,
    principalEndorsedAt: record.principalEndorsedAt || null,
  };
}

function hasSectionEntries(sectionData) {
  if (!sectionData || typeof sectionData !== 'object') return false;

  const arrayKeys = [
    'coursesHandled', 'courseFiles', 'coursesDesigned', 'valueAdded', 'innovativeMethods',
    'academicCollaborations', 'certifications', 'studentFeedback', 'resultAnalysis', 'coAttainment',
    'journalPapers', 'bookPublications', 'conferencePapers', 'researchCollaborations',
    'phdRegistered', 'phdAwarded', 'patentsPublished', 'patentsGranted', 'transferOfTechnology',
    'prototypesDeveloped', 'hackathonPrizes', 'researchProjects', 'consultancyProjects',
    'internationalEngagement', 'visitingPositions', 'foreignFaculty', 'reputationSurvey',
    'nirfSurvey', 'fdpAttended', 'programsOrganized', 'resourcePerson', 'professionalMembership',
    'editorialBoard', 'moocDeveloped', 'partialDelivery', 'industrialVisits', 'facultyInternships',
    'employerEngagement', 'projectPublications', 'hackathonMentoring', 'startupSupport',
    'deptActivities', 'collegeActivities', 'adminResponsibilities',
    // Architecture Specific Subsections (TSEDA)
    'studioPedagogy', 'educationalTours', 'creativeScholarship', 'designPatents',
    'internationalDesignStudio', 'studentExhibitions'
  ];

  for (const key of arrayKeys) {
    const arr = sectionData[key];
    if (Array.isArray(arr) && arr.some(isMeaningfullyFilledRow)) {
      return true;
    }
  }

  if (Array.isArray(sectionData.mentoring)) {
    if (sectionData.mentoring.some(isMeaningfullyFilledRow)) return true;
  } else if (
    Boolean(sectionData.mentoring?.menteeCount?.toString().trim()) ||
    Boolean(sectionData.mentoring?.batch?.toString().trim()) ||
    Boolean(sectionData.mentoring?.description?.toString().trim()) ||
    Boolean(sectionData.mentoring?.evidenceLink?.toString().trim())
  ) {
    return true;
  }

  if (
    Boolean(sectionData.citationsReceived?.totalCount?.toString().trim()) ||
    Boolean(sectionData.citationsReceived?.evidenceLink?.toString().trim()) ||
    Boolean(sectionData.q1Citations?.totalCount?.toString().trim()) ||
    Boolean(sectionData.q1Citations?.evidenceLink?.toString().trim())
  ) {
    return true;
  }

  return false;
}

function buildTimelineState() {
  const current = getCurrentAcademicYear();
  return {
    [current]: createEmptySectionState(),
  };
}

// HOD inbox starts completely empty â€” populated only by real faculty submissions.
function buildHodInboxState() {
  return {};
}

function normalizeDepartmentCode(rawDept) {
  if (!rawDept) return '';
  const d = String(rawDept).toUpperCase().trim();
  const map = {
    'CA': 'MCA',
    'CIV': 'CIVIL',
    'MATHS': 'MATH',
    'MAT': 'MATH',
    'CHEMISTRY': 'CHEM',
    'CHM': 'CHEM',
    'PHYSICS': 'PHY',
    'MCT': 'MECT',
    'AIDS': 'AI',
    'COMPUTER APPLICATIONS': 'MCA',
    'CIVIL ENGINEERING': 'CIVIL',
    'MATHEMATICS': 'MATH',
    'ARCHITECTURE': 'ARCH',
    'TSEDA': 'ARCH',
    'B.ARCH': 'ARCH',
    'THIAGARAJAR SCHOOL OF ARCHITECTURE': 'ARCH',
  };
  return map[d] || d;
}

function isArchDepartment(dept) {
  const norm = normalizeDepartmentCode(dept);
  return norm === 'ARCH' || String(dept || '').toUpperCase().includes('ARCH') || String(dept || '').toUpperCase().includes('TSEDA');
}

const TCE_DEPARTMENTS = [
  { code: 'ALL', name: 'All 17 Academic Departments' },
  { code: 'CSE', name: 'Computer Science and Engineering' },
  { code: 'ECE', name: 'Electronics and Communication Engineering' },
  { code: 'EEE', name: 'Electrical and Electronics Engineering' },
  { code: 'MECH', name: 'Mechanical Engineering' },
  { code: 'CIVIL', name: 'Civil Engineering' },
  { code: 'IT', name: 'Information Technology' },
  { code: 'MECT', name: 'Mechatronics' },
  { code: 'CSBS', name: 'Computer Science and Business Systems' },
  { code: 'MCA', name: 'Computer Applications' },
  { code: 'ARCH', name: 'Architecture' },
  { code: 'MATH', name: 'Mathematics' },
  { code: 'AMCS', name: 'Applied Mathematics and Computational Science' },
  { code: 'PHY', name: 'Physics' },
  { code: 'CHEM', name: 'Chemistry' },
  { code: 'ENG', name: 'English' },
  { code: 'AI', name: 'Artificial Intelligence' },
  { code: 'FT', name: 'Fashion Technology' }
];

function getUnauthorizedPortalMessage(email) {
  const userEmail = String(email || '').toLowerCase().trim();
  if (!userEmail) return null;
  if (
    (userEmail.endsWith('@gmail.com') || userEmail.endsWith('@googlemail.com')) &&
    userEmail !== 'deansiddharth@gmail.com' &&
    userEmail !== 'tcetestingmail@gmail.com'
  ) {
    return 'Personal @gmail.com accounts are not authorized to access the TCE Annual Faculty Report Portal. Please sign in with your official institutional email (@tce.edu).';
  }
  if (userEmail.endsWith('@student.tce.edu') && userEmail !== 'siddharthk@student.tce.edu') {
    return 'Student accounts (@student.tce.edu) are not authorized to access the Annual Faculty Report Portal. Please sign in with your official faculty email (@tce.edu).';
  }
  return null;
}

function getRoleFromEmail(email) {
  const userEmail = (email || '').toLowerCase().trim();

  if (userEmail === 'registrar@tce.edu' || userEmail === 'siddharthk@student.tce.edu') {
    return 'Registrar';
  }
  if (userEmail === 'deansiddharth@gmail.com') {
    return 'Faculty';
  }
  if (userEmail === 'principal@tce.edu' || userEmail === 'tcetestingmail@gmail.com') {
    return 'Principal';
  }
  if (userEmail === 'iqac@tce.edu' || userEmail === 'headiqac@tce.edu' || userEmail.includes('iqac')) {
    return 'IQAC';
  }
  if (/^hod[a-z]{2,6}@tce\.edu$/i.test(userEmail)) {
    return 'HOD';
  }

  return 'Faculty';
}

function getRoleBadgeClass(role) {
  if (role === 'Registrar' || role === 'Principal') {
    return 'bg-purple-200 text-purple-950 font-black border-purple-300';
  }
  return role === 'HOD'
    ? 'bg-amber-300 text-[#3B1013]'
    : 'bg-white/10 text-white';
}

function getScoreBadgeClass(value, max) {
  if (value === 0) {
    return 'bg-slate-100 text-slate-600';
  }

  if (value >= max) {
    return 'bg-emerald-500 text-white';
  }

  return 'bg-amber-400 text-amber-950';
}

function toNumber(value) {
  const parsed = Number(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function isValidCourseCode(value) {
  return COURSE_CODE_REGEX.test(String(value ?? '').trim());
}

function isValidEvidenceLink(value) {
  if (!value || typeof value !== 'string') return false;
  return parseLink(value).valid;
}

function isNonEmpty(value) {
  if (value === undefined || value === null) return false;
  return Boolean(String(value).trim());
}

/**
 * Flags duplicate course codes only when no named section is selected (empty or '-').
 * Rows with an explicit section (e.g., A, B, C, D) are allowed to repeat a course code.
 */
function hasDuplicateCourseCodeRow(targetRow, allRows = []) {
  if (!targetRow || !isNonEmpty(targetRow.courseCode) || !Array.isArray(allRows) || allRows.length === 0) {
    return false;
  }
  const targetSection = String(targetRow.section || '').trim().toUpperCase();
  if (targetSection && targetSection !== '-') {
    return false;
  }
  const norm = String(targetRow.courseCode || '').trim().toLowerCase();
  return allRows.some((other) => {
    if (!other || other === targetRow) return false;
    if (other.id && targetRow.id && other.id === targetRow.id) return false;
    const otherCode = String(other.courseCode || '').trim().toLowerCase();
    if (otherCode !== norm) return false;
    const otherSection = String(other.section || '').trim().toUpperCase();
    return !otherSection || otherSection === '-';
  });
}

function getRowValidationErrors(row, columns, allRows = [], options = {}) {
  const errors = {};

  columns.forEach((column) => {
    if (column.condition && !column.condition(row)) {
      return;
    }

    if (column.isCalculatedDays || column.isReadOnly) {
      // Disabled / calculated fields are never shown as an error; dates/inputs carry required errors.
      return;
    }

    const rawValue = row[column.name];
    const value = typeof rawValue === 'string' ? rawValue : String(rawValue ?? '');
    const trimmed = value.trim();

    if (column.name === 'courseCode') {
      if (!isValidCourseCode(trimmed)) {
        errors[column.name] = true;
      } else if (hasDuplicateCourseCodeRow(row, allRows)) {
        errors[column.name] = 'duplicate';
      }
      return;
    }

    if (column.name === 'doi') {
      if (!trimmed) {
        errors[column.name] = true;
      } else if (!parseLink(trimmed).valid) {
        errors[column.name] = 'invalid_url';
      }
      return;
    }

    if (column.name === 'eventName' && options.crossHackathons) {
      const norm = normalizeEventName(trimmed);
      if (norm && options.crossHackathons.includes(norm)) {
        errors[column.name] = 'hackathon_duplicate';
      }
    }

    if (column.type === 'date') {
      if (column.name === 'toDate' && Boolean(row.isTillDate)) {
        return;
      }
      if (!trimmed) {
        errors[column.name] = true;
      } else {
        const iso = parseDateStringToIso(trimmed);
        if (iso === 'invalid') {
          errors[column.name] = 'invalid_date';
        } else {
          const cType = column.calendarType || 'none';
          if (options.batch && cType !== 'none') {
            const range = getCalendarRangeForBatch(options.batch, cType);
            if (range.minDate && range.maxDate && (iso < range.minDate || iso > range.maxDate)) {
              errors[column.name] = 'out_of_range';
            }
          }
          if (column.isEndDate) {
            const startVal = row[column.startDateField || 'startDate'] || row.dateRange || row.fromDate;
            const startIso = parseDateStringToIso(startVal);
            if (startIso && startIso !== 'invalid' && iso < startIso) {
              errors[column.name] = 'end_before_start';
            }
          }
        }
      }
      return;
    }

    if (column.type === 'timeline' || column.name === 'period') {
      if (!trimmed || isPlaceholderValue(trimmed)) {
        errors[column.name] = true;
      } else if (column.restrictToBatch && options.batch) {
        const normBatch = options.batch.replace(/\s+/g, '');
        const normVal = trimmed.replace(/\s+/g, '');
        if (normVal !== normBatch) {
          errors[column.name] = 'batch_mismatch';
        }
      }
      return;
    }

    if (column.name === 'evidenceLink' || column.type === 'url' || column.name === 'appointmentLink') {
      if (!trimmed) {
        errors[column.name] = true;
      } else {
        const parsed = parseLink(trimmed);
        if (!parsed.valid) {
          errors[column.name] = parsed.isGoogle && !parsed.fileId ? 'google_id_missing' : 'invalid_url';
        }
      }
      return;
    }

    if (column.type === 'select') {
      if (!trimmed || isPlaceholderValue(trimmed)) {
        errors[column.name] = true;
      }
      return;
    }

    if (column.type === 'number') {
      if (!trimmed) {
        if (!column.optional) {
          errors[column.name] = true;
        }
      } else {
        const num = Number(trimmed);
        const fieldMax = column.isLakhs ? undefined : getNumericFieldMax(column);
        if (Number.isNaN(num) || num < 0) {
          errors[column.name] = 'min_limit';
        } else if (fieldMax !== undefined && num > fieldMax) {
          errors[column.name] = 'max_limit';
        }
      }
      return;
    }

    if (!trimmed) {
      errors[column.name] = true;
    }
  });

  if (row.evidenceLink !== undefined && !isValidEvidenceLink(row.evidenceLink)) {
    const parsed = parseLink(row.evidenceLink);
    errors.evidenceLink = isNonEmpty(row.evidenceLink) ? (parsed.isGoogle && !parsed.fileId ? 'google_id_missing' : 'invalid_url') : true;
  }

  return errors;
}

function isRowValidForScoring(row, columns, allRows = []) {
  return Object.keys(getRowValidationErrors(row, columns, allRows)).length === 0;
}

function isRowValid(row, requireCourseCode, keyName) {
  if (!row) return false;
  if (requireCourseCode && !isValidCourseCode(row.courseCode)) return false;
  if (keyName && !isNonEmpty(row[keyName])) return false;
  if (!isValidEvidenceLink(row.evidenceLink)) return false;
  return true;
}

// ── Row-completion gate helpers ──────────────────────────────────────────────
// Each returns true when the last row of that subsection array is fully valid,
// meaning the "+ Add" button should be ENABLED. When the array is empty the
// button is always enabled (first-entry canvas rule).

function canAddCoursesHandled(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isValidCourseCode(last.courseCode) &&
    isNonEmpty(last.courseName) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddCourseFiles(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isValidCourseCode(last.courseCode) &&
    isNonEmpty(last.courseName) &&
    isNonEmpty(last.compliance) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddCoAttainment(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isValidCourseCode(last.courseCode) &&
    isNonEmpty(last.courseName) &&
    isNonEmpty(last.attainmentPct) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddCoursesDesigned(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isValidCourseCode(last.courseCode) &&
    isNonEmpty(last.courseName) &&
    isNonEmpty(last.remarks) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddValueAdded(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isNonEmpty(last.courseName) &&
    isNonEmpty(last.particulars) &&
    isNonEmpty(last.studentCount) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddResultAnalysis(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isValidCourseCode(last.courseCode) &&
    isNonEmpty(last.courseName) &&
    isNonEmpty(last.passPercentage) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddInnovativeMethods(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isValidCourseCode(last.courseCode) &&
    isNonEmpty(last.method) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddCertifications(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isNonEmpty(last.courseName) &&
    isNonEmpty(last.platform) &&
    isNonEmpty(last.certType) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddAcademicCollaborations(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isNonEmpty(last.organization) &&
    isNonEmpty(last.collaborationType) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddStudentFeedback(rows) {
  if (!rows || rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return (
    isNonEmpty(last.courseName || last.courseCode) &&
    isNonEmpty(last.feedbackPct) &&
    isValidEvidenceLink(last.evidenceLink)
  );
}

function canAddJournalPapers(rows) {
  if (!rows || rows.length === 0) return true;
  return !rows.some((r) => !r.paperTitle || !r.journalName || !r.tier || !r.evidenceLink);
}

function canAddBookPublications(rows) {
  if (!rows || rows.length === 0) return true;
  return !rows.some((r) => !r.title || !r.type || !r.evidenceLink);
}

function canAddConferencePapers(rows) {
  if (!rows || rows.length === 0) return true;
  return !rows.some((r) => !r.paperTitle || !r.proceedingName || !r.evidenceLink);
}

function canAddResearchCollaborations(rows) {
  if (!rows || rows.length === 0) return true;
  return !rows.some((r) => !r.title || !r.partner || !r.type || !r.evidenceLink);
}

function canAddPhdRegistered(rows) {
  if (!rows || rows.length === 0) return true;
  return !rows.some((r) => !r.scholarName || !r.researchArea || !r.evidenceLink);
}

function canAddPhdAwarded(rows) {
  if (!rows || rows.length === 0) return true;
  return !rows.some((r) => !r.scholarName || !r.researchArea || !r.vivaDate || !r.evidenceLink);
}

function canAddMentoring(rows) {
  const arr = Array.isArray(rows) ? rows : (rows ? [rows] : []);
  if (arr.length === 0) return true;
  const last = arr[arr.length - 1];
  return !!(last && last.menteeCount && last.batch && !isPlaceholderValue(last.batch) && last.description && isValidEvidenceLink(last.evidenceLink));
}



function canAddFdpAttended(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.programName && last.organizer && last.duration && last.dateRange && last.evidenceLink);
}
function canAddProgramsOrganized(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.programName && last.days && last.dateRange && last.role && last.participants && last.evidenceLink);
}
function canAddResourcePerson(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.eventName && last.level && last.topic && last.date && last.evidenceLink);
}
function canAddProfessionalMembership(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.societyName && last.membershipType && ((last.fromDate && last.toDate) || last.status) && last.evidenceLink);
}
function canAddEditorialBoard(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  const hasDateRequirement = last.fromDate && (last.isTillDate || last.toDate);
  return !!(last.bodyName && last.position && (hasDateRequirement || last.period) && last.evidenceLink);
}
function canAddMoocDeveloped(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.courseName && last.weeks && last.coFacultyCount && (last.internalStudents !== undefined || last.externalStudents !== undefined || last.takersCount) && last.evidenceLink);
}
function canAddPartialDelivery(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.courseDetails && last.mode && last.industryName && last.expertDetails && last.duration && last.date && last.evidenceLink);
}
function canAddIndustrialVisits(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.visitDetails && last.industry && last.studentsCount && last.date && last.evidenceLink);
}
function canAddFacultyInternships(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.industryName && last.duration && last.purpose && last.evidenceLink);
}
function canAddEmployerEngagement(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.activityName && last.involvedParty && last.date && last.evidenceLink);
}
function canAddProjectPublications(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.title && last.students && last.journalDetails && last.date && last.evidenceLink);
}
function canAddHackathonMentoring(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.eventName && last.students && last.outcome && last.dateRange && last.evidenceLink);
}
function canAddStartupSupport(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.startupName && last.role && last.duration && last.evidenceLink);
}
function canAddDeptActivities(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.description && last.type && last.role && last.approval && last.evidenceLink);
}
function canAddCollegeActivities(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.description && last.category && last.role && last.approval && last.evidenceLink);
}
function canAddAdminResponsibilities(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.role && last.evidenceLink);
}

function canAddPatentsPublished(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.refNumber && last.title && last.inventors && last.datePublished && last.evidenceLink);
}
function canAddPatentsGranted(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.refNumber && last.title && last.inventors && last.dateGranted && last.evidenceLink);
}
function canAddTransferOfTechnology(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.title && last.industryPartner && last.amount && last.evidenceLink);
}
function canAddPrototypesDeveloped(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.title && last.studentsInvolved && last.date && last.evidenceLink);
}
function canAddHackathonPrizes(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.eventName && last.studentsMentored && last.prize && last.date && last.evidenceLink);
}
function canAddResearchProjects(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  const dateOk = last.status === 'Completed' ? !!last.completedDate : true;
  return !!(last.projectName && last.fundingAgency && last.period && last.amount && last.role && last.status && dateOk && last.evidenceLink);
}
function canAddConsultancyProjects(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.title && last.clientDetails && last.period && last.amount && last.facultyInvolved && last.evidenceLink);
}
function canAddInternationalEngagement(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.institution && last.country && last.nature && last.startDate && last.endDate && last.evidenceLink);
}
function canAddVisitingPositions(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.institution && last.country && last.duration && ((last.fromDate && last.toDate) || last.period) && last.evidenceLink);
}
function canAddForeignFaculty(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.name && last.institution && last.engagementType && last.period && last.evidenceLink);
}
function canAddReputationSurvey(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.surveyName && last.contributionDetails && (last.date || last.startDate) && last.evidenceLink);
}
function canAddNirfSurvey(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.nominationDetails && (last.date || last.startDate) && last.evidenceLink);
}
function canAddStudioPedagogy(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.activityName && last.evidenceLink);
}
function canAddEducationalTours(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.place && last.evidenceLink);
}
function canAddCreativeScholarship(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.title && last.evidenceLink);
}
function canAddDesignPatents(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.refNumber && last.evidenceLink);
}
function canAddInternationalDesignStudio(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.institution && last.evidenceLink);
}
function canAddStudentExhibitions(rows) {
  if (rows.length === 0) return true;
  const last = rows[rows.length - 1];
  return !!(last.title && last.evidenceLink);
}

function computeSectionScores(sectionData = {}, role, deptOverride = '') {
  const resolvedDept = deptOverride || sectionData.department || sectionData.dept || '';
  const isArchMode = isArchDepartment(role) || isArchDepartment(resolvedDept);
  const targetDept = isArchMode ? 'ARCH' : (resolvedDept || 'CSE');
  return computeEffectiveScores(sectionData, sectionData.hodSubsectionScores || {}, targetDept);
}

function unusedComputeSectionScores(sectionData = {}, role) {
  const safeData = sectionData || {};
  const validCoursesHandledRows = (safeData.coursesHandled || []).filter(
    (row) =>
      isValidCourseCode(row.courseCode) &&
      isNonEmpty(row.courseName) &&
      isNonEmpty(row.type) &&
      isNonEmpty(row.semester) &&
      isValidEvidenceLink(row.evidenceLink)
  );
  const coursesHandledCount = validCoursesHandledRows.length;
  let coursesHandledScore = 0;
  if (coursesHandledCount === 1) {
    coursesHandledScore = 3;
  } else if (coursesHandledCount === 2) {
    coursesHandledScore = 6;
  } else if (coursesHandledCount >= 3) {
    coursesHandledScore = 8;
  }

  const courseFileScore = Math.min(
    (sectionData.courseFiles || []).reduce((sum, row) => {
      const rowIsValid =
        isValidCourseCode(row.courseCode) &&
        isNonEmpty(row.courseName) &&
        isNonEmpty(row.compliance) &&
        isValidEvidenceLink(row.evidenceLink);
      if (!rowIsValid) return sum;
      if (row.compliance === 'Full') return sum + 5;
      if (row.compliance === 'Partial') return sum + 3;
      return sum;
    }, 0),
    5
  );

  const coursesDesignedScore = Math.min(
    ((sectionData.coursesDesigned || []).filter(
      (row) =>
        isValidCourseCode(row.courseCode) &&
        isNonEmpty(row.courseName) &&
        isNonEmpty(row.remarks) &&
        isValidEvidenceLink(row.evidenceLink)
    ).length) * 2,
    5
  );

  const valueAddedScore = Math.min(
    ((sectionData.valueAdded || []).filter(
      (row) =>
        isNonEmpty(row.courseName) &&
        isNonEmpty(row.particulars) &&
        isNonEmpty(row.studentCount) &&
        isValidEvidenceLink(row.evidenceLink)
    ).length) * 2,
    4
  );

  const validInnovativeMethodsCount = (sectionData.innovativeMethods || []).filter(
    (row) =>
      isValidCourseCode(row.courseCode) &&
      isNonEmpty(row.method) &&
      isValidEvidenceLink(row.evidenceLink)
  ).length;
  let innovativeMethodsScore = 0;
  if (validInnovativeMethodsCount === 1) {
    innovativeMethodsScore = 2;
  } else if (validInnovativeMethodsCount === 2) {
    innovativeMethodsScore = 4;
  } else if (validInnovativeMethodsCount >= 3) {
    innovativeMethodsScore = 5;
  }

  const academicCollaborationsScore = Math.min(
    ((sectionData.academicCollaborations || []).filter(
      (row) =>
        isNonEmpty(row.organization) &&
        isNonEmpty(row.collaborationType) &&
        isValidEvidenceLink(row.evidenceLink)
    ).length) * 4,
    4
  );

  const mentoringList = Array.isArray(sectionData.mentoring)
    ? sectionData.mentoring
    : (sectionData.mentoring ? [sectionData.mentoring] : []);
  const mentoringScore = mentoringList.some(
    (row) =>
      row?.menteeCount &&
      toNumber(row.menteeCount) > 0 &&
      isNonEmpty(row.batch) &&
      isNonEmpty(row.description) &&
      isValidEvidenceLink(row.evidenceLink)
  )
    ? 2
    : 0;

  const certificationsScore = Math.min(
    ((sectionData.certifications || []).filter(
      (row) =>
        isNonEmpty(row.courseName) &&
        isNonEmpty(row.platform) &&
        isNonEmpty(row.certType) &&
        isValidEvidenceLink(row.evidenceLink)
    ).length) * 2,
    4
  );

  const studentFeedbackScore = Math.min(
    (sectionData.studentFeedback || []).reduce((sum, row) => {
      const rowIsValid =
        isValidCourseCode(row.courseCode) &&
        isNonEmpty(row.feedbackPct) &&
        isValidEvidenceLink(row.evidenceLink);
      if (!rowIsValid) return sum;
      const val = toNumber(row.feedbackPct);
      if (val > 90) return sum + 4;
      if (val >= 80) return sum + 3;
      if (val >= 75) return sum + 1;
      return sum;
    }, 0),
    4
  );

  const resultAnalysisScore = Math.min(
    (sectionData.resultAnalysis || []).reduce((sum, row) => {
      const rowIsValid =
        isValidCourseCode(row.courseCode) &&
        isNonEmpty(row.courseName) &&
        isNonEmpty(row.passPercentage) &&
        isValidEvidenceLink(row.evidenceLink);
      if (!rowIsValid) return sum;
      const val = toNumber(row.passPercentage);
      if (val >= 90) return sum + 5;
      if (val >= 80) return sum + 4;
      if (val >= 70) return sum + 3;
      if (val >= 60) return sum + 2;
      if (val > 0) return sum + 1;
      return sum;
    }, 0),
    5
  );

  const coAttainmentScore = Math.min(
    (sectionData.coAttainment || []).reduce((sum, row) => {
      const rowIsValid =
        isValidCourseCode(row.courseCode) &&
        isNonEmpty(row.courseName) &&
        isNonEmpty(row.attainmentPct) &&
        isValidEvidenceLink(row.evidenceLink);
      if (!rowIsValid) return sum;
      const val = toNumber(row.attainmentPct);
      if (val >= 70) return sum + 4;
      if (val >= 60) return sum + 3;
      if (val >= 50) return sum + 2;
      return sum;
    }, 0),
    4
  );

  const total = Math.min(
    coursesHandledScore +
      courseFileScore +
      coursesDesignedScore +
      valueAddedScore +
      innovativeMethodsScore +
      academicCollaborationsScore +
      mentoringScore +
      certificationsScore +
      studentFeedbackScore +
      resultAnalysisScore +
      coAttainmentScore,
    50
  );

  // --- Section II Scoring Engine ---
  // 2.1 Journal Papers: Map row.tier. Q1=6, Q2=4, Q3=2 marks per entry. Clamped to Max 15.
  const sub2_1 = Math.min(
    (safeData.journalPapers || []).reduce((sum, row) => {
      if (!isNonEmpty(row.paperTitle) && !isNonEmpty(row.journalName)) return sum;
      const t = String(row.tier || row.quartile || '').toUpperCase().trim();
      if (t.includes('Q1')) return sum + 6;
      if (t.includes('Q2')) return sum + 4;
      if (t.includes('Q3')) return sum + 2;
      return sum;
    }, 0),
    15
  );

  // 2.2 Citations Received: >=50=8, 25-49=5, 15-24=4, 5-14=3, 1-4=1. Max 8.
  const citationsVal = parseInt(
    safeData.citationsReceived?.totalCount ||
    (Array.isArray(safeData.citationsReceived)
      ? safeData.citationsReceived.reduce((sum, r) => sum + (parseInt(r?.totalCount || r?.count || r || 0, 10) || 0), 0)
      : 0),
    10
  );
  let sub2_2 = 0;
  if (citationsVal >= 50) sub2_2 = 8;
  else if (citationsVal >= 25) sub2_2 = 5;
  else if (citationsVal >= 15) sub2_2 = 4;
  else if (citationsVal >= 5) sub2_2 = 3;
  else if (citationsVal >= 1) sub2_2 = 1;

  // 2.3 Q1 Citations: >=25=7, 15-24=5, 6-14=3, 1-5=1. Max 7.
  const q1CitationsVal = parseInt(
    safeData.q1Citations?.totalCount ||
    (Array.isArray(safeData.q1Citations)
      ? safeData.q1Citations.reduce((sum, r) => sum + (parseInt(r?.totalCount || r?.count || r || 0, 10) || 0), 0)
      : 0),
    10
  );
  let sub2_3 = 0;
  if (q1CitationsVal >= 25) sub2_3 = 7;
  else if (q1CitationsVal >= 15) sub2_3 = 5;
  else if (q1CitationsVal >= 6) sub2_3 = 3;
  else if (q1CitationsVal >= 1) sub2_3 = 1;

  // 2.4 Books/Chapters: Map row.type. Book (Author)=5, Chapter/Editor=2 per entry. Clamped to Max 5.
  const sub2_4 = Math.min(
    (safeData.bookPublications || []).reduce((sum, row) => {
      if (!isNonEmpty(row.title)) return sum;
      if (row.type === 'Book (Author)') return sum + 5;
      if (row.type === 'Chapter' || row.type === 'Editor') return sum + 2;
      return sum;
    }, 0),
    5
  );

  // 2.5 Conference Papers: 1 mark per paper entry. Clamped to Max 4.
  const sub2_5 = Math.min(
    (safeData.conferencePapers || []).filter(r => isNonEmpty(r.paperTitle) || isNonEmpty(r.proceedingName)).length * 1,
    4
  );

  // 2.6 Collaborations: Map row.type. International=3, National/Industry=2 per entry. Clamped to Max 5.
  const sub2_6 = Math.min(
    (safeData.researchCollaborations || []).reduce((sum, row) => {
      if (!isNonEmpty(row.title) || !isNonEmpty(row.partner)) return sum;
      if (row.type === 'International') return sum + 3;
      if (row.type === 'National' || row.type === 'Industry') return sum + 2;
      return sum;
    }, 0),
    5
  );

  // 2.7 PhD Registered: 1 mark per active scholar entry. Clamped to Max 5.
  const sub2_7 = Math.min(
    (safeData.phdRegistered || []).filter(r => isNonEmpty(r.scholarName) && isNonEmpty(r.researchArea)).length * 1,
    5
  );

  // 2.8 PhD Awarded: 3 marks per awarded scholar entry. Clamped to Max 6.
  const sub2_8 = Math.min(
    (safeData.phdAwarded || []).filter(r => isNonEmpty(r.scholarName) && isNonEmpty(r.researchArea)).length * 3,
    6
  );

  const rawSection2Sum = sub2_1 + sub2_2 + sub2_3 + sub2_4 + sub2_5 + sub2_6 + sub2_7 + sub2_8;
  const section2Total = Math.min(rawSection2Sum, 55);

  // --- Section III Scoring Engine ---
  const sub3_1 = Math.min((safeData.patentsPublished || []).filter(r => isNonEmpty(r.title) || isNonEmpty(r.refNumber)).length * 1, 2);
  const sub3_2 = Math.min((safeData.patentsGranted || []).filter(r => isNonEmpty(r.title) || isNonEmpty(r.refNumber)).length * 3, 6);
  const sub3_3 = Math.min((safeData.transferOfTechnology || []).filter(r => isNonEmpty(r.title) && isNonEmpty(r.industryPartner)).length * 3, 3);
  const sub3_4 = Math.min((safeData.prototypesDeveloped || []).filter(r => isNonEmpty(r.title)).length * 1, 2);
  const sub3_5 = Math.min((safeData.hackathonPrizes || []).filter(r => isNonEmpty(r.eventName) && isNonEmpty(r.prize)).length * 2, 2);
  const section3Total = Math.min(sub3_1 + sub3_2 + sub3_3 + sub3_4 + sub3_5, 15);

  // --- Section IV Scoring Engine ---
  const sub4_1 = Math.min(
    (safeData.researchProjects || []).reduce((sum, row) => {
      if (!isNonEmpty(row.projectName)) return sum;
      const val = parseInt(row.amount || 0, 10);
      if (val >= 2000000) return sum + 8;
      if (val >= 1500000) return sum + 5;
      if (val >= 1000000) return sum + 3;
      if (val >= 500000) return sum + 2;
      if (val >= 100000) return sum + 1;
      return sum;
    }, 0),
    8
  );
  const sub4_2 = Math.min(
    (safeData.consultancyProjects || []).reduce((sum, row) => {
      if (!isNonEmpty(row.title)) return sum;
      const val = parseInt(row.amount || 0, 10);
      if (val >= 500000) return sum + 7;
      if (val >= 300000) return sum + 5;
      if (val >= 100000) return sum + 3;
      if (val > 0) return sum + 1;
      return sum;
    }, 0),
    7
  );
  const section4Total = Math.min(sub4_1 + sub4_2, 15);

  // --- Section V Scoring Engine ---
  const sub5_1 = Math.min((safeData.internationalEngagement || []).filter(r => isNonEmpty(r.institution) && isNonEmpty(r.country)).length * 1, 2);
  const sub5_2 = Math.min(
    (safeData.visitingPositions || []).reduce((sum, r) => {
      let dur = parseInt(r.durationDays || r.duration || 0, 10);
      if (!dur && r.fromDate && r.toDate) {
        dur = parseInt(calculateInclusiveDays(r.fromDate, r.toDate) || 0, 10);
      }
      if (dur >= 30) return sum + 4;
      if (dur >= 15) return sum + 3;
      if (dur >= 7) return sum + 2;
      return sum;
    }, 0),
    4
  );
  const sub5_3 = Math.min((safeData.foreignFaculty || []).filter(r => isNonEmpty(r.name) && isNonEmpty(r.institution)).length * 1, 2);
  const sub5_4 = Math.min((safeData.reputationSurvey || []).filter(r => isNonEmpty(r.surveyName) && (r.evidenceSubmitted || "").toLowerCase() === "yes").length * 1, 1);
  const sub5_5 = Math.min((safeData.nirfSurvey || []).filter(r => isNonEmpty(r.nominationDetails) && (r.evidenceSubmitted || "").toLowerCase() === "yes").length * 1, 1);
  const section5Total = Math.min(sub5_1 + sub5_2 + sub5_3 + sub5_4 + sub5_5, 10);

  // --- Section VI Scoring Engine ---
  const sub6_1 = Math.min(
    (safeData.fdpAttended || []).filter((r) => {
      if (!isNonEmpty(r.programName) || !isNonEmpty(r.organizer)) return false;
      const dur = Number(r.duration || (r.dateRange && r.endDate ? calculateInclusiveDays(r.dateRange, r.endDate) : 0));
      return dur >= 5;
    }).length * 2,
    3
  );
  const sub6_2 = Math.min(
    (safeData.programsOrganized || []).reduce((sum, row) => {
      if (!isNonEmpty(row.programName)) return sum;
      const days = parseInt(row.days || (row.dateRange && row.endDate ? calculateInclusiveDays(row.dateRange, row.endDate) : 0) || 0, 10);
      if (days >= 5) return sum + 2;
      if (days >= 2) return sum + 1;
      return sum;
    }, 0),
    4
  );
  const sub6_3 = Math.min(
    (safeData.resourcePerson || []).reduce((sum, row) => {
      if (!isNonEmpty(row.eventName) || !isNonEmpty(row.topic)) return sum;
      if (row.level === "International") return sum + 2;
      if (row.level === "National") return sum + 1;
      return sum;
    }, 0),
    4
  );
  const sub6_4 = Math.min((safeData.professionalMembership || []).filter(r => isNonEmpty(r.societyName) && (r.status || "").toLowerCase() === "active").length * 1, 1);
  const sub6_5 = Math.min((safeData.editorialBoard || []).filter(r => isNonEmpty(r.bodyName) && isNonEmpty(r.position)).length > 0 ? 2 : 0, 2);
  const sub6_6 = Math.min((safeData.moocDeveloped || []).filter(r => isNonEmpty(r.courseName)).length * 3, 6);
  const section6Total = Math.min(sub6_1 + sub6_2 + sub6_3 + sub6_4 + sub6_5 + sub6_6, 20);

  // --- Section VII Scoring Engine ---
  const sub7_1 = Math.min(
    (safeData.partialDelivery || []).reduce((sum, row) => {
      if (!isNonEmpty(row.courseDetails) || !isNonEmpty(row.industryName)) return sum;
      const hrs = parseFloat(row.duration || 0);
      if (hrs >= 6) return sum + 4;
      if (hrs >= 3) return sum + 2;
      if (hrs >= 1) return sum + 1;
      return sum;
    }, 0),
    4
  );
  const sub7_2 = Math.min((safeData.industrialVisits || []).filter(r => isNonEmpty(r.visitDetails) && isNonEmpty(r.industry)).length * 1, 2);
  const sub7_3 = Math.min(
    (safeData.facultyInternships || []).reduce((sum, row) => {
      if (!isNonEmpty(row.industryName)) return sum;
      const days = parseInt(row.duration || 0, 10);
      if (days >= 10) return sum + 3;
      if (days >= 5) return sum + 2;
      if (days >= 2) return sum + 1;
      return sum;
    }, 0),
    3
  );
  const sub7_4 = Math.min((safeData.employerEngagement || []).filter(r => isNonEmpty(r.activityName) && isNonEmpty(r.involvedParty)).length * 1, 1);
  const section7Total = Math.min(sub7_1 + sub7_2 + sub7_3 + sub7_4, 10);

  // --- Section VIII Scoring Engine ---
  const sub8_1 = Math.min((safeData.projectPublications || []).filter(r => isNonEmpty(r.title) && isNonEmpty(r.students)).length * 2, 2);
  const sub8_2 = Math.min((safeData.hackathonMentoring || []).filter(r => isNonEmpty(r.eventName) && isNonEmpty(r.students)).length * 1, 2);
  const sub8_3 = Math.min((safeData.startupSupport || []).filter(r => isNonEmpty(r.startupName) && isNonEmpty(r.role)).length > 0 ? 1 : 0, 1);
  const section8Total = Math.min(sub8_1 + sub8_2 + sub8_3, 5);

  // --- Section IX Scoring Engine ---
  const sub9_1 = Math.min(
    (safeData.deptActivities || []).reduce((sum, row) => {
      if (!isNonEmpty(row.description)) return sum;
      if (row.type === "DLCs and File Maintenance") return sum + 5;
      if (row.type === "Dept. Activity & File Maintenance") return sum + 2;
      return sum;
    }, 0),
    10
  );
  const sub9_2 = Math.min(
    (safeData.collegeActivities || []).reduce((sum, row) => {
      if (!isNonEmpty(row.description)) return sum;
      const cat = String(row.category || '').trim();
      const catLower = cat.toLowerCase();
      if (catLower.includes('dy.warden') || catLower.includes('dy. warden') || catLower.includes('deputy warden') || catLower.includes('women chief coordinator') || catLower.includes('chief coordinator') || catLower.includes('clc') || catLower.includes('alumni') || catLower.includes('5s')) return sum + 7;
      if (catLower.includes('associate dean') || catLower.includes('dy.registrar') || catLower.includes('dy. registrar') || catLower.includes('deputy registrar') || catLower.includes('dy.coe') || catLower.includes('dy. coe') || catLower.includes('deputy coe') || catLower.includes('warden')) return sum + 10;
      if (catLower.includes('internal review') || catLower.includes('iqac')) return sum + 5;
      if (catLower.includes('committee member') || catLower.includes('college level') || catLower.includes('others') || catLower === 'other') return sum + 3;
      return sum + 3;
    }, 0),
    10
  );
  const sub9_3 = Math.min((safeData.adminResponsibilities || []).filter(r => isNonEmpty(r.role) && (isNonEmpty(r.evidenceLink) || isNonEmpty(r.appointmentLink))).length > 0 ? 20 : 0, 20);
  const section9Total = Math.min(sub9_1 + sub9_2 + sub9_3, 20);

  const grandTotal = total + section2Total + section3Total + section4Total + section5Total + section6Total + section7Total + section8Total + section9Total;

  return {
    coursesHandled: coursesHandledScore,
    courseFile: courseFileScore,
    coursesDesigned: coursesDesignedScore,
    valueAdded: valueAddedScore,
    innovativeMethods: innovativeMethodsScore,
    academicCollaborations: academicCollaborationsScore,
    mentoring: mentoringScore,
    certifications: certificationsScore,
    studentFeedback: studentFeedbackScore,
    resultAnalysis: resultAnalysisScore,
    coAttainment: coAttainmentScore,
    total,
    sub2_1, sub2_2, sub2_3, sub2_4, sub2_5, sub2_6, sub2_7, sub2_8, section2Total,
    sub3_1, sub3_2, sub3_3, sub3_4, sub3_5, section3Total,
    sub4_1, sub4_2, section4Total,
    sub5_1, sub5_2, sub5_3, sub5_4, sub5_5, section5Total,
    sub6_1, sub6_2, sub6_3, sub6_4, sub6_5, sub6_6, section6Total,
    sub7_1, sub7_2, sub7_3, sub7_4, section7Total,
    sub8_1, sub8_2, sub8_3, section8Total,
    sub9_1, sub9_2, sub9_3, section9Total,
    grandTotal,
  };
}


const AutoGrowingTextarea = React.memo(function AutoGrowingTextarea({
  value = '',
  onChange,
  onFocus,
  title,
  ariaLabel,
  disabled,
  placeholder,
  hasError,
  className = '',
  maxHeight = 120,
}) {
  const textareaRef = useRef(null);

  const adjustHeight = () => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      const scrollHeight = el.scrollHeight;
      const minHeight = typeof window !== 'undefined' && window.innerWidth >= 640 ? 28 : 38;
      const targetHeight = Math.max(minHeight, Math.min(scrollHeight, maxHeight));
      el.style.height = `${targetHeight}px`;
      el.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
    }
  };

  useEffect(() => {
    adjustHeight();
  }, [value]);

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      value={value}
      onChange={(e) => {
        onChange(e);
        adjustHeight();
      }}
      onFocus={onFocus}
      title={title}
      aria-label={ariaLabel}
      disabled={disabled}
      placeholder={placeholder}
      className={`w-full rounded-md border ${
        hasError ? 'border-red-400' : 'border-slate-200'
      } bg-white py-1 px-2.5 text-xs text-slate-800 outline-none transition focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 placeholder:text-[11px] placeholder:text-gray-400 disabled:bg-slate-100 disabled:cursor-not-allowed resize-none whitespace-pre-wrap break-words leading-tight ${className}`}
      style={{ minHeight: '28px', maxHeight: `${maxHeight}px`, overflowY: 'hidden' }}
    />
  );
});

class SectionErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('Section Error caught by boundary:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 bg-rose-50 border border-rose-200 rounded-xl space-y-4 max-w-2xl mx-auto my-8">
          <div className="flex items-center gap-3 text-rose-800">
            <span className="text-2xl">⚠️</span>
            <h3 className="text-base font-bold">An unexpected display issue occurred in this section.</h3>
          </div>
          <p className="text-xs text-rose-700">
            {this.state.error?.message || 'Please return to overview or reload to continue.'}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                if (this.props.onReset) this.props.onReset();
              }}
              className="px-3 py-1.5 text-xs font-bold bg-[#4A1519] text-white rounded-md shadow-xs hover:bg-[#5a1c22]"
            >
              Back to Overview
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function DynamicArraySection({
  title,
  subtitle,
  rows = [],
  columns = [],
  rowErrors,
  onAdd,
  onChange,
  onRemove,
  canAdd,
  canRemove = true,
  showAdd = true,
  showRemove = true,
  disabled = false,
  hodRemark,
  subScore,
  maxScore,
  selectedTimeline,
  activeSubsection,
  setActiveSubsection,
  sectionError,
  calendarType: propCalendarType,
  calendarLabel: propCalendarLabel,
  headingNote,
}) {
  const safeRows = rows || [];
  const safeColumns = columns || [];
  const formContext = React.useContext(AppraisalFormContext);
  const effectiveBatch = selectedTimeline || formContext.selectedTimeline || '2025-2026';
  const effectiveActiveSub = activeSubsection || formContext.activeSubsection;
  const effectiveSetActiveSub = setActiveSubsection || formContext.setActiveSubsection;
  const subKey = title ? title.match(/^(\d+\.\d+(\.\d+)?)/)?.[1] : null;
  const hideMarkingScheme = Boolean(formContext.hideMarkingScheme);
  const skipValidation = Boolean(formContext.skipValidation);
  const formIsArch = Boolean(formContext.isArch);

  const effectiveCalendarType = useMemo(() => {
    if (subKey && ['3.3', '3.4', '3.5'].includes(subKey)) {
      return 'none';
    }
    if (subKey && CALENDAR_BY_SUBSECTION[subKey]) {
      return CALENDAR_BY_SUBSECTION[subKey];
    }
    if (propCalendarType && propCalendarType !== 'none') {
      return propCalendarType;
    }
    for (const col of safeColumns) {
      if (col.calendarType && col.calendarType !== 'none') {
        return col.calendarType;
      }
    }
    return 'academic';
  }, [propCalendarType, subKey, safeColumns]);

  const isDuplicateCourseCode = (code, rowId) => {
    if (!code || !isNonEmpty(code)) return false;
    const targetRow = safeRows.find((r) => r.id === rowId);
    return hasDuplicateCourseCodeRow(targetRow ? { ...targetRow, courseCode: code } : { id: rowId, courseCode: code }, safeRows);
  };

  const getFieldErrorText = (row, columnName) => {
    if (skipValidation) return '';
    if (columnName === 'toDate' && Boolean(row.isTillDate)) {
      return '';
    }
    const propErr = rowErrors?.[row.id]?.[columnName];

    if (columnName === 'doi') {
      if (propErr === 'invalid_doi' || propErr === 'invalid_url') {
        return 'Enter a valid link';
      }
      const val = String(row[columnName] || '').trim();
      if (val) {
        const parsed = parseLink(val);
        if (!parsed.valid) {
          return parsed.error || 'Enter a valid link';
        }
      }
    }

    if (columnName === 'eventName') {
      const val = normalizeEventName(row[columnName]);
      if (val) {
        if (subKey === '3.5') {
          const existsIn8_2 = (formContext.hackathonMentoring || []).some(
            (r) => normalizeEventName(r.eventName) === val
          );
          if (existsIn8_2) return 'Already entered in section 8.2';
        } else if (subKey === '8.2') {
          const existsIn3_5 = (formContext.hackathonPrizes || []).some(
            (r) => normalizeEventName(r.eventName) === val
          );
          if (existsIn3_5) return 'Already entered in section 3.5';
        }
      }
    }

    const colDef = safeColumns.find((c) => c.name === columnName);
    if (colDef && (colDef.isCalculatedDays || colDef.isReadOnly)) {
      return '';
    }
    if (colDef && colDef.condition && !colDef.condition(row)) {
      return '';
    }
    if (colDef && colDef.type === 'date') {
      const dateVal = String(row[columnName] || (columnName === 'date' ? row.startDate : '') || '').trim();
      if (dateVal) {
        const iso = parseDateStringToIso(dateVal);
        if (iso === 'invalid') {
          return 'Enter a valid date (DD.MM.YYYY or YYYY-MM-DD)';
        }
        if (colDef.isEndDate) {
          const startVal = row[colDef.startDateField || 'startDate'] || row.dateRange || row.fromDate;
          const startIso = parseDateStringToIso(startVal);
          if (startIso && startIso !== 'invalid' && iso < startIso) {
            return 'End date cannot be earlier than start date';
          }
        }
      }
    }

    if (columnName === 'courseCode') {
      if (propErr === 'duplicate' || isDuplicateCourseCode(row[columnName], row.id)) {
        return 'Subject code already used in this section';
      }
      if (propErr) {
        return 'Use 5-7 alphanumeric code (e.g., CS301).';
      }
      if (isNonEmpty(row[columnName]) && !isValidCourseCode(row[columnName])) {
        return 'Use 5-7 alphanumeric code (e.g., CS301).';
      }
      return '';
    }

    if (columnName === 'evidenceLink' || columnName === 'appointmentLink' || colDef?.type === 'url') {
      if (propErr === 'google_id_missing') {
        return 'Enter the full link of your file or folder';
      }
      if (propErr === 'invalid_url') {
        return 'Enter a valid link';
      }
      if (propErr) {
        return 'Supporting link required (e.g. Google Drive link).';
      }
      const val = row[columnName];
      if (isNonEmpty(val)) {
        const parsed = parseLink(val);
        if (!parsed.valid) {
          return parsed.error || 'Enter a valid link';
        }
      }
      return '';
    }

    if (propErr === 'max_limit') {
      const fieldMax = getNumericFieldMax(columnName);
      return `Maximum value is ${fieldMax ?? ''}.`;
    }
    if (propErr === 'min_limit') return 'Minimum value is 0.';

    if (propErr) {
      return 'Required field.';
    }
    return '';
  };

  const hasRowColumnError = (row, column) => {
    if (skipValidation) return false;
    if (column.condition && !column.condition(row)) return false;
    if (column.isCalculatedDays || column.isReadOnly) return false;
    if (column.name === 'toDate' && Boolean(row.isTillDate)) return false;
    if (rowErrors?.[row.id]?.[column.name]) return true;
    if (column.name === 'courseCode' && isNonEmpty(row[column.name])) {
      if (!isValidCourseCode(row[column.name]) || isDuplicateCourseCode(row[column.name], row.id)) {
        return true;
      }
    }
    if (column.name === 'doi' && isNonEmpty(row[column.name]) && !isValidDoi(row[column.name])) {
      return true;
    }
    if (column.name === 'eventName') {
      const val = normalizeEventName(row[column.name]);
      if (val) {
        if (subKey === '3.5' && (formContext.hackathonMentoring || []).some((r) => normalizeEventName(r.eventName) === val)) {
          return true;
        }
        if (subKey === '8.2' && (formContext.hackathonPrizes || []).some((r) => normalizeEventName(r.eventName) === val)) {
          return true;
        }
      }
    }
    return false;
  };

  const handleFieldFocus = () => {
    if (subKey && effectiveSetActiveSub) {
      effectiveSetActiveSub(subKey);
    }
  };

  const calendarLabel = useMemo(() => {
    if (propCalendarLabel) return propCalendarLabel;
    if (effectiveCalendarType === 'academic') {
      return 'Academic Year';
    }
    if (effectiveCalendarType === 'year') {
      return 'Calendar Year';
    }
    return null;
  }, [propCalendarLabel, effectiveCalendarType]);

  const renderColumnField = (column, row) => {
    const isTimelineCol = column.type === 'timeline' || (column.name === 'period' && column.type !== 'date');
    const isLinkCol = column.name === 'evidenceLink' || column.name === 'appointmentLink' || column.type === 'url';
    const isDateCol = column.name === 'fromDate' || column.name === 'toDate' || column.name === 'startDate' || column.name === 'endDate' || column.name === 'vivaDate';
    const isCheckCol = column.name === 'isTillDate' || column.type === 'checkbox';

    const fieldPlaceholder = column.name === 'toDate' && Boolean(row.isTillDate)
      ? 'Present / Ongoing'
      : isTimelineCol
        ? (column.placeholder || column.label || 'Select Period')
        : isDateCol
          ? (column.placeholder || column.label || 'Select Date')
          : column.type === 'select'
            ? (column.placeholder || (column.label && column.label.toLowerCase().startsWith('select ') ? column.label : `Select ${column.label}`))
            : isLinkCol
              ? (column.placeholder || column.label || 'Supporting Document Link')
              : (column.placeholder || column.label);

    if (isTimelineCol) {
      return (
        <div onFocus={handleFieldFocus} className="w-full">
          <AcademicTimelinePicker
            value={row[column.name] || ''}
            onChange={(val) => onChange(row.id, column.name, val)}
            disabled={disabled}
            isCompact={true}
            hideLabel={true}
            placeholder={fieldPlaceholder}
            title={fieldPlaceholder}
            ariaLabel={fieldPlaceholder}
            allowClear={true}
            currentAcademicYear={effectiveBatch}
            restrictToBatch={!skipValidation && Boolean(column.restrictToBatch || column.name === 'period')}
          />
          {getFieldErrorText(row, column.name) ? (
            <span className="mt-1 block text-[11px] sm:text-[10px] text-rose-600 font-medium break-words leading-tight">
              {getFieldErrorText(row, column.name)}
            </span>
          ) : null}
        </div>
      );
    }

    if (isCheckCol) {
      return (
        <>
          <label
            title={column.label}
            aria-label={column.label}
            className="flex items-center gap-2 h-[38px] sm:h-7 px-2.5 cursor-pointer select-none text-xs font-semibold text-slate-700 bg-white rounded-md border border-slate-200 hover:bg-slate-50 transition w-full"
          >
            <input
              type="checkbox"
              checked={Boolean(row[column.name])}
              disabled={disabled}
              onFocus={handleFieldFocus}
              title={column.label}
              aria-label={column.label}
              onChange={(event) => {
                const isChecked = event.target.checked;
                onChange(row.id, column.name, isChecked);
                if (isChecked && column.name === 'isTillDate') {
                  onChange(row.id, 'toDate', '');
                }
              }}
              className="w-4 h-4 sm:w-3.5 sm:h-3.5 accent-[#4A1519] rounded cursor-pointer shrink-0"
            />
            <span className="truncate">{column.label}</span>
          </label>
          {getFieldErrorText(row, column.name) ? (
            <span className="mt-1 block text-[11px] sm:text-[10px] text-rose-600 font-medium break-words leading-tight">
              {getFieldErrorText(row, column.name)}
            </span>
          ) : null}
        </>
      );
    }

    if (column.type === 'date') {
      const rawVal = row[column.name] || (column.name === 'date' ? row.startDate : '');
      return (
        <AppDateInput
          value={column.name === 'toDate' && Boolean(row.isTillDate) ? '' : (rawVal || '')}
          onChange={(val) => {
            onChange(row.id, column.name, val);
            if (column.endDateField && row[column.endDateField]) {
              const sIso = parseDateStringToIso(val);
              const eIso = parseDateStringToIso(row[column.endDateField]);
              if (sIso && eIso && eIso < sIso) {
                onChange(row.id, column.endDateField, '');
              }
            }
          }}
          calendarType={effectiveCalendarType !== 'none' ? effectiveCalendarType : (column.calendarType || 'none')}
          subsectionId={subKey}
          batch={effectiveBatch}
          startDateForOrdering={column.isEndDate ? (row[column.startDateField || 'startDate'] || row.dateRange || row.fromDate) : undefined}
          disabled={disabled || Boolean(column.name === 'toDate' && row.isTillDate)}
          placeholder={fieldPlaceholder}
          title={fieldPlaceholder}
          ariaLabel={fieldPlaceholder}
          onFocus={handleFieldFocus}
          skipValidation={skipValidation}
          errorText={skipValidation || (column.name === 'toDate' && Boolean(row.isTillDate)) ? '' : getFieldErrorText(row, column.name)}
        />
      );
    }

    if (column.type === 'select') {
      return (
        <>
          <select
            value={row[column.name] || ''}
            onFocus={handleFieldFocus}
            onChange={(event) =>
              onChange(row.id, column.name, event.target.value)
            }
            disabled={disabled}
            title={fieldPlaceholder}
            aria-label={fieldPlaceholder}
            className={`w-full rounded-md border ${
              hasRowColumnError(row, column)
                ? 'border-red-400'
                : 'border-slate-200'
            } bg-white h-[38px] sm:h-7 py-1 px-2.5 text-xs text-slate-800 outline-none transition focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 disabled:bg-slate-100 disabled:cursor-not-allowed truncate whitespace-nowrap`}
          >
            <option value="" disabled>
              {fieldPlaceholder}
            </option>
            {column.groups ? (
              column.groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.options.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </optgroup>
              ))
            ) : (
              (column.options || []).map((option) => {
                const optValue = typeof option === 'object' && option !== null ? option.value : option;
                const rawLabel = typeof option === 'object' && option !== null ? option.label : option;
                const optLabel = hideMarkingScheme
                  ? String(rawLabel).replace(/\s*\(\d+\s*marks?\)/gi, '').trim()
                  : rawLabel;
                return (
                  <option key={optValue} value={optValue}>
                    {optLabel}
                  </option>
                );
              })
            )}
          </select>
          {getFieldErrorText(row, column.name) ? (
            <span className="mt-1 block text-[11px] sm:text-[10px] text-rose-600 font-medium break-words leading-tight">
              {getFieldErrorText(row, column.name)}
            </span>
          ) : null}
        </>
      );
    }

    if (isLinkCol) {
      return (
        <AppLinkInput
          value={row[column.name] ?? ''}
          onChange={(val) => onChange(row.id, column.name, val)}
          onFocus={handleFieldFocus}
          disabled={disabled}
          placeholder={fieldPlaceholder}
          title={fieldPlaceholder}
          ariaLabel={fieldPlaceholder}
          skipValidation={skipValidation}
          hasError={!skipValidation && hasRowColumnError(row, column)}
          errorText={skipValidation ? '' : getFieldErrorText(row, column.name)}
        />
      );
    }

    if (column.isCalculatedDays || column.isReadOnly) {
      let displayVal = row[column.name] ?? '';
      if (column.name === 'duration' && (row.fromDate || row.toDate)) {
        displayVal = (row.fromDate && row.toDate) ? calculateInclusiveDays(row.fromDate, row.toDate) : '';
      } else if (column.name === 'totalStudents') {
        const intFilled = row.internalStudents !== '' && row.internalStudents !== undefined;
        const extFilled = row.externalStudents !== '' && row.externalStudents !== undefined;
        displayVal = (intFilled || extFilled)
          ? String((Number(row.internalStudents) || 0) + (Number(row.externalStudents) || 0))
          : (row.totalStudents ?? '');
      }
      return (
        <div onFocus={handleFieldFocus} className="w-full">
          <input
            type="text"
            readOnly
            disabled
            tabIndex={-1}
            value={displayVal}
            title={column.name === 'totalStudents' ? 'Calculated automatically from Internal + External Students' : 'Calculated automatically'}
            aria-label={fieldPlaceholder}
            placeholder={fieldPlaceholder}
            className="w-full rounded-md border border-slate-200 bg-slate-100 disabled:bg-slate-100 disabled:cursor-not-allowed h-[38px] sm:h-7 py-1 px-2.5 text-xs text-slate-800 outline-none select-none placeholder:text-[11px] placeholder:text-gray-400 truncate whitespace-nowrap [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
        </div>
      );
    }

    if (column.name === 'doi') {
      return (
        <>
          <input
            type="text"
            value={row[column.name] ?? ''}
            onFocus={handleFieldFocus}
            title={fieldPlaceholder}
            aria-label={fieldPlaceholder}
            onChange={(e) => onChange(row.id, column.name, e.target.value)}
            disabled={disabled}
            placeholder={fieldPlaceholder}
            className={`w-full rounded-md border ${
              hasRowColumnError(row, column)
                ? 'border-red-400'
                : 'border-slate-200'
            } bg-white h-[38px] sm:h-7 py-1 px-2.5 text-xs text-slate-800 outline-none transition focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 placeholder:text-[11px] placeholder:text-gray-400 disabled:bg-slate-100 disabled:cursor-not-allowed truncate whitespace-nowrap`}
          />
          {getFieldErrorText(row, column.name) ? (
            <span className="mt-1 block text-[11px] sm:text-[10px] text-rose-600 font-medium break-words leading-tight">
              {getFieldErrorText(row, column.name)}
            </span>
          ) : null}
        </>
      );
    }

    if (column.type === 'number') {
      const isWhole = column.isWholeNumber || column.name === 'participants';
      return (
        <>
          <input
            type="number"
            min={column.min ?? 0}
            {...(skipValidation || column.isLakhs ? {} : (getNumericFieldMax(column) !== undefined ? { max: getNumericFieldMax(column) } : {}))}
            {...(column.isLakhs ? { step: 'any' } : isWhole ? { step: '1' } : (getNumericFieldMax(column) === 100 ? { step: 'any' } : { step: '1' }))}
            value={row[column.name] ?? ''}
            onFocus={handleFieldFocus}
            title={fieldPlaceholder}
            aria-label={fieldPlaceholder}
            onKeyDown={isWhole ? handleWholeNumberKeyDown : handleCountKeyDown}
            onPaste={(e) => {
              e.preventDefault();
              const pasted = e.clipboardData.getData('text');
              const fieldMaxLimit = skipValidation ? undefined : getNumericFieldMax(column);
              if (column.isLakhs) {
                onChange(row.id, column.name, pasted.trim());
              } else if (isWhole) {
                const sanitized = sanitizeWholeNumberInput(pasted, fieldMaxLimit);
                onChange(row.id, column.name, sanitized);
              } else {
                const sanitized = sanitizeCountInput(pasted, fieldMaxLimit);
                onChange(row.id, column.name, sanitized);
              }
            }}
            onChange={(e) => {
              const fieldMaxLimit = skipValidation ? undefined : getNumericFieldMax(column);
              if (column.isLakhs) {
                onChange(row.id, column.name, e.target.value);
              } else if (isWhole) {
                const sanitized = sanitizeWholeNumberInput(e.target.value, fieldMaxLimit);
                onChange(row.id, column.name, sanitized);
              } else {
                onChange(row.id, column.name, sanitizeCountInput(e.target.value, fieldMaxLimit));
              }
            }}
            onBlur={(event) => {
              if (column.isLakhs) {
                const converted = convertToLakhs(event.target.value);
                if (converted !== event.target.value) {
                  onChange(row.id, column.name, converted);
                }
              }
            }}
            disabled={disabled}
            placeholder={fieldPlaceholder}
            className={`w-full rounded-md border ${
              hasRowColumnError(row, column)
                ? 'border-red-400'
                : 'border-slate-200'
            } bg-white h-[38px] sm:h-7 py-1 px-2.5 text-xs text-slate-800 outline-none transition focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 placeholder:text-[11px] placeholder:text-gray-400 disabled:bg-slate-100 disabled:cursor-not-allowed truncate whitespace-nowrap`}
          />
          {getFieldErrorText(row, column.name) ? (
            <span className="mt-1 block text-[11px] sm:text-[10px] text-rose-600 font-medium break-words leading-tight">
              {getFieldErrorText(row, column.name)}
            </span>
          ) : null}
        </>
      );
    }

    return (
      <>
        <AutoGrowingTextarea
          value={column.name === 'toDate' && Boolean(row.isTillDate) ? '' : (row[column.name] ?? '')}
          onChange={(event) => onChange(row.id, column.name, event.target.value)}
          onFocus={handleFieldFocus}
          title={fieldPlaceholder}
          ariaLabel={fieldPlaceholder}
          disabled={disabled || (column.name === 'toDate' && Boolean(row.isTillDate))}
          placeholder={fieldPlaceholder}
          hasError={hasRowColumnError(row, column)}
          maxHeight={120}
        />
        {getFieldErrorText(row, column.name) ? (
          <span className="mt-1 block text-[11px] sm:text-[10px] text-rose-600 font-medium break-words leading-tight">
            {getFieldErrorText(row, column.name)}
          </span>
        ) : null}
      </>
    );
  };

  const addDisabled = Boolean(disabled);

  return (
    <section onClick={handleFieldFocus} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-black/5">
      <div className="mb-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4">
        <div className="flex-1 min-w-0 pr-1 sm:pr-2">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <p className="text-sm font-bold uppercase tracking-wide text-gray-700">
              {title}
            </p>
            {!hideMarkingScheme && maxScore !== undefined && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-extrabold bg-[#4A1519]/10 text-[#4A1519] border border-[#4A1519]/20 shadow-xs whitespace-nowrap">
                Subtotal: {subScore ?? 0} / {maxScore}
              </span>
            )}
            {headingNote && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 shadow-xs whitespace-nowrap select-none">
                {headingNote}
              </span>
            )}
            {calendarLabel && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200 shadow-xs whitespace-nowrap select-none">
                {calendarLabel}
              </span>
            )}
          </div>
          <span className="text-[11px] text-gray-500 font-medium mt-0.5 block tracking-wide italic normal-case break-words">
            {hideMarkingScheme ? (getAidedSubsectionDescription(subKey, formIsArch) || subtitle) : subtitle}
          </span>
        </div>

        {showAdd !== false && onAdd ? (
          <button
            type="button"
            onClick={addDisabled ? undefined : onAdd}
            disabled={addDisabled}
            title={addDisabled ? 'Form is locked' : 'Add a new entry'}
            className={`self-start sm:self-auto shrink-0 whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3 py-1.5 h-8 text-xs font-semibold rounded-lg transition-all select-none ${
              addDisabled
                ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                : 'bg-[#4A1519] hover:bg-[#3B1013] text-white cursor-pointer shadow-sm hover:shadow active:scale-[0.98]'
            }`}
          >
            <span className="text-sm leading-none font-bold">+</span>
            <span>Add</span>
          </button>
        ) : null}
      </div>

      {hodRemark ? (
        <div className="mb-3 bg-amber-50/90 border border-amber-200 rounded-lg p-2.5 text-xs text-amber-900 font-medium flex items-center gap-2">
          <span className="text-sm">💬</span>
          <div>
            <span className="font-bold text-[#4A1519]">{title ? `${title}:` : 'HoD Remarks:'}</span> "{hodRemark}"
          </div>
        </div>
      ) : null}

      {safeRows.length === 0 ? (
        <div className="mt-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2 py-3 text-center text-xs text-slate-500">
          No entries yet.
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {safeRows.map((row, index) => (
            <div
              key={row.id || index}
              className="rounded-lg border border-slate-200 bg-slate-50 p-2 sm:p-2.5"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 truncate">
                  Entry {index + 1}
                  {row.tier ? (hideMarkingScheme ? ` • ${row.tier}` : ` • ${row.tier} (${row.tier === 'Q1' ? '6 marks' : row.tier === 'Q2' ? '4 marks' : '2 marks'})`) : ''}
                  {row.type && ['Book (Author)', 'Chapter', 'Editor'].includes(row.type) ? (hideMarkingScheme ? ` • ${row.type}` : ` • ${row.type} (${row.type === 'Book (Author)' ? '5 marks' : '2 marks'})`) : ''}
                  {!hideMarkingScheme && title && title.includes('2.5') && isNonEmpty(row.paperTitle) ? ' • 1 mark' : ''}
                  {!hideMarkingScheme && title && title.includes('2.7') && isNonEmpty(row.scholarName) ? ' • 1 mark' : ''}
                  {!hideMarkingScheme && title && title.includes('2.8') && isNonEmpty(row.scholarName) ? ' • 3 marks' : ''}
                </span>
                {showRemove !== false && onRemove ? (
                  <button
                    type="button"
                    onClick={() => onRemove(row.id)}
                    disabled={disabled || canRemove === false}
                    className="text-[11px] text-red-500 font-medium hover:text-red-700 transition disabled:opacity-50 disabled:cursor-not-allowed shrink-0 whitespace-nowrap"
                  >
                    Remove
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fit,minmax(215px,1fr))] gap-2.5 sm:gap-3 w-full items-start">
                {safeColumns.map((column) => {
                  if (column.condition && !column.condition(row)) {
                    return null;
                  }
                  return (
                    <div key={column.name} className="w-full min-w-0 flex flex-col">
                      {renderColumnField(column, row)}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {!skipValidation && sectionError ? (
        <div className="mt-2.5 rounded-lg border border-red-200 bg-red-50/70 p-2 text-xs font-semibold text-rose-700">
          ⚠️ {sectionError}
        </div>
      ) : null}
    </section>
  );
}

const LandingPage = React.memo(function LandingPage({
  googleClientId,
  onLogin,
  sessionTimedOut = false,
  onClearSessionTimedOut = null,
  sessionTerminatedNotice = false,
  onClearSessionTerminatedNotice = null,
  domainBlockedNotice = false,
  onClearDomainBlockedNotice = null
}) {
  const [errorMessage, setErrorMessage] = useState('');
  const [isRegModalOpen, setIsRegModalOpen] = useState(false);
  const [sessionConflictData, setSessionConflictData] = useState(null);
  const [pendingCredential, setPendingCredential] = useState(null);
  const [isTerminatingOther, setIsTerminatingOther] = useState(false);
  const [pageOrigin, setPageOrigin] = useState('');

  useEffect(() => {
    setPageOrigin(window.location.origin);
  }, []);

  const resolvedClientId = useMemo(
    () =>
      googleClientId ||
      (typeof window !== 'undefined' ? window.__GOOGLE_CLIENT_ID__ || '' : ''),
    [googleClientId]
  );

  const handleGoogleSuccess = React.useCallback(
    async (credentialResponse, forceTerminateOther = false) => {
      setErrorMessage('');
      setSessionConflictData(null);

      const credentialToken = credentialResponse?.credential || pendingCredential;
      if (!credentialToken) {
        setErrorMessage('Google sign-in did not return a valid credential token.');
        return;
      }

      try {
        if (forceTerminateOther) {
          setIsTerminatingOther(true);
        }
        const authResponse = await axios.post(
          `${API_BASE_URL}/auth/google`,
          { credential: credentialToken, forceTerminateOther },
          { withCredentials: true }
        );
        const backendUser = authResponse.data?.user;
        const backendToken = authResponse.data?.token;
        const userEmail = (backendUser?.email || '').toLowerCase();
        const assignedRole = backendUser?.role || getRoleFromEmail(userEmail);

        if (!userEmail || !backendToken) {
          setErrorMessage('Authentication succeeded but no active session token was issued.');
          return;
        }

        setPendingCredential(null);
        setSessionConflictData(null);

        onLogin({
          id: backendUser?.id || '',
          name: backendUser?.name || 'Staff User',
          email: userEmail,
          personalEmail: backendUser?.personalEmail || userEmail,
          hodEmail: backendUser?.hodEmail || '',
          alternateEmails: backendUser?.alternateEmails || [userEmail],
          picture: backendUser?.picture || '',
          role: assignedRole,
          department: backendUser?.department || inferDepartmentFromEmail(userEmail) || 'CSE',
          departmentName: backendUser?.departmentName || '',
          designation: backendUser?.designation || 'Faculty',
          token: backendToken,
        });
      } catch (error) {
        if (axios.isAxiosError(error)) {
          if (error.response?.status === 409 && error.response?.data?.sessionConflict) {
            setPendingCredential(credentialToken);
            setSessionConflictData(error.response.data);
            return;
          }
          if (!error.response) {
            setErrorMessage(
              `Cannot reach the API at ${API_BASE_URL}/auth/google. Open this stack on its own host port, not through another app on this server.`
            );
            return;
          }
          const apiMessage = error.response.data?.detail || error.response.data?.message;
          setErrorMessage(
            apiMessage
              ? apiMessage
              : `Google authentication failed (${error.response.status}) at ${API_BASE_URL}/auth/google.`
          );
          return;
        }

        setErrorMessage(error instanceof Error ? error.message : 'Google sign-in failed.');
      } finally {
        setIsTerminatingOther(false);
      }
    },
    [pendingCredential, onLogin]
  );

  const handleGoogleError = React.useCallback(() => {
    setErrorMessage('Google sign-in was cancelled or could not be completed.');
  }, []);

  return (
    <div className="flex min-h-screen w-full flex-col md:flex-row overflow-x-hidden">
      <section className="flex basis-full bg-gradient-to-br from-[#4A1519] via-[#3B1013] to-[#2A0B0E] px-4 sm:px-6 py-6 sm:py-10 text-white md:basis-3/5 md:px-12 md:py-16 lg:px-16 justify-between flex-col">
        <div className="flex w-full flex-col justify-between h-full space-y-6 md:space-y-0">
          {/* Institutional Banner Header */}
          <div className="flex items-center justify-start border-b border-white/10 pb-4 sm:pb-6">
            <div className="inline-flex items-center justify-center rounded-2xl border border-white/30 bg-white px-4 sm:px-8 py-2 sm:py-2.5 shadow-2xl shadow-black/30">
              <img
                src={tceLogo12}
                alt="Thiagarajar College of Engineering Logo"
                className="h-12 sm:h-20 md:h-28 w-auto max-w-full object-contain"
              />
            </div>
          </div>

          {/* Main Hero Title */}
          <div className="my-auto py-4 sm:py-8 md:py-16">
            <div className="max-w-2xl">
              <h2 className="max-w-xl text-2xl sm:text-4xl md:text-5xl lg:text-6xl font-extrabold leading-tight text-white tracking-tight">
                Annual Faculty Academic Report (AFAR- 2025-26)
              </h2>
            </div>
          </div>

          {/* Institutional Footer */}
          <div className="border-t border-white/10 pt-3 sm:pt-4 text-[11px] sm:text-xs text-white/50 font-medium tracking-wide">
            © Thiagarajar College of Engineering • Autonomous Institution Affiliated to Anna University
          </div>
        </div>
      </section>

      <section className="flex basis-full items-center justify-center bg-gradient-to-br from-[#F5F5F5] via-slate-100 to-[#EAE6E5] px-4 sm:px-6 py-8 sm:py-10 md:basis-2/5 md:px-8 lg:px-10">
        <div className="w-full max-w-md rounded-2xl bg-white/90 backdrop-blur-md p-5 sm:p-8 md:p-10 shadow-2xl shadow-black/10 border border-white/80 hover:bg-white/95 hover:shadow-3xl transition-all duration-300">
          <div className="inline-flex rounded-full bg-[#4A1519]/10 px-3.5 py-1 text-xs font-bold uppercase tracking-[0.25em] text-[#4A1519] border border-[#4A1519]/15">
            Faculty Sign In
          </div>
          <h3 className="mt-4 sm:mt-5 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            Welcome back
          </h3>
          <p className="mt-2 sm:mt-3 text-xs sm:text-sm leading-6 text-slate-600 font-medium">
            Authenticate with your official Google account to access your Annual Faculty Report workspace.
          </p>

          {/* Session Inactivity Timeout Alert */}
          {sessionTimedOut && (
            <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 sm:p-3.5 text-xs text-amber-900 shadow-sm flex items-start gap-2.5 animate-in fade-in duration-200">
              <span className="text-base shrink-0">⏳</span>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-amber-950">Session Timed Out (15 min inactivity)</p>
                  {onClearSessionTimedOut && (
                    <button 
                      type="button" 
                      onClick={onClearSessionTimedOut}
                      className="text-amber-700 hover:text-amber-950 text-xs font-bold ml-2 cursor-pointer"
                      title="Dismiss notice"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <p className="mt-1 text-amber-800 leading-relaxed text-[11px]">
                  You were automatically signed out after 15 minutes of inactivity for institutional security. Your in-progress report draft was safely auto-saved.
                </p>
              </div>
            </div>
          )}

          {domainBlockedNotice && (
            <div className="mt-4 rounded-xl border border-rose-300 bg-rose-50 p-3 sm:p-3.5 text-xs text-rose-950 shadow-sm flex items-start gap-2.5 animate-in fade-in duration-200">
              <span className="text-base shrink-0">⛔</span>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-rose-950">Signed out: personal Gmail is not allowed</p>
                  {onClearDomainBlockedNotice && (
                    <button
                      type="button"
                      onClick={onClearDomainBlockedNotice}
                      className="text-rose-700 hover:text-rose-950 text-xs font-bold ml-2 cursor-pointer"
                      title="Dismiss notice"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <p className="mt-1 text-rose-800 leading-relaxed text-[11px]">
                  Personal @gmail.com accounts are not authorized to access the TCE Annual Faculty Report Portal. Please sign in with your official institutional email (@tce.edu).
                </p>
              </div>
            </div>
          )}

          {/* Concurrent Device Session Terminated Alert */}
          {sessionTerminatedNotice && (
            <div className="mt-4 rounded-xl border border-rose-300 bg-rose-50 p-3 sm:p-3.5 text-xs text-rose-950 shadow-sm flex items-start gap-2.5 animate-in fade-in duration-200">
              <span className="text-base shrink-0">🔒</span>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-rose-950">Account Active on Another Device</p>
                  {onClearSessionTerminatedNotice && (
                    <button 
                      type="button" 
                      onClick={onClearSessionTerminatedNotice}
                      className="text-rose-700 hover:text-rose-950 text-xs font-bold ml-2 cursor-pointer"
                      title="Dismiss notice"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <p className="mt-1 text-rose-800 leading-relaxed text-[11px]">
                  You were signed out because your account was opened on another device or browser window. Institutional governance strictly permits one active login session at a time.
                </p>
              </div>
            </div>
          )}

          {/* Live Session Conflict Warning with Override Button */}
          {sessionConflictData && (
            <div className="mt-4 rounded-xl border-2 border-[#4A1519]/30 bg-amber-50 p-4 text-xs text-amber-950 shadow-md animate-in fade-in duration-200 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <span className="text-xl shrink-0">🚫</span>
                <div className="flex-1">
                  <p className="font-black text-sm text-[#4A1519]">Live Session Active Elsewhere</p>
                  <p className="mt-1 text-amber-900 leading-relaxed text-[11.5px]">
                    {sessionConflictData.message || 'You currently have an active session live on another device. Only 1 active window is allowed.'}
                  </p>
                </div>
              </div>

              <div className="pt-2 border-t border-amber-200/80 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={isTerminatingOther}
                  onClick={() => handleGoogleSuccess(null, true)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 bg-[#4A1519] hover:bg-[#3B1013] text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-98 cursor-pointer disabled:opacity-60"
                >
                  <span>{isTerminatingOther ? '⏳' : '🔄'}</span>
                  <span>{isTerminatingOther ? 'Terminating & Signing In...' : 'Terminate Other Device & Sign In Here'}</span>
                </button>
                <button
                  type="button"
                  disabled={isTerminatingOther}
                  onClick={() => {
                    setSessionConflictData(null);
                    setPendingCredential(null);
                  }}
                  className="w-full py-1.5 px-3 bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 text-[11px] font-semibold rounded-lg transition cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="mt-6 sm:mt-8 rounded-2xl border border-slate-200/90 bg-slate-50/70 backdrop-blur-sm px-3 sm:px-4 py-5 sm:py-6 shadow-sm hover:bg-white transition-all duration-200">
            <div className="flex justify-center max-w-full overflow-hidden">
              {resolvedClientId ? (
                <GoogleLogin
                  onSuccess={handleGoogleSuccess}
                  onError={handleGoogleError}
                  useOneTap={false}
                  shape="pill"
                  size="large"
                  text="signin_with"
                  theme="outline"
                  width="280"
                />
              ) : (
                <p className="text-center text-sm text-amber-700">
                  Add a valid Google client ID to enable sign-in.
                </p>
              )}
            </div>
            {pageOrigin && (
              <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-500">
                Google <span className="font-semibold">origin_mismatch</span> means this exact origin is missing
                from Authorized JavaScript origins:
                <br />
                <code className="mt-1 inline-block font-mono text-slate-800">{pageOrigin}</code>
              </p>
            )}

            {errorMessage && (
              <p className="mt-4 text-center text-sm font-medium text-rose-600">
                {errorMessage}
              </p>
            )}

          </div>
        </div>
      </section>
    </div>
  );
});

// Read-only drill-down view of a submitted appraisal record.
// When hodControls is provided, a feedback textarea and action buttons render at the bottom.
function DetailedReviewView({ appraisal, onClose, hodControls, principalControls, iqacControls, onExportPDF, isHodView, isIqacView, canViewAidedMarks = false }) {
  if (!appraisal) return null;
  const facultyName = appraisal.facultyName || appraisal.name || "Faculty Member";
  const facultyEmail = appraisal.facultyEmail || appraisal.email || "";
  const isAidedRecord = isNonMarkableAppraisal(appraisal);
  const isHodDraftViewOnly = Boolean(
    isHodView && String(appraisal?.appraisalStatus || '').toUpperCase().trim() === 'DRAFT'
  );
  const getFirstPopulatedArray = (arrayKey, ...sources) => {
    for (const s of sources) {
      if (Array.isArray(s?.[arrayKey]) && s[arrayKey].length > 0) {
        return s[arrayKey];
      }
    }
    return [];
  };

  const fullData = useMemo(() => {
    const flat = flattenAppraisalRecord(appraisal);
    const rawSec = appraisal.sectionData || {};
    return {
      ...createEmptySectionState(),
      ...flat,
      ...rawSec,
      ...(appraisal.section1Data || {}),
      ...(appraisal.section2Data || {}),
      ...(appraisal.section3Data || {}),
      ...(appraisal.section4Data || {}),
      ...(appraisal.section5Data || {}),
      ...(normalizeSection6Data(appraisal.section6Data || rawSec.section6Data || {})),
      ...(appraisal.section7Data || {}),
      ...(appraisal.section8Data || {}),
      ...(appraisal.section9Data || {}),
    };
  }, [appraisal]);

  const sec1 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section1Data || {}),
    coursesHandled: getFirstPopulatedArray('coursesHandled', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    courseFiles: getFirstPopulatedArray('courseFiles', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    coursesDesigned: getFirstPopulatedArray('coursesDesigned', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    valueAdded: getFirstPopulatedArray('valueAdded', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    innovativeMethods: getFirstPopulatedArray('innovativeMethods', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    academicCollaborations: getFirstPopulatedArray('academicCollaborations', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    studioPedagogy: getFirstPopulatedArray('studioPedagogy', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    educationalTours: getFirstPopulatedArray('educationalTours', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    certifications: getFirstPopulatedArray('certifications', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    studentFeedback: getFirstPopulatedArray('studentFeedback', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    resultAnalysis: getFirstPopulatedArray('resultAnalysis', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    coAttainment: getFirstPopulatedArray('coAttainment', appraisal.section1Data, appraisal.sectionData, fullData, appraisal),
    mentoring: appraisal.section1Data?.mentoring ?? appraisal.sectionData?.mentoring ?? fullData.mentoring ?? [],
  }), [appraisal, fullData]);

  const sec2 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section2Data || {}),
    journalPapers: getFirstPopulatedArray('journalPapers', appraisal.section2Data, appraisal.sectionData, fullData, appraisal),
    bookPublications: getFirstPopulatedArray('bookPublications', appraisal.section2Data, appraisal.sectionData, fullData, appraisal),
    conferencePapers: getFirstPopulatedArray('conferencePapers', appraisal.section2Data, appraisal.sectionData, fullData, appraisal),
    researchCollaborations: getFirstPopulatedArray('researchCollaborations', appraisal.section2Data, appraisal.sectionData, fullData, appraisal),
    phdRegistered: getFirstPopulatedArray('phdRegistered', appraisal.section2Data, appraisal.sectionData, fullData, appraisal),
    phdAwarded: getFirstPopulatedArray('phdAwarded', appraisal.section2Data, appraisal.sectionData, fullData, appraisal),
    citationsReceived: appraisal.section2Data?.citationsReceived || appraisal.sectionData?.citationsReceived || fullData.citationsReceived || {},
    q1Citations: appraisal.section2Data?.q1Citations || appraisal.sectionData?.q1Citations || fullData.q1Citations || {},
  }), [appraisal, fullData]);
  
  const exportUserObj = {
    name: facultyName,
    email: facultyEmail,
    role: appraisal.role || 'Faculty',
    designation: appraisal.designation || (appraisal.role === 'HOD' ? 'Professor & Head (HOD)' : 'Assistant Professor')
  };

  // Active HoD Scores map (either being edited in hodControls or saved on appraisal)
  const activeHodScores = (hodControls ? hodControls.subsectionScores : appraisal.hodSubsectionScores) || {};
  const effectiveScoreObj = computeEffectiveScores(fullData, activeHodScores, appraisal.department || fullData.department);
  const activeMaxMarks = effectiveScoreObj.isArch ? SUBSECTION_MAX_MARKS_ARCH : SUBSECTION_MAX_MARKS;

  const [showAidedMarks, setShowAidedMarks] = useState(false);
  const [aidedServerScores, setAidedServerScores] = useState(null);
  const [isLoadingAidedMarks, setIsLoadingAidedMarks] = useState(false);
  const [aidedMarksError, setAidedMarksError] = useState('');

  const appraisalIdentityKey = String(appraisal?._id || appraisal?.id || `${facultyEmail}_${appraisal?.timeline || ''}`);
  useEffect(() => {
    setShowAidedMarks(false);
    setAidedServerScores(null);
    setIsLoadingAidedMarks(false);
    setAidedMarksError('');
  }, [appraisalIdentityKey]);

  const handleToggleAidedMarks = async () => {
    if (showAidedMarks) {
      setShowAidedMarks(false);
      return;
    }
    if (aidedServerScores) {
      setShowAidedMarks(true);
      return;
    }
    const activeToken = getAuthToken();
    const targetId = appraisal?._id || appraisal?.id || `${facultyEmail}-${appraisal?.timeline || ''}`;
    if (!activeToken || !targetId || isLoadingAidedMarks) return;
    setIsLoadingAidedMarks(true);
    setAidedMarksError('');
    try {
      const resp = await axios.get(
        `${API_BASE_URL}/appraisals/${encodeURIComponent(targetId)}/aided-marks?email=${encodeURIComponent(facultyEmail)}&timeline=${encodeURIComponent(appraisal?.timeline || '')}&_ts=${Date.now()}`,
        {
          withCredentials: true,
          headers: { Authorization: `Bearer ${activeToken}`, 'Cache-Control': 'no-cache' },
        }
      );
      if (resp?.data?.scores) {
        setAidedServerScores(resp.data.scores);
        setShowAidedMarks(true);
      } else {
        setAidedMarksError('Unable to load marks.');
      }
    } catch (err) {
      setAidedMarksError(err?.response?.data?.message || 'Unable to load marks.');
    } finally {
      setIsLoadingAidedMarks(false);
    }
  };

  const canRevealAidedMarks = Boolean(isAidedRecord && canViewAidedMarks);
  const showMarksInView = !isAidedRecord || Boolean(canRevealAidedMarks && showAidedMarks && aidedServerScores);
  const displayScoreObj = isAidedRecord ? (aidedServerScores || { autoMap: {}, effectiveMap: {} }) : effectiveScoreObj;
  const scoreObj = displayScoreObj;

  const [expandedSections, setExpandedSections] = useState({});
  const toggleSection = (secKey) => {
    setExpandedSections((prev) => ({ ...prev, [secKey]: !prev[secKey] }));
  };

  const [loadingAiKey, setLoadingAiKey] = useState(null);
  const [principalRemarksInput, setPrincipalRemarksInput] = useState(principalControls?.remarks || appraisal.principalRemarks || '');
  const [isEndorsing, setIsEndorsing] = useState(false);
  const [confirmApproveModal, setConfirmApproveModal] = useState(false);
  const [isApproveSubmitting, setIsApproveSubmitting] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (confirmApproveModal) {
          if (!isApproveSubmitting) setConfirmApproveModal(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, confirmApproveModal, isApproveSubmitting]);

  const fetchAISuggestion = async (payload) => {
    try {
      const token = getAuthToken();
      const res = await axios.post(`${API_BASE_URL}/ai/suggest-feedback`, payload, {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      return res.data?.suggestion || '';
    } catch (err) {
      console.warn('AI suggestion fetch error:', err.message);
      return '';
    }
  };

  const handleAiSuggestSubsection = async (subKey, label, currentScore, maxMark) => {
    setLoadingAiKey(subKey);
    try {
      const suggestion = await fetchAISuggestion({
        mode: 'subsection',
        subKey,
        subLabel: label,
        score: currentScore,
        maxMarks: maxMark,
        facultyName,
        sectionScores: effectiveScoreObj,
      });
      if (suggestion && hodControls) {
        const existing = hodControls.subsectionRemarks?.[subKey] || '';
        const finalVal = existing ? `${existing} | ${suggestion}` : suggestion;
        hodControls.onSubsectionRemarkChange(subKey, finalVal);
      }
    } finally {
      setLoadingAiKey(null);
    }
  };

  const handleAiSuggestOverall = async () => {
    setLoadingAiKey('overall');
    try {
      const suggestion = await fetchAISuggestion({
        mode: 'overall',
        facultyName,
        sectionScores: effectiveScoreObj,
      });
      if (suggestion && hodControls) {
        const existing = hodControls.remarksValue || '';
        const finalVal = existing ? `${existing}\n\n${suggestion}` : suggestion;
        hodControls.onRemarksChange(finalVal);
      }
    } finally {
      setLoadingAiKey(null);
    }
  };

  const isRowBlank = (row) => (isAidedRecord ? !isAidedFilledRow(row) : !isMeaningfullyFilledRow(row));

  const isRowIncomplete = (row, fields) => {
    if (isRowBlank(row)) return false;
    return fields.some((f) => !row[f] || String(row[f]).trim() === '');
  };

  const renderHoDSubsectionScoringAndFeedback = (subKey, label) => {
    const maxMark = activeMaxMarks[subKey] || 10;
    const autoScore = effectiveScoreObj.autoMap[subKey] ?? 0;
    const effScore = effectiveScoreObj.effectiveMap[subKey] ?? autoScore;
    const isOverridden = effScore !== autoScore;

    if (isAidedRecord) {
      if (isIqacView || !hodControls || isHodDraftViewOnly) {
        if (appraisal.subsectionRemarks?.[subKey]) {
          return (
            <div className="mt-2 bg-white/90 border border-amber-200/80 rounded-md px-2.5 py-1.5 text-xs text-amber-900 font-medium flex items-center gap-1.5">
              <span className="font-bold text-[#4A1519] shrink-0 whitespace-nowrap">
                HOD Remark:
              </span>
              <span>"{appraisal.subsectionRemarks[subKey]}"</span>
            </div>
          );
        }
        return null;
      }
      return (
        <div className="mt-2.5 bg-gradient-to-r from-amber-50/90 to-orange-50/60 border border-amber-200 rounded-lg p-2.5 sm:p-3">
          <div className="flex-1 min-w-0 flex items-center gap-2">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#4A1519] shrink-0 whitespace-nowrap">
              Remarks:
            </label>
            <input
              type="text"
              value={hodControls.subsectionRemarks?.[subKey] || ''}
              onChange={(e) => hodControls.onSubsectionRemarkChange(subKey, e.target.value)}
              placeholder="Remarks"
              className="w-full text-xs px-2.5 py-1.5 bg-white border border-amber-200 rounded-md outline-none focus:border-[#4A1519] focus:ring-1 focus:ring-[#4A1519]/20 text-slate-800"
            />
          </div>
        </div>
      );
    }

    if (isIqacView) {
      if (appraisal.subsectionRemarks?.[subKey]) {
        return (
          <div className="mt-2 bg-white/90 border border-amber-200/80 rounded-md px-2.5 py-1.5 text-xs text-amber-900 font-medium flex items-center gap-1.5">
            <span className="font-bold text-[#4A1519] shrink-0 whitespace-nowrap">
              HOD Remark:
            </span>
            <span>"{appraisal.subsectionRemarks[subKey]}"</span>
          </div>
        );
      }
      return null;
    }

    if (isHodDraftViewOnly) {
      return (
        <div className="mt-2.5 bg-gradient-to-r from-amber-50/90 to-orange-50/60 border border-amber-200 rounded-lg p-2.5 sm:p-3">
          <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
            <div className="bg-white/90 border border-slate-200 rounded-md px-3 py-1.5 flex items-center justify-between lg:justify-start gap-2 shadow-xs whitespace-nowrap shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                🤖 Automated Score:
              </span>
              <span className="text-xs font-black text-slate-800 whitespace-nowrap">
                {autoScore} <span className="text-[11px] text-slate-400 font-semibold">/ {maxMark}</span>
              </span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="mt-2.5 bg-gradient-to-r from-amber-50/90 to-orange-50/60 border border-amber-200 rounded-lg p-2.5 sm:p-3">
        {/* Evaluation Row: Automated Score | Your Score | Remarks in ONE row on desktop */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          {/* 1. Automated Score: single line */}
          <div className="bg-white/90 border border-slate-200 rounded-md px-3 py-1.5 flex items-center justify-between lg:justify-start gap-2 shadow-xs whitespace-nowrap shrink-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
              🤖 Automated Score:
            </span>
            <span className="text-xs font-black text-slate-800 whitespace-nowrap">
              {autoScore} <span className="text-[11px] text-slate-400 font-semibold">/ {maxMark}</span>
            </span>
          </div>

          {/* 2. Your Score: single line */}
          {hodControls ? (
            <div className={`bg-white rounded-md px-3 py-1 border ${isOverridden ? 'border-amber-400 ring-2 ring-amber-400/20' : 'border-amber-200'} shadow-xs flex items-center justify-between lg:justify-start gap-2 whitespace-nowrap shrink-0`}>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#4A1519] flex items-center gap-1 whitespace-nowrap">
                <span>👨‍🏫</span> Your Score:
              </span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min="0"
                  max={maxMark}
                  step="0.5"
                  value={hodControls.subsectionScores?.[subKey] ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '') {
                      hodControls.onSubsectionScoreChange(subKey, '');
                    } else {
                      const num = Math.max(0, Math.min(Number(raw), maxMark));
                      hodControls.onSubsectionScoreChange(subKey, num);
                    }
                  }}
                  placeholder={String(autoScore)}
                  className="w-14 h-7 text-center text-xs font-black text-[#4A1519] bg-amber-50/60 border border-amber-300 rounded outline-none focus:bg-white focus:border-[#4A1519] focus:ring-1 focus:ring-[#4A1519]"
                />
                <span className="text-xs font-bold text-slate-500">/ {maxMark}</span>
              </div>
            </div>
          ) : (
            <div className="bg-white/90 border border-amber-200 rounded-md px-3 py-1.5 flex items-center justify-between lg:justify-start gap-2 shadow-xs whitespace-nowrap shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#4A1519] flex items-center gap-1 whitespace-nowrap">
                <span>👨‍🏫</span> Your Score:
              </span>
              <span className="text-xs font-black text-[#4A1519] whitespace-nowrap">
                {effScore} <span className="text-[11px] text-slate-400 font-semibold">/ {maxMark}</span>
              </span>
            </div>
          )}

          {/* 3. Remarks box: single line on desktop */}
          {hodControls ? (
            <div className="flex-1 min-w-0 flex items-center gap-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#4A1519] shrink-0 whitespace-nowrap">
                Remarks:
              </label>
              <input
                type="text"
                value={hodControls.subsectionRemarks?.[subKey] || ''}
                onChange={(e) => hodControls.onSubsectionRemarkChange(subKey, e.target.value)}
                placeholder="Remarks"
                className="w-full text-xs px-2.5 py-1.5 bg-white border border-amber-200 rounded-md outline-none focus:border-[#4A1519] focus:ring-1 focus:ring-[#4A1519]/20 text-slate-800"
              />
            </div>
          ) : appraisal.subsectionRemarks?.[subKey] ? (
            <div className="flex-1 min-w-0 bg-white/90 border border-amber-200/80 rounded-md px-2.5 py-1.5 text-xs text-amber-900 font-medium flex items-center gap-1.5">
              <span className="font-bold text-[#4A1519] shrink-0 whitespace-nowrap">
                {getSectionAndSubsectionLabel(subKey)}:
              </span>
              <span className="truncate">"{appraisal.subsectionRemarks[subKey]}"</span>
            </div>
          ) : null}
        </div>
      </div>
    );
  };

  const section1Arrays = [
    { label: '1.1 Courses Handled', rows: (sec1.coursesHandled || []).filter(r => !isRowBlank(r)), fields: ['courseCode', 'courseName', 'type', 'semester', 'evidenceLink'] },
    { label: '1.2 Course File', rows: (sec1.courseFiles || []).filter(r => !isRowBlank(r)), fields: ['courseCode', 'courseName', 'compliance', 'evidenceLink'] },
    { label: '1.3 Course Design', rows: (sec1.coursesDesigned || []).filter(r => !isRowBlank(r)), fields: ['courseCode', 'courseName', 'remarks', 'evidenceLink'] },
    { label: '1.4 Value-Added', rows: (sec1.valueAdded || []).filter(r => !isRowBlank(r)), fields: ['courseName', 'particulars', 'studentCount', 'evidenceLink'] },
    ...(effectiveScoreObj.isArch ? [
      { label: '1.5.1 Innovative Teaching Methods', rows: (sec1.innovativeMethods || []).filter(r => !isRowBlank(r)), fields: ['courseCode', 'method', 'evidenceLink'] },
      { label: '1.5.2 Studio Based Teaching', rows: (sec1.studioPedagogy || []).filter(r => !isRowBlank(r)), fields: ['activityName', 'batchOrSem', 'outcomes', 'evidenceLink'] },
      (sec1.educationalTours || []).filter(r => !isRowBlank(r)).length > 0
        ? { label: '1.6 Educational Tours & Case Studies', rows: (sec1.educationalTours || []).filter(r => !isRowBlank(r)), fields: ['tourType', 'place', 'batch', 'evidenceLink'] }
        : { label: '1.6 Educational Tours & Case Studies', rows: (sec1.academicCollaborations || []).filter(r => !isRowBlank(r)), fields: ['organization', 'collaborationType', 'evidenceLink'] },
    ] : [
      { label: '1.5 Innovative Methods', rows: (sec1.innovativeMethods || []).filter(r => !isRowBlank(r)), fields: ['courseCode', 'method', 'evidenceLink'] },
      { label: '1.6 Academic Collaborations', rows: (sec1.academicCollaborations || []).filter(r => !isRowBlank(r)), fields: ['organization', 'collaborationType', 'evidenceLink'] },
    ]),
    { label: '1.8 NPTEL Certifications', rows: (sec1.certifications || []).filter(r => !isRowBlank(r)), fields: ['courseName', 'platform', 'certType', 'evidenceLink'] },
    { label: '1.9 Student Feedback', rows: (sec1.studentFeedback || []).filter(r => !isRowBlank(r)), fields: ['courseName', 'feedbackPct', 'evidenceLink'] },
    { label: '1.10 Result Analysis', rows: (sec1.resultAnalysis || []).filter(r => !isRowBlank(r)), fields: ['courseCode', 'courseName', 'passPercentage', 'evidenceLink'] },
    { label: '1.11 CO Attainment %', rows: (sec1.coAttainment || []).filter(r => !isRowBlank(r)), fields: ['courseCode', 'courseName', 'attainmentPct', 'evidenceLink'] },
  ];

  const section2Arrays = [
    { label: '2.1 Journal Publications', rows: (sec2.journalPapers || []).filter(r => !isRowBlank(r)), fields: ['paperTitle', 'journalName', 'tier', 'evidenceLink'] },
    { label: '2.4 Books / Chapters', rows: (sec2.bookPublications || []).filter(r => !isRowBlank(r)), fields: ['title', 'type', 'evidenceLink'] },
    { label: '2.5 Conference Publications', rows: (sec2.conferencePapers || []).filter(r => !isRowBlank(r)), fields: ['paperTitle', 'proceedingName', 'evidenceLink'] },
    ...(effectiveScoreObj.isArch && getFirstPopulatedArray('creativeScholarship', appraisal.section2Data, appraisal.sectionData, fullData, appraisal).filter(r => !isRowBlank(r)).length > 0
      ? [{ label: '2.6 Creative Scholarship & Writing', rows: getFirstPopulatedArray('creativeScholarship', appraisal.section2Data, appraisal.sectionData, fullData, appraisal).filter(r => !isRowBlank(r)), fields: ['title', 'publisher', 'category', 'evidenceLink'] }]
      : [{ label: '2.6 Research Collaborations', rows: (sec2.researchCollaborations || []).filter(r => !isRowBlank(r)), fields: ['title', 'partner', 'type', 'nirfRanking', 'qsRanking', 'evidenceLink'] }]),
    { label: '2.7 PhD Scholars (Registered)', rows: (sec2.phdRegistered || []).filter(r => !isRowBlank(r)), fields: ['scholarName', 'researchArea', 'evidenceLink'] },
    { label: '2.8 PhD Scholars (Awarded)', rows: (sec2.phdAwarded || []).filter(r => !isRowBlank(r)), fields: ['scholarName', 'researchArea', 'evidenceLink'] },
  ];

  const mentoringItems = Array.isArray(sec1.mentoring)
    ? sec1.mentoring.filter(m => m && (m.menteeCount || m.description || m.evidenceLink))
    : (sec1.mentoring && (sec1.mentoring.menteeCount || sec1.mentoring.description || sec1.mentoring.evidenceLink) ? [sec1.mentoring] : []);

  const isSection1Populated = section1Arrays.some(s => s.rows.length > 0) || mentoringItems.length > 0;

  const isSection2Populated = section2Arrays.some(s => s.rows.length > 0) ||
    Boolean(sec2.citationsReceived?.totalCount || sec2.q1Citations?.totalCount);

  const sec3 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section3Data || {}),
    patentsPublished: getFirstPopulatedArray('patentsPublished', appraisal.section3Data, appraisal.sectionData, fullData, appraisal),
    patentsGranted: getFirstPopulatedArray('patentsGranted', appraisal.section3Data, appraisal.sectionData, fullData, appraisal),
    transferOfTechnology: getFirstPopulatedArray('transferOfTechnology', appraisal.section3Data, appraisal.sectionData, fullData, appraisal),
    prototypesDeveloped: getFirstPopulatedArray('prototypesDeveloped', appraisal.section3Data, appraisal.sectionData, fullData, appraisal),
    hackathonPrizes: getFirstPopulatedArray('hackathonPrizes', appraisal.section3Data, appraisal.sectionData, fullData, appraisal),
    designPatents: getFirstPopulatedArray('designPatents', appraisal.section3Data, appraisal.sectionData, fullData, appraisal),
  }), [appraisal, fullData]);

  const sec4 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section4Data || {}),
    researchProjects: getFirstPopulatedArray('researchProjects', appraisal.section4Data, appraisal.sectionData, fullData, appraisal),
    consultancyProjects: getFirstPopulatedArray('consultancyProjects', appraisal.section4Data, appraisal.sectionData, fullData, appraisal),
  }), [appraisal, fullData]);

  const sec5 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section5Data || {}),
    internationalEngagement: getFirstPopulatedArray('internationalEngagement', appraisal.section5Data, appraisal.sectionData, fullData, appraisal),
    visitingPositions: getFirstPopulatedArray('visitingPositions', appraisal.section5Data, appraisal.sectionData, fullData, appraisal),
    foreignFaculty: getFirstPopulatedArray('foreignFaculty', appraisal.section5Data, appraisal.sectionData, fullData, appraisal),
    reputationSurvey: getFirstPopulatedArray('reputationSurvey', appraisal.section5Data, appraisal.sectionData, fullData, appraisal),
    nirfSurvey: getFirstPopulatedArray('nirfSurvey', appraisal.section5Data, appraisal.sectionData, fullData, appraisal),
    internationalDesignStudio: getFirstPopulatedArray('internationalDesignStudio', appraisal.section5Data, appraisal.sectionData, fullData, appraisal),
  }), [appraisal, fullData]);

  const sec6Norm = useMemo(() => normalizeSection6Data(appraisal.section6Data || appraisal.sectionData || fullData || {}), [appraisal, fullData]);
  const sec6 = useMemo(() => ({
    ...fullData,
    ...sec6Norm,
    fdpAttended: getFirstPopulatedArray('fdpAttended', sec6Norm, appraisal.section6Data, appraisal.sectionData, fullData, appraisal),
    programsOrganized: getFirstPopulatedArray('programsOrganized', sec6Norm, appraisal.section6Data, appraisal.sectionData, fullData, appraisal),
    resourcePerson: getFirstPopulatedArray('resourcePerson', sec6Norm, appraisal.section6Data, appraisal.sectionData, fullData, appraisal),
    professionalMembership: getFirstPopulatedArray('professionalMembership', sec6Norm, appraisal.section6Data, appraisal.sectionData, fullData, appraisal),
    editorialBoard: getFirstPopulatedArray('editorialBoard', sec6Norm, appraisal.section6Data, appraisal.sectionData, fullData, appraisal),
    moocDeveloped: getFirstPopulatedArray('moocDeveloped', sec6Norm, appraisal.section6Data, appraisal.sectionData, fullData, appraisal),
  }), [appraisal, fullData, sec6Norm]);

  const sec7 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section7Data || {}),
    partialDelivery: getFirstPopulatedArray('partialDelivery', appraisal.section7Data, appraisal.sectionData, fullData, appraisal),
    industrialVisits: getFirstPopulatedArray('industrialVisits', appraisal.section7Data, appraisal.sectionData, fullData, appraisal),
    facultyInternships: getFirstPopulatedArray('facultyInternships', appraisal.section7Data, appraisal.sectionData, fullData, appraisal),
    employerEngagement: getFirstPopulatedArray('employerEngagement', appraisal.section7Data, appraisal.sectionData, fullData, appraisal),
  }), [appraisal, fullData]);

  const sec8 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section8Data || {}),
    projectPublications: getFirstPopulatedArray('projectPublications', appraisal.section8Data, appraisal.sectionData, fullData, appraisal),
    hackathonMentoring: getFirstPopulatedArray('hackathonMentoring', appraisal.section8Data, appraisal.sectionData, fullData, appraisal),
    startupSupport: getFirstPopulatedArray('startupSupport', appraisal.section8Data, appraisal.sectionData, fullData, appraisal),
    studentExhibitions: getFirstPopulatedArray('studentExhibitions', appraisal.section8Data, appraisal.sectionData, fullData, appraisal),
  }), [appraisal, fullData]);

  const sec9 = useMemo(() => ({
    ...fullData,
    ...(appraisal.section9Data || {}),
    deptActivities: getFirstPopulatedArray('deptActivities', appraisal.section9Data, appraisal.sectionData, fullData, appraisal),
    collegeActivities: getFirstPopulatedArray('collegeActivities', appraisal.section9Data, appraisal.sectionData, fullData, appraisal),
    adminResponsibilities: getFirstPopulatedArray('adminResponsibilities', appraisal.section9Data, appraisal.sectionData, fullData, appraisal),
  }), [appraisal, fullData]);

  const section3Arrays = [
    { label: "3.1 Patents Published", rows: (sec3.patentsPublished || []).filter(r => !isRowBlank(r)), fields: ["refNumber", "title", "inventors", "datePublished", "evidenceLink"] },
    { label: "3.2 Patents Granted", rows: (sec3.patentsGranted || []).filter(r => !isRowBlank(r)), fields: ["refNumber", "title", "inventors", "dateGranted", "evidenceLink"] },
    { label: "3.3 Transfer of Technology", rows: (sec3.transferOfTechnology || []).filter(r => !isRowBlank(r)), fields: ["title", "industryPartner", "amount", "evidenceLink"] },
    { label: "3.4 Prototypes", rows: (sec3.prototypesDeveloped || []).filter(r => !isRowBlank(r)), fields: ["title", "studentsInvolved", "date", "evidenceLink"] },
    { label: "3.5 Hackathon Prizes", rows: (sec3.hackathonPrizes || []).filter(r => !isRowBlank(r)), fields: ["eventName", "studentsMentored", "prize", "date", "evidenceLink"] },
    ...(effectiveScoreObj.isArch ? [
      { label: "3.6 Design Patents", rows: (sec3.designPatents || []).filter(r => !isRowBlank(r)), fields: ["refNumber", "title", "dateGranted", "evidenceLink"] }
    ] : [])
  ];
  const isSection3Populated = section3Arrays.some(s => s.rows.length > 0);

  const section4Arrays = [
    { label: "4.1 Research Projects", rows: (sec4.researchProjects || []).filter(r => !isRowBlank(r)), fields: ["projectName", "fundingAgency", "period", "amount", "role", "evidenceLink"] },
    { label: "4.2 Consultancy Work", rows: (sec4.consultancyProjects || []).filter(r => !isRowBlank(r)), fields: ["title", "clientDetails", "period", "amount", "evidenceLink"] }
  ];
  const isSection4Populated = section4Arrays.some(s => s.rows.length > 0);

  const section5Arrays = [
    { label: "5.1 International Engagement", rows: (sec5.internationalEngagement || []).filter(r => !isRowBlank(r)), fields: ["institution", "country", "nature", "evidenceLink"] },
    { label: "5.2 Visiting Positions", rows: (sec5.visitingPositions || []).filter(r => !isRowBlank(r)), fields: ["institution", "country", "fromDate", "toDate", "duration", "evidenceLink"] },
    { label: "5.3 Foreign Faculty", rows: (sec5.foreignFaculty || []).filter(r => !isRowBlank(r)), fields: ["name", "institution", "period", "engagementType", "evidenceLink"] },
    { label: "5.4 Reputation Survey", rows: (sec5.reputationSurvey || []).filter(r => !isRowBlank(r)), fields: ["surveyName", "contributionDetails", "date", "evidenceLink"] },
    { label: "5.5 NIRF Survey", rows: (sec5.nirfSurvey || []).filter(r => !isRowBlank(r)), fields: ["nominationDetails", "date", "evidenceLink"] },
    ...(effectiveScoreObj.isArch ? [
      { label: "5.6 International Design Studio", rows: (sec5.internationalDesignStudio || []).filter(r => !isRowBlank(r)), fields: ["institution", "nature", "country", "period", "evidenceLink"] }
    ] : [])
  ];
  const isSection5Populated = section5Arrays.some(s => s.rows.length > 0);

  const section6Arrays = [
    { label: "6.1 FDP / STTP Attended", rows: (sec6.fdpAttended || []).filter(r => !isRowBlank(r)), fields: ["programName", "organizer", "duration", "dateRange", "evidenceLink"] },
    { label: "6.2 Programs Organized", rows: (sec6.programsOrganized || []).filter(r => !isRowBlank(r)), fields: ["programName", "days", "dateRange", "role", "participants", "evidenceLink"] },
    { label: "6.3 Resource Person", rows: (sec6.resourcePerson || []).filter(r => !isRowBlank(r)), fields: ["eventName", "level", "topic", "date", "evidenceLink"] },
    { label: "6.4 Professional Membership", rows: (sec6.professionalMembership || []).filter(r => !isRowBlank(r)), fields: ["societyName", "membershipType", "fromDate", "toDate", "evidenceLink"] },
    { label: "6.5 Editorial Board", rows: (sec6.editorialBoard || []).filter(r => !isRowBlank(r)), fields: ["bodyName", "position", "period", "evidenceLink"] },
    { label: "6.6 MOOC Developed", rows: (sec6.moocDeveloped || []).filter(r => !isRowBlank(r)), fields: ["courseName", "weeks", "coFacultyCount", "totalStudents", "evidenceLink"] }
  ];
  const isSection6Populated = section6Arrays.some(s => s.rows.length > 0);

  const section7Arrays = [
    { label: "7.1 Expert Deliveries", rows: (sec7.partialDelivery || []).filter(r => !isRowBlank(r)), fields: ["courseDetails", "mode", "industryName", "expertDetails", "duration", "date", "evidenceLink"] },
    { label: "7.2 Industrial Visits", rows: (sec7.industrialVisits || []).filter(r => !isRowBlank(r)), fields: ["visitDetails", "industry", "studentsCount", "date", "evidenceLink"] },
    { label: "7.3 Faculty Internships", rows: (sec7.facultyInternships || []).filter(r => !isRowBlank(r)), fields: ["industryName", "duration", "purpose", "evidenceLink"] },
    { label: "7.4 Employer Engagement", rows: (sec7.employerEngagement || []).filter(r => !isRowBlank(r)), fields: ["activityName", "involvedParty", "date", "evidenceLink"] }
  ];
  const isSection7Populated = section7Arrays.some(s => s.rows.length > 0);

  const section8Arrays = [
    { label: "8.1 Project Publications", rows: (sec8.projectPublications || []).filter(r => !isRowBlank(r)), fields: ["title", "students", "journalDetails", "date", "evidenceLink"] },
    { label: "8.2 Hackathon Mentoring", rows: (sec8.hackathonMentoring || []).filter(r => !isRowBlank(r)), fields: ["eventName", "students", "outcome", "dateRange", "evidenceLink"] },
    { label: "8.3 Startup Support", rows: (sec8.startupSupport || []).filter(r => !isRowBlank(r)), fields: ["startupName", "role", "duration", "evidenceLink"] },
    ...(effectiveScoreObj.isArch ? [
      { label: "8.4 Student Exhibitions", rows: (sec8.studentExhibitions || []).filter(r => !isRowBlank(r)), fields: ["title", "venue", "date", "evidenceLink"] }
    ] : [])
  ];
  const isSection8Populated = section8Arrays.some(s => s.rows.length > 0);

  const section9Arrays = [
    { label: "9.1 Dept Activities", rows: (sec9.deptActivities || []).filter(r => !isRowBlank(r)), fields: ["description", "type", "role", "approval", "evidenceLink"] },
    { label: "9.2 College Activities", rows: (sec9.collegeActivities || []).filter(r => !isRowBlank(r)), fields: ["description", "category", "role", "approval", "evidenceLink"] },
    { label: "9.3 Admin Responsibilities", rows: (sec9.adminResponsibilities || []).filter(r => !isRowBlank(r)), fields: ["role", "evidenceLink"] }
  ];
  const isSection9Populated = section9Arrays.some(s => s.rows.length > 0);

  const renderSubTableGroup = (groups) => {
    return groups.map(({ label, rows, fields }) => {
      const subKey = label.split(' ')[0];
      const maxMark = activeMaxMarks[subKey] || 10;
      const autoScore = displayScoreObj.autoMap?.[subKey] ?? 0;
      const effScore = displayScoreObj.effectiveMap?.[subKey] ?? autoScore;
      const hasRowMarks = !isIqacView && !isAidedRecord && ['2.1', '2.4', '2.5', '2.7', '2.8'].includes(subKey);
      return (
        <div key={label} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 mb-2">
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              {label}
            </p>
            {isIqacView && showMarksInView && (
              <span className="text-xs font-bold text-[#4A1519]">
                Score: <span className="font-black">{effScore} / {maxMark}</span>
              </span>
            )}
          </div>
          {rows.length === 0 ? (
            <p className="text-[11px] text-slate-400 italic">No entries submitted.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left">
                <thead>
                  <tr className="border-b border-slate-200">
                    {fields.map((field) => (
                      <th key={field} className="py-1 px-2 text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                        {field === 'evidenceLink' ? 'Evidence' : field}
                      </th>
                    ))}
                    {hasRowMarks && (
                      <th className="py-1 px-2 text-[10px] uppercase tracking-wider text-slate-400 font-semibold text-right">
                        Item Marks
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => {
                    const incomplete = isRowIncomplete(row, fields);
                    const rowMarks = (() => {
                      if (subKey === '2.1') {
                        const t = String(row.tier || '').toUpperCase();
                        return t === 'Q1' ? '6 marks' : t === 'Q2' ? '4 marks' : t === 'Q3' ? '2 marks' : '—';
                      }
                      if (subKey === '2.4') {
                        return row.type === 'Book (Author)' ? '5 marks' : '2 marks';
                      }
                      if (subKey === '2.5') return '1 mark';
                      if (subKey === '2.7') return '1 mark';
                      if (subKey === '2.8') return '3 marks';
                      return null;
                    })();
                    return (
                      <tr 
                        key={row.id || idx} 
                        className={`border-b border-slate-100 ${incomplete ? 'bg-amber-50/70 border-l-2 border-l-amber-500' : ''}`}
                      >
                        {fields.map((field) => (
                          <td key={field} className="py-1 px-2 text-[11px] text-slate-600 max-w-[180px] truncate">
                            {field === 'evidenceLink' && row[field] ? (
                              <a
                                href={/^https?:\/\//i.test(row[field]) ? row[field] : `https://${row[field]}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 underline hover:text-blue-800 font-bold inline-flex items-center gap-0.5"
                              >
                                Link ↗
                              </a>
                            ) : field === 'tier' ? (
                              <span className="font-bold text-[#4A1519]">{row[field] || '—'}</span>
                            ) : (
                              row[field] || <span className="text-amber-600 font-medium italic">Missing</span>
                            )}
                          </td>
                        ))}
                        {hasRowMarks && (
                          <td className="py-1 px-2 text-[11px] font-bold text-[#4A1519] text-right whitespace-nowrap">
                            <span className="px-1.5 py-0.5 rounded bg-[#4A1519]/10 border border-[#4A1519]/20 font-extrabold text-[10.5px]">
                              {rowMarks}
                            </span>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {renderHoDSubsectionScoringAndFeedback(subKey, label)}
        </div>
      );
    });
  };
  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4 md:p-6 overflow-hidden animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-6xl max-h-[92vh] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-y-auto p-3 sm:p-6 space-y-4 flex flex-col">
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="w-full sm:w-auto">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[#4A1519]">
              Submission Detail View
            </p>
            {appraisal.timeline && (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-black bg-[#4A1519] text-white shadow-xs">
                📅 {appraisal.timeline}
              </span>
            )}
            {isAidedRecord && (
              <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-teal-100 text-teal-900 border border-teal-300 shadow-xs">
                🏛️ Grant-in-Aid (Aided • Non-Marking)
              </span>
            )}
          </div>
          {isHodDraftViewOnly && (
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Draft - not submitted yet. View only.
            </p>
          )}
          <p className="mt-0.5 text-sm font-bold text-slate-800">
            {facultyName} <span className="text-xs font-normal text-slate-500">({facultyEmail})</span>
          </p>
          {showMarksInView && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2 sm:gap-3">
            {isIqacView ? (
              <div className="bg-[#4A1519]/10 px-2.5 py-1 rounded text-xs font-bold text-[#4A1519]">
                Final Score: <span className="font-black text-sm">{displayScoreObj.grandTotal ?? 0} / 200</span>
              </div>
            ) : isHodDraftViewOnly ? (
              <div className="bg-slate-100 px-2.5 py-1 rounded text-xs font-semibold text-slate-700">
                Automated Score: <span className="font-bold text-slate-900">{displayScoreObj.autoGrandTotal ?? 0} / 200</span>
              </div>
            ) : (
              <>
                <div className="bg-slate-100 px-2.5 py-1 rounded text-xs font-semibold text-slate-700">
                  Automated Score: <span className="font-bold text-slate-900">{displayScoreObj.autoGrandTotal ?? 0} / 200</span>
                </div>
                <div className="bg-[#4A1519]/10 px-2.5 py-1 rounded text-xs font-bold text-[#4A1519]">
                  HoD Final Evaluated Score: <span className="font-black text-sm">{displayScoreObj.grandTotal ?? 0} / 200</span>
                </div>
                {!isHodView && displayScoreObj.hasAdjustments && (
                  <span className="text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full">
                    ⚡ Overrides Applied
                  </span>
                )}
              </>
            )}
          </div>
          )}
          {canRevealAidedMarks && aidedMarksError && (
            <p className="mt-1 text-xs font-semibold text-red-700">{aidedMarksError}</p>
          )}
          {appraisal.iqacAuditRemarks && (
            <div className="mt-2 text-xs font-semibold text-blue-900 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-lg flex items-center gap-1.5">
              <span>📊</span>
              <span><strong>IQAC Audit Remarks:</strong> "{appraisal.iqacAuditRemarks}"</span>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 self-start">
          {canRevealAidedMarks && (
            <button
              type="button"
              onClick={handleToggleAidedMarks}
              disabled={isLoadingAidedMarks}
              className={`text-[11px] py-1 px-2.5 h-7 rounded-md font-bold shadow-xs transition flex items-center gap-1 cursor-pointer ${
                showAidedMarks
                  ? 'bg-[#4A1519] text-white border border-[#4A1519] hover:bg-[#3B1013]'
                  : 'bg-white border border-[#4A1519] text-[#4A1519] hover:bg-[#4A1519] hover:text-white'
              } disabled:opacity-60`}
              title={showAidedMarks ? 'Hide calculated marks for this Aided form' : 'View calculated marks for this Aided form'}
            >
              {isLoadingAidedMarks ? 'Loading...' : (showAidedMarks ? 'Hide Marks' : 'View Marks')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              exportAppraisalToPDF({
                user: exportUserObj,
                timeline: appraisal.timeline,
                sectionData: fullData,
                scores: effectiveScoreObj,
                record: appraisal,
                isAided: isAidedRecord,
              });
            }}
            className="text-[11px] py-1 px-2.5 h-7 bg-white border border-[#4A1519] text-[#4A1519] hover:bg-[#4A1519] hover:text-white rounded-md font-medium shadow-xs transition flex items-center gap-1"
            title="Download PDF with Clickable Evidence Links"
          >
            <span>📄</span> PDF
          </button>
          <button
            type="button"
            onClick={() => {
              if (onExportPDF) {
                onExportPDF({
                  user: exportUserObj,
                  timeline: appraisal.timeline,
                  sectionData: fullData,
                  scores: effectiveScoreObj,
                  record: appraisal,
                  isAided: isAidedRecord,
                });
              } else {
                window.print();
              }
            }}
            className="text-[11px] py-1 px-2 h-7 bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-md font-medium shadow-xs transition flex items-center gap-1"
            title="Print Document"
          >
            <span>🖨️</span> Print
          </button>
          <button
            type="button"
            onClick={() => {
              exportAppraisalToExcel({
                user: exportUserObj,
                timeline: appraisal.timeline,
                sectionData: fullData,
                scores: effectiveScoreObj,
                record: appraisal,
                isAided: isAidedRecord,
              });
            }}
            className="text-[11px] py-1 px-2.5 h-7 bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-600 hover:text-white rounded-md font-medium shadow-xs transition flex items-center gap-1"
            title="Download Excel Workbook"
          >
            <span>📊</span> Excel
          </button>
          <button
            type="button"
            onClick={onClose}
            className="text-xs py-1 px-3 h-7 bg-[#4A1519] hover:bg-[#3B1013] text-white rounded-md font-bold shadow-sm transition flex items-center gap-1 cursor-pointer"
            title="Close Audit Dossier (Esc)"
          >
            ✕ Close
          </button>
        </div>
      </div>

      {/* Institutional Ratification Status Banner */}
      {(appraisal.principalApprovalStatus === 'Ratified' || appraisal.appraisalStatus === 'Ratified' || principalControls?.isRatified) && (
        <div className="rounded-xl border border-emerald-300 bg-gradient-to-r from-emerald-50 via-teal-50 to-green-50 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="text-2xl p-2 bg-emerald-100 rounded-lg text-emerald-800 shrink-0">🎓</div>
            <div className="flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-emerald-900 flex items-center gap-1.5">
                  <span>🔒 Institutionally Ratified &amp; Locked for Audit</span>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-200 text-emerald-800">
                    Official Institutional Seal
                  </span>
                </h4>
                <span className="text-[11px] font-semibold text-emerald-700">
                  {appraisal.principalEndorsedAt
                    ? `Endorsed on ${new Date(appraisal.principalEndorsedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                    : 'Ratified by Principal'}
                </span>
              </div>
              {(appraisal.principalRemarks || principalControls?.remarks) && (
                <div className="mt-2 text-xs text-emerald-900 bg-white/80 border border-emerald-200/70 rounded-lg p-2.5 leading-relaxed">
                  <span className="font-bold text-emerald-950">Principal's Institutional Commendation:</span> "{appraisal.principalRemarks || principalControls?.remarks}"
                </div>
              )}
              <p className="text-[10px] text-emerald-600 mt-1.5 font-medium">
                This Annual Faculty Report has received final executive sign-off from the Principal and is permanently preserved for NAAC, NBA, and NIRF institutional accreditation compliance.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* IQAC Audit Status Callout Banner (Prominently viewable to Registrar & Principal - Hidden for HoD & IQAC) */}
      {!isHodView && !isIqacView && (() => {
        const iqacState = (appraisal.iqacStatus || '').toUpperCase();
        const appraisalState = (appraisal.appraisalStatus || '').toUpperCase();
        const isApproved = iqacState.includes('IQAC') || iqacState.includes('APPROVED') || iqacState.includes('VERIF') || appraisalState.includes('IQAC');

        if (isApproved) {
          return (
            <div className="rounded-xl border border-emerald-300 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50/80 p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="text-2xl p-2 bg-emerald-100 rounded-lg text-emerald-900 shrink-0">📊</div>
                <div className="flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-black uppercase tracking-wider text-emerald-950 flex items-center gap-1.5">
                      <span>✔ APPROVED BY IQAC CELL</span>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-200 text-emerald-900 border border-emerald-300">
                        Quality Assured
                      </span>
                    </h4>
                    <span className="text-[11px] font-semibold text-emerald-800">
                      {appraisal.iqacEvaluatedAt
                        ? `Approved on ${new Date(appraisal.iqacEvaluatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                        : 'Approved by IQAC Audit Cell'}
                    </span>
                  </div>
                  {appraisal.iqacAuditRemarks && (
                    <div className="mt-2 text-xs text-emerald-950 bg-white/90 border border-emerald-200/80 rounded-lg p-2.5 leading-relaxed shadow-2xs">
                      <span className="font-bold text-emerald-950">IQAC Audit Note &amp; Feedback:</span> "{appraisal.iqacAuditRemarks}"
                    </div>
                  )}
                  <p className="text-[10px] text-emerald-700 mt-1.5 font-medium">
                    This Annual Faculty Report submission has undergone institutional quality audit and is formally APPROVED by the IQAC Cell.
                  </p>
                </div>
              </div>
            </div>
          );
        } else {
          return (
            <div className="rounded-xl border border-slate-200 bg-gradient-to-r from-slate-50 via-gray-50 to-slate-50 p-3.5 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="text-xl p-2 bg-slate-200/80 rounded-lg text-slate-700 shrink-0">⏳</div>
                <div className="flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <span>⏳ IQAC AUDIT STATUS: PENDING</span>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-slate-200 text-slate-700 border border-slate-300">
                        Awaiting Audit
                      </span>
                    </h4>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 font-medium">
                    This Annual Faculty Report submission is currently pending quality audit review by the IQAC Cell.
                  </p>
                </div>
              </div>
            </div>
          );
        }
      })()}

      {/* Section I Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section1')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION I: Teaching &amp; Learning</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.total || 0} / 50` : `Subtotal: ${scoreObj.total || 0} / 50`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section1'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section1'] && (
          !isSection1Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section1Arrays)}
              {/* 1.7 Mentoring System */}
              {(() => {
                const mList = Array.isArray(sec1.mentoring)
                  ? sec1.mentoring
                  : (sec1.mentoring ? [sec1.mentoring] : []);
                const auto1_7 = displayScoreObj.autoMap?.['1.7'] ?? 0;
                const eff1_7 = displayScoreObj.effectiveMap?.['1.7'] ?? auto1_7;
                const max1_7 = activeMaxMarks['1.7'] || 10;
                return (
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        1.7 Mentoring System
                      </p>
                      {showMarksInView && isIqacView && (
                        <span className="text-xs font-bold text-[#4A1519]">
                          Score: <span className="font-black">{eff1_7} / {max1_7}</span>
                        </span>
                      )}
                    </div>
                    {mList.length === 0 ? (
                      <p className="text-[11px] text-slate-400 italic">No mentoring records submitted.</p>
                    ) : (
                      <div className="space-y-3">
                        {mList.map((mItem, mIdx) => (
                          <div key={mItem.id || mIdx} className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600 sm:grid-cols-3 pt-2 border-t border-slate-200 first:border-0 first:pt-0">
                            <div><span className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">Mentee Count</span><p>{mItem.menteeCount || '—'}</p></div>
                            <div><span className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">Batch</span><p>{mItem.batch || '—'}</p></div>
                            <div><span className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">HOD Review</span><p>{mItem.hodReview || 'Pending'}</p></div>
                            <div className="col-span-2 sm:col-span-3"><span className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">Description</span><p className="mt-0.5 leading-4">{mItem.description || '—'}</p></div>
                            <div className="col-span-2 sm:col-span-3"><span className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">Evidence</span><p className="mt-0.5">{mItem.evidenceLink ? (<a href={mItem.evidenceLink} target="_blank" rel="noreferrer" className="text-blue-600 underline hover:text-blue-800">Link ↗</a>) : '—'}</p></div>
                          </div>
                        ))}
                      </div>
                    )}
                    {renderHoDSubsectionScoringAndFeedback('1.7', '1.7 Mentoring System')}
                  </div>
                );
              })()}
            </div>
          )
        )}
      </div>

      {/* Section II Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section2')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION II: Research Publications</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section2Total || 0} / 55` : `Subtotal: ${scoreObj.section2Total || 0} / 55`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section2'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section2'] && (
          !isSection2Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {/* Citations Summary */}
              {(() => {
                const eff2_2 = displayScoreObj.effectiveMap?.['2.2'] ?? (displayScoreObj.autoMap?.['2.2'] ?? 0);
                const max2_2 = activeMaxMarks['2.2'] || 10;
                const eff2_3 = displayScoreObj.effectiveMap?.['2.3'] ?? (displayScoreObj.autoMap?.['2.3'] ?? 0);
                const max2_3 = activeMaxMarks['2.3'] || 10;
                return (
                  <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100 mb-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-medium flex flex-wrap items-center gap-2">
                        <span className="text-slate-500 font-bold uppercase tracking-wider text-[11px]">2.2 Citations Received (3 Yrs):</span> <span className="font-bold text-slate-800">{sec2.citationsReceived?.totalCount || '0'}</span>
                        {sec2.citationsReceived?.evidenceLink && (
                          <a href={sec2.citationsReceived.evidenceLink} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-blue-700 underline">
                            View Proof ↗
                          </a>
                        )}
                      </div>
                      {showMarksInView && isIqacView && (
                        <span className="text-xs font-bold text-[#4A1519]">
                          Score: <span className="font-black">{eff2_2} / {max2_2}</span>
                        </span>
                      )}
                    </div>
                    {!isIqacView && renderHoDSubsectionScoringAndFeedback('2.2', '2.2 Citations Received')}
                    <div className="flex items-center justify-between pt-1">
                      <div className="text-xs font-medium flex flex-wrap items-center gap-2">
                        <span className="text-slate-500 font-bold uppercase tracking-wider text-[11px]">2.3 Total Q1 Citations:</span> <span className="font-bold text-slate-800">{sec2.q1Citations?.totalCount || '0'}</span>
                        {sec2.q1Citations?.evidenceLink && (
                          <a href={sec2.q1Citations.evidenceLink} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-blue-700 underline">
                            View Proof ↗
                          </a>
                        )}
                      </div>
                      {showMarksInView && isIqacView && (
                        <span className="text-xs font-bold text-[#4A1519]">
                          Score: <span className="font-black">{eff2_3} / {max2_3}</span>
                        </span>
                      )}
                    </div>
                    {!isIqacView && renderHoDSubsectionScoringAndFeedback('2.3', '2.3 Total Q1 Citations')}
                  </div>
                );
              })()}
              {renderSubTableGroup(section2Arrays)}
            </div>
          )
        )}
      </div>

      {/* Section III Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section3')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION III: Patents and Innovation</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section3Total || 0} / 15` : `Subtotal: ${scoreObj.section3Total || 0} / 15`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section3'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section3'] && (
          !isSection3Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section3Arrays)}
            </div>
          )
        )}
      </div>

      {/* Section IV Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section4')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION IV: Sponsored Research and Consultancy</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section4Total || 0} / 15` : `Subtotal: ${scoreObj.section4Total || 0} / 15`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section4'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section4'] && (
          !isSection4Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section4Arrays)}
            </div>
          )
        )}
      </div>

      {/* Section V Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section5')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION V: International Engagement &amp; Rankings</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section5Total || 0} / 10` : `Subtotal: ${scoreObj.section5Total || 0} / 10`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section5'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section5'] && (
          !isSection5Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section5Arrays)}
            </div>
          )
        )}
      </div>

      {/* Section VI Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section6')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION VI: Faculty Development &amp; Professional Activities</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section6Total || 0} / 20` : `Subtotal: ${scoreObj.section6Total || 0} / 20`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section6'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section6'] && (
          !isSection6Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section6Arrays)}
            </div>
          )
        )}
      </div>

      {/* Section VII Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section7')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION VII: Industry Interaction &amp; Internship</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section7Total || 0} / 10` : `Subtotal: ${scoreObj.section7Total || 0} / 10`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section7'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section7'] && (
          !isSection7Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section7Arrays)}
            </div>
          )
        )}
      </div>

      {/* Section VIII Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section8')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION VIII: Student Development Activities</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section8Total || 0} / 5` : `Subtotal: ${scoreObj.section8Total || 0} / 5`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section8'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section8'] && (
          !isSection8Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section8Arrays)}
            </div>
          )
        )}
      </div>

      {/* Section IX Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-3.5 space-y-2 glass-card-float hover:bg-white/95">
        <div
          onClick={() => toggleSection('section9')}
          className="flex justify-between items-center border-b border-slate-100 pb-2 cursor-pointer select-none"
        >
          <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">SECTION IX: Institutional Development</h4>
          <div className="flex items-center gap-2">
            {showMarksInView && (
              <span className="text-xs font-bold text-slate-700">
                {isIqacView ? `${scoreObj.section9Total || 0} / 20` : `Subtotal: ${scoreObj.section9Total || 0} / 20`}
              </span>
            )}
            <svg
              className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${expandedSections['section9'] ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>
        {expandedSections['section9'] && (
          !isSection9Populated ? (
            <p className="text-xs text-gray-400 italic py-2">Section completely unpopulated by faculty.</p>
          ) : (
            <div className="space-y-2 mt-2">
              {renderSubTableGroup(section9Arrays)}
            </div>
          )
        )}
      </div>

      {/* Read-Only HoD Evaluation Remarks & Recommendation (for Principal / Registrar / IQAC inspection) */}
      {appraisal.hodRemarks && !hodControls && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#4A1519]">
            <span>👨‍🏫</span> Department HoD Evaluation Remarks &amp; Recommendation
          </div>
          <p className="text-xs text-slate-800 italic leading-relaxed bg-white/80 border border-amber-200/60 rounded-md p-2.5">
            "{appraisal.hodRemarks}"
          </p>
        </div>
      )}

      {/* Read-Only IQAC Quality Audit Comments & Feedback (viewable to Registrar, Principal & HOD) */}
      {appraisal.iqacAuditRemarks && !iqacControls && (
        <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50/90 p-3.5 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-blue-950">
            <span className="flex items-center gap-1.5">
              <span>📊</span> IQAC Quality Audit Comments &amp; Scoring Feedback
            </span>
            {appraisal.iqacEvaluatedAt && (
              <span className="text-[10px] text-blue-700 font-semibold">
                Recorded on {new Date(appraisal.iqacEvaluatedAt).toLocaleDateString('en-GB')}
              </span>
            )}
          </div>
          <p className="text-xs text-blue-950 font-medium italic leading-relaxed bg-white/90 border border-blue-200/60 rounded-md p-2.5">
            "{appraisal.iqacAuditRemarks}"
          </p>
        </div>
      )}

      {/* Interactive IQAC Quality Audit & Scoring Evaluation Controls */}
      {iqacControls && (
        <div className="mt-4 border-t border-slate-200 pt-4 print-hidden bg-gradient-to-br from-blue-50/60 via-indigo-50/40 to-sky-50/60 rounded-xl p-4 border border-blue-200 shadow-sm space-y-3">
          {isRegistrarSubmissionRecord(appraisal) ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                Principal Sign-Off Status
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase border shadow-xs flex items-center gap-1 ${
                  isRegistrarPrincipalApproved(appraisal)
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-amber-50 text-amber-800 border-amber-300'
                }`}>
                  <span>{isRegistrarPrincipalApproved(appraisal) ? '✔' : '⏳'}</span>
                  <span>{isRegistrarPrincipalApproved(appraisal) ? 'Approved by Principal' : 'Pending Principal Approval'}</span>
                </span>
              </div>
            </div>
          ) : iqacControls.isVerified && (
            <div className="flex items-center justify-end">
              <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-blue-100 text-blue-900 border border-blue-300 shadow-xs flex items-center gap-1">
                <span>✔</span> Quality Verified
              </span>
            </div>
          )}

          {isRegistrarSubmissionRecord(appraisal) && appraisal.iqacAuditRemarks && iqacControls.viewerRole === 'Principal' && (
            <div className="bg-blue-50/90 border border-blue-200 rounded-lg p-3 text-xs text-blue-950 space-y-1">
              <span className="font-bold text-blue-900 flex items-center gap-1.5">
                <span>📊</span> IQAC Submitted Remarks:
              </span>
              <p className="italic text-slate-800 bg-white/80 border border-blue-200/60 rounded-md p-2">
                "{appraisal.iqacAuditRemarks}"
              </p>
            </div>
          )}

          {isRegistrarSubmissionRecord(appraisal) && appraisal.principalRemarks && iqacControls.viewerRole !== 'Principal' && (
            <div className="bg-emerald-50/90 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-950 space-y-1">
              <span className="font-bold text-emerald-900 flex items-center gap-1.5">
                <span>🎓</span> Principal Submitted Remarks:
              </span>
              <p className="italic text-slate-800 bg-white/80 border border-emerald-200/60 rounded-md p-2">
                "{appraisal.principalRemarks}"
              </p>
            </div>
          )}

          {/* Reference: HoD Submitted Remarks for IQAC Member */}
          {appraisal.hodRemarks && (
            <div className="bg-amber-50/90 border border-amber-200 rounded-lg p-3 text-xs text-slate-800 space-y-1">
              <span className="font-bold text-[#4A1519] flex items-center gap-1.5">
                <span>👨‍🏫</span> Department HoD Submitted Feedback &amp; Recommendation:
              </span>
              <p className="italic text-slate-800 bg-white/80 border border-amber-200/60 rounded-md p-2">
                "{appraisal.hodRemarks}"
              </p>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold text-blue-950 mb-1">
              Overall Remarks
            </label>
            <textarea
              value={iqacControls.remarksValue}
              onChange={(e) => iqacControls.onRemarksChange(e.target.value)}
              placeholder="Enter your remarks"
              className="w-full min-h-24 rounded-md border border-blue-300 px-3 py-2 text-xs text-slate-800 bg-white outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-500/20 font-sans leading-relaxed"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              {!iqacControls.isVerified && !iqacControls.isViewOnly && (
                <button
                  type="button"
                  onClick={() => setConfirmApproveModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 hover:bg-blue-800 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition cursor-pointer"
                >
                  <span>✔</span> Approve
                </button>
              )}
              {iqacControls.isViewOnly && (
                <span className="text-xs text-slate-500 font-semibold italic flex items-center gap-1">
                  <span>👁️</span> {
                    (String(appraisal.appraisalStatus || '').toUpperCase().trim() === 'DRAFT' || Boolean(appraisal.isDraft))
                      ? 'View-Only Mode (Draft Not Yet Submitted)'
                      : 'View-Only Mode (Auditing HOD Record)'
                  }
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={iqacControls.onToggleExclusion}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold transition shadow-sm cursor-pointer ${iqacControls.isExcluded ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'}`}
            >
              <span>{iqacControls.isExcluded ? '↩ Restore to Active Audit List' : '🚫 Soft-Hide from Active Audit List'}</span>
            </button>
          </div>
        </div>
      )}

      {/* HOD Evaluation Controls */}
      {hodControls && (
        <div className="mt-4 border-t border-slate-200 pt-4 print-hidden">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-[#4A1519] flex items-center gap-1.5">
              <span>📝</span> Official Review Evaluation Remarks / Overall Feedback
            </span>
            <button
              type="button"
              onClick={handleAiSuggestOverall}
              disabled={loadingAiKey === 'overall'}
              className="text-[11px] font-bold px-3 py-1 rounded bg-gradient-to-r from-amber-100 to-amber-200 hover:from-amber-200 hover:to-amber-300 text-amber-950 border border-amber-300 transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              title="Generate AI overall report evaluation summary based on all 9 sections"
            >
              {loadingAiKey === 'overall' ? '⏳ Generating AI Summary...' : '✨ AI Suggest Overall Review'}
            </button>
          </div>
          <textarea
            value={hodControls.remarksValue}
            onChange={(e) => hodControls.onRemarksChange(e.target.value)}
            placeholder="Write actionable feedback for this faculty submission, or click 'AI Suggest Overall Review' to generate a tailored academic draft."
            className="mt-1 min-h-24 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 font-sans leading-relaxed"
          />

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmApproveModal(true)}
              className="inline-flex items-center rounded-full border border-emerald-500 px-3 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 cursor-pointer"
            >
              Approve Report
            </button>
          </div>
        </div>
      )}

      {/* Principal Institutional Ratification & Sign-off Action Card */}
      {principalControls && !principalControls.isRatified && appraisal.principalApprovalStatus !== 'Ratified' && appraisal.appraisalStatus !== 'Ratified' && (
        <div className="mt-4 border-t border-slate-200 pt-4 print-hidden">
          <div className="rounded-xl border-2 border-[#4A1519]/30 bg-gradient-to-br from-amber-50/50 via-white to-orange-50/40 p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xl">🎓</span>
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-[#4A1519]">
                    Principal Institutional Ratification &amp; Executive Sign-off
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Final executive governance review. Ratifying seals and permanently locks this Annual Faculty Report for institutional accreditation audits.
                  </p>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Institutional Commendation / Remarks (Optional):
              </label>
              <textarea
                value={principalRemarksInput}
                onChange={(e) => setPrincipalRemarksInput(e.target.value)}
                placeholder="Add executive commendation or accreditation notes (e.g., 'Approved for NAAC Criterion 3 documentation. Commended for high-impact research output.')..."
                className="w-full min-h-20 rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 font-sans leading-relaxed"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <div className="text-[11px] text-slate-500 flex items-center gap-1">
                <span>ℹ️</span>
                {isAidedRecord ? (
                  <span>Category: <strong className="text-teal-900 font-bold">Grant-in-Aid (Aided — Non-Marking)</strong></span>
                ) : (
                  <span>Total Evaluated Score: <strong className="text-[#4A1519] font-bold">{effectiveScoreObj.grandTotal} / 200</strong></span>
                )}
              </div>
              <button
                type="button"
                disabled={isEndorsing}
                onClick={async () => {
                  if (window.confirm("🎓 Are you sure you want to formally ratify and endorse this Annual Faculty Report? This will seal and lock the report for institutional audits.")) {
                    setIsEndorsing(true);
                    try {
                      await principalControls.onEndorse(
                        appraisal._id || appraisal.id,
                        principalRemarksInput,
                        appraisal.facultyEmail || appraisal.email,
                        appraisal.timeline
                      );
                    } finally {
                      setIsEndorsing(false);
                    }
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#4A1519] hover:bg-[#3B1013] text-white font-bold text-xs shadow-sm hover:shadow transition cursor-pointer disabled:opacity-50"
              >
                {isEndorsing ? '⏳ Ratifying...' : '🎓 Ratify & Endorse Report'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky footer with report metadata and Close button */}
      <div className="pt-3 border-t border-slate-200 flex items-center justify-between sticky bottom-0 bg-white/95 backdrop-blur-xs py-2 mt-4 z-10">
        <div className="text-xs text-slate-500 font-medium">
          Annual Faculty Report Dossier for <strong className="text-slate-800">{facultyName}</strong> ({appraisal.timeline || 'Academic Session'})
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-1.5 bg-[#4A1519] hover:bg-[#3B1013] text-white rounded-lg text-xs font-bold transition shadow-sm cursor-pointer"
        >
          ✕ Close Audit View
        </button>
      </div>

      {/* Task 4: Confirmation Dialog before Approve */}
      {confirmApproveModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4 animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isApproveSubmitting) {
              setConfirmApproveModal(false);
            }
          }}
        >
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
            <div className="px-5 py-4 bg-gradient-to-r from-[#4A1519] to-[#3B1013] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2.5">
                <span className="text-xl">✔</span>
                <h3 className="text-base font-bold text-white tracking-tight">Confirm Approval</h3>
              </div>
              {!isApproveSubmitting && (
                <button
                  type="button"
                  onClick={() => setConfirmApproveModal(false)}
                  className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-xs font-bold transition-all cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="p-5 space-y-3">
              <p className="text-sm text-slate-700 leading-relaxed font-medium">
                Are you sure you want to approve the Annual Faculty Report of <strong>{facultyName}</strong>?
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isApproveSubmitting}
                onClick={() => setConfirmApproveModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isApproveSubmitting}
                onClick={async () => {
                  if (isApproveSubmitting) return;
                  setIsApproveSubmitting(true);
                  try {
                    if (hodControls) {
                      await hodControls.onAction('Approved');
                    } else if (iqacControls) {
                      await iqacControls.onVerify('IQAC Approved');
                    }
                    setConfirmApproveModal(false);
                  } catch (err) {
                    console.error('Approval execution error:', err);
                  } finally {
                    setIsApproveSubmitting(false);
                  }
                }}
                className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 transition shadow-md cursor-pointer disabled:opacity-50 flex items-center gap-2"
              >
                {isApproveSubmitting ? (
                  <>
                    <span className="animate-spin text-xs">⏳</span>
                    <span>Approving...</span>
                  </>
                ) : (
                  <span>Yes, Approve</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  </div>
  );
}

// Maximum continuous idle duration before automatic session timeout (15 minutes max as required)
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;
// Grace countdown warning period before automatic logout (2 minutes countdown starting at 13 mins)
const INACTIVITY_WARNING_MS = 2 * 60 * 1000;
// Cross-tab synchronization key in localStorage
const ACTIVITY_STORAGE_KEY = 'tce_appraisal_last_activity';

function DashboardPage({ user, onSignOut, onWorkspaceSave, onWorkspaceLoad }) {
  const isMasterUser = (user?.email || '').toLowerCase().trim() === 'siddharthk@student.tce.edu';
  const isSuperAdmin = isMasterUser;

  const userEmailLower = (user?.email || '').toLowerCase().trim();
  const isOfficialHodDeptAccount = /^hod[a-z]{2,6}@tce\.edu$/i.test(userEmailLower);
  const isPersonalHeadIqacEmail = userEmailLower === 'pccse@tce.edu' || userEmailLower === 'pchitracse@tce.edu';
  const isIqacLeadership = !isOfficialHodDeptAccount && !isPersonalHeadIqacEmail && (
    userEmailLower === 'iqac@tce.edu' ||
    userEmailLower === 'headiqac@tce.edu' ||
    userEmailLower.includes('iqac') ||
    user?.role === 'IQAC'
  );

  const [adminActiveRole, setAdminActiveRole] = useState(() => {
    if (user.role === 'Principal') return 'Principal';
    if (user.role === 'Registrar') return 'Registrar';
    if (isIqacLeadership) return 'IQAC';
    if (user.role === 'HOD' && isOfficialHodDeptAccount) return 'HOD';
    return (user.role === 'HOD' || user.role === 'IQAC') ? 'Faculty' : (user.role || 'Faculty');
  });
  const effectiveRole = isSuperAdmin
    ? adminActiveRole
    : (isIqacLeadership
        ? 'IQAC'
        : ((isPersonalHeadIqacEmail || (user?.role === 'HOD' && !isOfficialHodDeptAccount))
            ? 'Faculty'
            : (user?.role || 'Faculty')));
  const isPrincipal = effectiveRole === 'Principal';
  const isRegistrar = effectiveRole === 'Registrar';
  const [hodWorkspaceMode, setHodWorkspaceMode] = useState('hod_inbox'); // 'hod_inbox' | 'self_appraisal'
  const [iqacWorkspaceMode, setIqacWorkspaceMode] = useState('iqac_audit'); // 'iqac_audit' | 'self_appraisal'
  
  const isIQACUser = effectiveRole === 'IQAC';
  const isIQAC = isIQACUser;
  const isHod = effectiveRole === 'HOD';
  const hasHodPrivileges = effectiveRole === 'HOD' || isRegistrar || isPrincipal;
  const isReviewMode = isPrincipal || isRegistrar || isIQAC || isHod;
  const isFacultyUser = (effectiveRole === 'Faculty') && !isHod && !isIQAC && !isPrincipal && !isRegistrar && !isReviewMode;
  const isCurrentUserHodPersonal = useMemo(
    () => !isReviewMode && !isMasterUser && (isHodSubmissionRecord(user) || isDeanSubmissionRecord(user)),
    [isReviewMode, isMasterUser, user]
  );
  const isCurrentUserRegistrarPersonal = useMemo(
    () => !isReviewMode && !isMasterUser && isRegistrarSubmissionRecord(user),
    [isReviewMode, isMasterUser, user]
  );

  const [cloudSyncState, setCloudSyncState] = useState('saved'); // 'saving' | 'saved' | 'error'
  const [lastCloudSyncTime, setLastCloudSyncTime] = useState('');
  
  const [isLeadershipModalOpen, setIsLeadershipModalOpen] = useState(false);
  const [isFacultyModalOpen, setIsFacultyModalOpen] = useState(false);
  const [submitModalState, setSubmitModalState] = useState(null); // { type: 'warning' | 'confirm' | 'success' | 'error', title: '', message: '' }
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('ALL');

  const [masterAppraisalMode, setMasterAppraisalMode] = useState(() => {
    try {
      const saved = localStorage.getItem('tce_masterAppraisalMode');
      if (saved === 'ARCH' || saved === 'GENERAL' || saved === 'AIDED') return saved;
    } catch (e) {}
    if (isArchDepartment(user?.department)) return 'ARCH';
    return 'GENERAL';
  });

  const activeDept = isMasterUser
    ? (masterAppraisalMode === 'AIDED' ? 'GENERAL' : masterAppraisalMode)
    : ((selectedDeptFilter && selectedDeptFilter !== 'ALL' ? selectedDeptFilter : user.department) || '');

  const isArchInitial = Boolean(
    isArchDepartment(activeDept) ||
    (isMasterUser && masterAppraisalMode === 'ARCH') ||
    isArchDepartment(user?.department)
  );
  
  // IQAC Score Filtering & Soft Curation State
  const [iqacTargetScoreFilter, setIqacTargetScoreFilter] = useState(100);
  const [iqacScoreFrom, setIqacScoreFrom] = useState(0);
  const [iqacScoreTo, setIqacScoreTo] = useState(200);
  const [iqacScoreFilterMode, setIqacScoreFilterMode] = useState('all'); // 'all' | 'min' (>=) | 'exact' (==) | 'range' (from-to)
  const [iqacStatusWorkflowFilter, setIqacStatusWorkflowFilter] = useState('ALL'); // 'ALL' | 'APPROVED' | 'PENDING'
  const [leadershipStatusFilter, setLeadershipStatusFilter] = useState('ALL'); // 'ALL' | 'DRAFT' | 'PENDING' | 'APPROVED' | 'NOT_APPROVED_HOD' | 'IQAC_APPROVED' | 'NOT_APPROVED_IQAC' | 'RATIFIED'
  
  // Two-Level Hierarchy Navigation State for IQAC & Principal
  const [leadershipTopBox, setLeadershipTopBox] = useState(null); // 'HOD_APPROVALS' | 'YOUR_APPROVALS' | null (null immediately after login)
  const [hodApprovalsTab, setHodApprovalsTab] = useState('HOD_APPROVED'); // 'HOD_APPROVED' | 'HOD_PENDING' | 'DRAFT'
  const [yourApprovalsTab, setYourApprovalsTab] = useState('PENDING_REVIEW'); // 'PENDING_REVIEW' | 'APPROVED'
  const [aidedOnlyFilter, setAidedOnlyFilter] = useState(false);
  const [aidedSubTab, setAidedSubTab] = useState('SUBMITTED'); // 'SUBMITTED' | 'PENDING_HOD' | 'PENDING_REVIEW' | 'APPROVED' | 'DRAFT'

  // HoD, IQAC & Principal Score Filter State
  const [hodScoreSliderValue, setHodScoreSliderValue] = useState(200);
  const [hodScoreFilterMode, setHodScoreFilterMode] = useState('default'); // 'all' | 'min' (>=) | 'exact' (==) | 'default' (0 to N)
  const [isScorePopoverOpen, setIsScorePopoverOpen] = useState(false);
  const scorePopoverRef = useRef(null);

  useEffect(() => {
    if (!isScorePopoverOpen) return;
    const handleDocClick = (e) => {
      if (scorePopoverRef.current && !scorePopoverRef.current.contains(e.target)) {
        setIsScorePopoverOpen(false);
      }
    };
    const handleDocKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsScorePopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleDocClick);
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleDocClick);
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [isScorePopoverOpen]);

  const isFacultyRole = effectiveRole === 'Faculty';
  const reviewerAppraisalYear = getReviewerAppraisalYear();
  
  const [selectedTimeline, setSelectedTimeline] = useState(() => '2025-2026');

  // Reset to default active academic year when user role switches
  useEffect(() => {
    setSelectedTimeline('2025-2026');
    setAidedOnlyFilter(false);
    setIqacStatusWorkflowFilter('ALL');
  }, [effectiveRole]);
  const [activeReviewTab, setActiveReviewTab] = useState('inbox');

  // IQAC Bulk Selection State
  const [isIqacSelectMode, setIsIqacSelectMode] = useState(false);
  const [selectedIqacRowIds, setSelectedIqacRowIds] = useState([]);

  useEffect(() => {
    setIsIqacSelectMode(false);
    setSelectedIqacRowIds([]);
  }, [
    leadershipStatusFilter,
    leadershipTopBox,
    hodApprovalsTab,
    yourApprovalsTab,
    aidedOnlyFilter,
    aidedSubTab,
    selectedDeptFilter,
    selectedTimeline,
    hodScoreSliderValue,
    hodScoreFilterMode,
    iqacScoreFrom,
    iqacScoreTo,
    activeReviewTab
  ]);
  const [sectionAuditKey, setSectionAuditKey] = useState('1.4');
  const [sectionAuditSearch, setSectionAuditSearch] = useState('');
  const [directoryFacultyList, setDirectoryFacultyList] = useState([]);
  const [nonLoggedSearch, setNonLoggedSearch] = useState('');
  const [activeView, setActiveView] = useState('overview');
  const [activeSection, setActiveSection] = useState('I'); // Tracks 'I' or 'II'
  const [activeSubsection, setActiveSubsection] = useState('1.1');
  const scoreboardListRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth < 1280) return;
    const animId = requestAnimationFrame(() => {
      const container = scoreboardListRef.current;
      if (!container) return;

      const targetRow = activeSubsection
        ? container.querySelector(`[data-scoreboard-key="${activeSubsection}"]`)
        : null;

      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const behavior = prefersReducedMotion ? 'auto' : 'smooth';

      if (targetRow) {
        const targetScrollTop = container.scrollTop + (targetRow.getBoundingClientRect().top - container.getBoundingClientRect().top);
        container.scrollTo({
          top: Math.max(0, targetScrollTop),
          behavior,
        });
      } else {
        container.scrollTo({
          top: 0,
          behavior,
        });
      }
    });

    return () => cancelAnimationFrame(animId);
  }, [activeSubsection, activeSection]);

  const handleSectionToggle = (sec, event) => {
    const headerEl = event?.currentTarget || null;
    const prevViewportTop = headerEl ? headerEl.getBoundingClientRect().top : null;
    const next = activeSection === sec ? null : sec;
    setActiveSection(next);
    if (next) {
      const defaultSub = {
        'I': '1.1',
        'II': '2.1',
        'III': '3.1',
        'IV': '4.1',
        'V': '5.1',
        'VI': '6.1',
        'VII': '7.1',
        'VIII': '8.1',
        'IX': '9.1',
      }[next];
      if (defaultSub) setActiveSubsection(defaultSub);
    }
    if (headerEl && prevViewportTop !== null && typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        const newViewportTop = headerEl.getBoundingClientRect().top;
        const delta = newViewportTop - prevViewportTop;
        if (Math.abs(delta) > 2) {
          window.scrollBy({ top: delta, behavior: 'instant' });
        }
        if (next) {
          const rectAfter = headerEl.getBoundingClientRect();
          if (rectAfter.top > 120 || rectAfter.top < 12) {
            window.scrollTo({
              top: Math.max(0, window.scrollY + rectAfter.top - 24),
              behavior: 'smooth',
            });
          }
        }
      });
    }
  };
  const [showHodRemarks, setShowHodRemarks] = useState(false);
  const [selectedInboxRecordId, setSelectedInboxRecordId] = useState('');
  const [hodFeedbackDraft, setHodFeedbackDraft] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [leadershipConfirmModal, setLeadershipConfirmModal] = useState(null);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  // Close leadership confirmation modal on Escape key press
  useEffect(() => {
    if (!leadershipConfirmModal) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isSubmitting) {
        setLeadershipConfirmModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [leadershipConfirmModal, isSubmitting]);
  const [isManualSaving, setIsManualSaving] = useState(false);
  const [justSavedDraft, setJustSavedDraft] = useState(false);
  const [manualSaveToast, setManualSaveToast] = useState(null);

  // Auto-dismiss submission toast after 4 seconds
  useEffect(() => {
    if (!submitSuccess) return;
    const timer = setTimeout(() => {
      setSubmitSuccess('');
    }, 4000);
    return () => clearTimeout(timer);
  }, [submitSuccess]);

  // Auto-dismiss manual save toast after 5 seconds
  useEffect(() => {
    if (!manualSaveToast) return;
    const timer = setTimeout(() => {
      setManualSaveToast(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [manualSaveToast]);

  // Institutional Hierarchy Lock: Principal & Registrar are strictly executive oversight roles and never fill self-appraisals
  useEffect(() => {
    if (isPrincipal || isRegistrar) {
      if (activeView !== 'overview') {
        setActiveView('overview');
      }
    }
  }, [isPrincipal, isRegistrar, activeView]);
  // Drill-down view: holds the appraisal object the user clicked "View Summary" on.
  const [selectedAppraisal, setSelectedAppraisal] = useState(null);
  // HOD review: the appraisal record currently being evaluated, and the remarks text.
  const [selectedReviewAppraisal, setSelectedReviewAppraisal] = useState(null);
  const [hodRemarksInput, setHodRemarksInput] = useState('');
  const [hodSubsectionRemarks, setHodSubsectionRemarks] = useState({});
  const [hodSubsectionScores, setHodSubsectionScores] = useState({});
  const [iqacRemarksInput, setIqacRemarksInput] = useState('');
  const [workspaceByTimeline, setWorkspaceByTimeline] = useState(() => {
    const stored = onWorkspaceLoad?.();
    if (stored && typeof stored === 'object') {
      const normalized = {};
      Object.entries(stored).forEach(([tl, data]) => {
        normalized[tl] = data ? { ...data, ...normalizeSection6Data(data) } : data;
      });
      return normalized;
    }
    return buildTimelineState();
  });
  const [hodInboxByTimeline, setHodInboxByTimeline] = useState(() =>
    // HOD reads the shared inbox that Faculty submissions write into.
    loadInboxFromStorage()
  );

  // Appraisal records fetched from MongoDB Atlas.
  const [appraisals, setAppraisals] = useState([]);
  const [printRecordState, setPrintRecordState] = useState(null);

  const handlePrintDocument = useCallback((targetData) => {
    setPrintRecordState(targetData);
    setTimeout(() => {
      window.print();
    }, 150);
  }, []);

  const isSameUser = useCallback((rowEmail, userObj, rowName) => {
    if (!userObj) return false;
    if (!rowEmail && !rowName) return true;
    
    const target = String(rowEmail || '').toLowerCase().trim();
    const targetName = String(rowName || '').toLowerCase().trim();
    const userName = String(userObj.name || '').toLowerCase().trim();

    const isPersonalUser =
      !/^hod[a-z]{2,6}@tce\.edu$/i.test(String(userObj.email || '').toLowerCase().trim()) &&
      !['HOD', 'IQAC', 'Principal', 'Registrar'].includes(userObj.role);
    const aliases = [
      userObj.email,
      userObj.personalEmail,
      ...(isPersonalUser ? [] : [userObj.hodEmail]),
      userObj.facultyEmail,
      ...(userObj.alternateEmails || [])
    ]
      .filter(Boolean)
      .map(e => String(e).toLowerCase().trim())
      .filter(e => !isPersonalUser || (!/^hod[a-z]{2,6}@tce\.edu$/i.test(e) && !/iqac/i.test(e)));



    if (target && aliases.some(alias => alias === target || target.includes(alias) || alias.includes(target))) {
      return true;
    }

    // Prefix match for personal vs institutional email (e.g. abiramiam77@gmail.com vs abiramiam@tce.edu)
    if (target) {
      const targetUser = target.split('@')[0].replace(/[0-9]+$/, '');
      if (targetUser.length >= 4) {
        if (aliases.some(alias => {
          const aliasUser = alias.split('@')[0].replace(/[0-9]+$/, '');
          return aliasUser.length >= 4 && (aliasUser === targetUser || aliasUser.startsWith(targetUser) || targetUser.startsWith(aliasUser));
        })) {
          return true;
        }
      }
    }

    if (targetName && userName && (targetName === userName || targetName.includes(userName) || userName.includes(targetName))) {
      return true;
    }

    return false;
  }, []);

  const activeTimelineRecord = useMemo(() => {
    return appraisals.find((a) => {
      const match = isSameUser(a.email || a.facultyEmail, user);
      if (!match || a.timeline !== selectedTimeline) return false;
      if (isMasterUser) {
        const recordDept = (a.department || '').toUpperCase();
        if (masterAppraisalMode === 'ARCH') {
          return recordDept === 'ARCH';
        } else {
          return recordDept !== 'ARCH';
        }
      }
      return true;
    });
  }, [appraisals, user, selectedTimeline, isSameUser, isMasterUser, masterAppraisalMode]);

  const isCurrentUserAided = useMemo(() => {
    if (isMasterUser) return masterAppraisalMode === 'AIDED';
    if (isReviewMode) return false;
    return isNonMarkableAppraisal(activeTimelineRecord, user);
  }, [isMasterUser, masterAppraisalMode, isReviewMode, user, activeTimelineRecord]);

  const [formFreezeState, setFormFreezeState] = useState({
    loaded: false,
    frozen: false,
    editable: true,
    editableUntil: null,
    editableUntilFormatted: null,
    message: '',
    changedBy: null,
    changedAt: null,
    canManageFreeze: false,
    academicWindow: null,
  });
  const formFreezeRef = useRef(formFreezeState);
  useEffect(() => {
    formFreezeRef.current = formFreezeState;
  }, [formFreezeState]);

  const [showFreezeConfirmModal, setShowFreezeConfirmModal] = useState(false);
  const [showUnfreezeModal, setShowUnfreezeModal] = useState(false);
  const [unfreezeSelectedDate, setUnfreezeSelectedDate] = useState('');
  const [unfreezeCalendarMonthIdx, setUnfreezeCalendarMonthIdx] = useState(0);
  const [isFreezeActionSubmitting, setIsFreezeActionSubmitting] = useState(false);
  const [freezeActionError, setFreezeActionError] = useState('');

  const fetchFormFreezeState = useCallback(async () => {
    const activeToken = getAuthToken() || user?.token;
    if (!activeToken) return null;
    try {
      const resp = await axios.get(
        `${API_BASE_URL}/form-freeze?timeline=${encodeURIComponent(selectedTimeline || '')}&_ts=${Date.now()}`,
        {
          withCredentials: true,
          headers: { Authorization: `Bearer ${activeToken}`, 'Cache-Control': 'no-cache' },
        }
      );
      if (resp?.data && typeof resp.data.frozen === 'boolean') {
        const nextState = {
          loaded: true,
          frozen: Boolean(resp.data.frozen),
          editable: !resp.data.frozen,
          editableUntil: resp.data.editableUntil || null,
          editableUntilFormatted: resp.data.editableUntilFormatted || null,
          message: resp.data.message || '',
          changedBy: resp.data.changedBy || null,
          changedAt: resp.data.changedAt || null,
          canManageFreeze: Boolean(resp.data.canManageFreeze),
          academicWindow: resp.data.academicWindow || null,
        };
        formFreezeRef.current = nextState;
        setFormFreezeState(nextState);
        return nextState;
      }
    } catch (err) {
      console.warn('Form freeze state check failed:', err?.message);
    }
    return null;
  }, [user?.token, selectedTimeline]);

  // Poll freeze state on page load, every 60 seconds, and on tab visibility restore
  useEffect(() => {
    if (!user) return;
    fetchFormFreezeState();
    const pollTimer = setInterval(() => {
      fetchFormFreezeState();
    }, 60000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        fetchFormFreezeState();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [user, fetchFormFreezeState]);

  const [canViewAidedMarks, setCanViewAidedMarks] = useState(false);

  useEffect(() => {
    if (!user) {
      setCanViewAidedMarks(false);
      return;
    }
    const activeToken = getAuthToken() || user?.token;
    if (!activeToken) {
      setCanViewAidedMarks(false);
      return;
    }
    let cancelled = false;
    axios
      .get(`${API_BASE_URL}/aided-marks/access?_ts=${Date.now()}`, {
        withCredentials: true,
        headers: { Authorization: `Bearer ${activeToken}`, 'Cache-Control': 'no-cache' },
      })
      .then((resp) => {
        if (!cancelled) {
          setCanViewAidedMarks(Boolean(resp?.data?.canViewAidedMarks));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCanViewAidedMarks(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const formatIsoToDdMonYyyy = useCallback((isoStr) => {
    if (!isoStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoStr)) return '';
    const [y, m, d] = isoStr.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${String(d).padStart(2, '0')} ${months[m - 1] || ''} ${y}`;
  }, []);

  const unfreezeAcademicBounds = useMemo(() => {
    const win = formFreezeState.academicWindow;
    if (win && win.minDate && win.maxDate && win.todayIso) {
      return win;
    }
    const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const yr = istNow.getUTCFullYear();
    const mo = istNow.getUTCMonth() + 1;
    const dy = istNow.getUTCDate();
    const todayIso = `${yr}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`;
    const startYear = mo >= 7 ? yr : yr - 1;
    return {
      academicYear: `${startYear}-${startYear + 1}`,
      startYear,
      endYear: startYear + 1,
      minDate: `${startYear}-07-01`,
      maxDate: `${startYear + 1}-06-30`,
      todayIso,
    };
  }, [formFreezeState.academicWindow]);

  const unfreezeAcademicMonths = useMemo(() => {
    const sYear = Number(unfreezeAcademicBounds.startYear);
    const monthNames = ['July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March', 'April', 'May', 'June'];
    return monthNames.map((name, idx) => {
      const mNum = idx < 6 ? 7 + idx : idx - 5;
      const yNum = idx < 6 ? sYear : sYear + 1;
      return { idx, name, month: mNum, year: yNum, label: `${name} ${yNum}` };
    });
  }, [unfreezeAcademicBounds.startYear]);

  const handleOpenUnfreezePicker = useCallback(() => {
    setFreezeActionError('');
    const today = unfreezeAcademicBounds.todayIso;
    let initialIso = today;
    if (formFreezeState.editableUntil) {
      const istUntil = new Date(new Date(formFreezeState.editableUntil).getTime() + 5.5 * 60 * 60 * 1000);
      const candidate = `${istUntil.getUTCFullYear()}-${String(istUntil.getUTCMonth() + 1).padStart(2, '0')}-${String(istUntil.getUTCDate()).padStart(2, '0')}`;
      if (candidate >= today && candidate >= unfreezeAcademicBounds.minDate && candidate <= unfreezeAcademicBounds.maxDate) {
        initialIso = candidate;
      }
    }
    if (initialIso < unfreezeAcademicBounds.minDate) initialIso = unfreezeAcademicBounds.minDate;
    if (initialIso > unfreezeAcademicBounds.maxDate) initialIso = unfreezeAcademicBounds.maxDate;
    setUnfreezeSelectedDate(initialIso);
    const [iy, im] = initialIso.split('-').map(Number);
    const matchedIdx = unfreezeAcademicMonths.findIndex((m) => m.year === iy && m.month === im);
    setUnfreezeCalendarMonthIdx(matchedIdx >= 0 ? matchedIdx : 0);
    setShowUnfreezeModal(true);
  }, [unfreezeAcademicBounds, formFreezeState.editableUntil, unfreezeAcademicMonths]);

  const handleConfirmFreezeForm = useCallback(async () => {
    const activeToken = getAuthToken() || user?.token;
    if (!activeToken || isFreezeActionSubmitting) return;
    setIsFreezeActionSubmitting(true);
    setFreezeActionError('');
    try {
      await axios.post(
        `${API_BASE_URL}/form-freeze/freeze`,
        { timeline: selectedTimeline },
        {
          withCredentials: true,
          headers: { Authorization: `Bearer ${activeToken}` },
        }
      );
      await fetchFormFreezeState();
      setShowFreezeConfirmModal(false);
    } catch (err) {
      setFreezeActionError(err?.response?.data?.message || err?.message || 'Failed to freeze form.');
    } finally {
      setIsFreezeActionSubmitting(false);
    }
  }, [user?.token, isFreezeActionSubmitting, selectedTimeline, fetchFormFreezeState]);

  const handleConfirmUnfreezeForm = useCallback(async () => {
    const activeToken = getAuthToken() || user?.token;
    if (!activeToken || !unfreezeSelectedDate || isFreezeActionSubmitting) return;
    setIsFreezeActionSubmitting(true);
    setFreezeActionError('');
    try {
      await axios.post(
        `${API_BASE_URL}/form-freeze/unfreeze`,
        { date: unfreezeSelectedDate, timeline: selectedTimeline },
        {
          withCredentials: true,
          headers: { Authorization: `Bearer ${activeToken}` },
        }
      );
      await fetchFormFreezeState();
      setShowUnfreezeModal(false);
    } catch (err) {
      setFreezeActionError(err?.response?.data?.message || err?.message || 'Failed to unfreeze form.');
    } finally {
      setIsFreezeActionSubmitting(false);
    }
  }, [user?.token, unfreezeSelectedDate, isFreezeActionSubmitting, selectedTimeline, fetchFormFreezeState]);

  const isFormFrozenForFaculty = !isReviewMode && Boolean(formFreezeState.frozen);

  const isEditable = useMemo(() => {
    if (isReviewMode) return false;
    if (isFormFrozenForFaculty) return false;
    if (!activeTimelineRecord) return true;
    const status = (activeTimelineRecord.appraisalStatus || '').toUpperCase().trim();
    return status === 'DRAFT' || status === 'NOT APPROVED' || status === 'FIX NEEDED' || status === 'REJECTED' || status === 'NOT SUBMITTED' || !status;
  }, [activeTimelineRecord, isReviewMode, isFormFrozenForFaculty]);

  // Workspace persistence effect - debounced by 500ms so it never freezes the main thread on keystrokes
  React.useEffect(() => {
    const timer = setTimeout(() => {
      onWorkspaceSave?.(workspaceByTimeline);
    }, 500);
    return () => clearTimeout(timer);
  }, [workspaceByTimeline, onWorkspaceSave]);

  const draftUserKey = useMemo(() => {
    const baseEmail = (user?.email || user?.personalEmail || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '_');
    if (!baseEmail) return '';
    const deptKey = (activeDept || user?.department || inferDepartmentFromEmail(user?.email || user?.personalEmail || '') || 'CSE').toUpperCase().trim();
    return `${baseEmail}_${deptKey}`;
  }, [user, activeDept]);

  // Created academic years for faculty role: includes 2025-2026 always, plus any year created/persisted by user
  const createdTimelines = useMemo(() => {
    const list = new Set(['2025-2026']);
    // 1. From workspace
    Object.keys(workspaceByTimeline || {}).forEach((tl) => {
      if (typeof tl === 'string' && tl.trim()) list.add(tl.trim());
    });
    // 2. From database appraisal records for this user (or department records for reviewers)
    if (Array.isArray(appraisals)) {
      appraisals.forEach((r) => {
        if (r?.timeline && (isReviewMode || isSameUser(r.email || r.facultyEmail, user))) {
          list.add(String(r.timeline).trim());
        }
      });
    }
    // 3. From localStorage drafts
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const prefix = draftUserKey ? `draft_${draftUserKey}_` : 'draft_';
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (key && key.startsWith(prefix)) {
            const tl = key.slice(prefix.length).trim();
            if (tl) list.add(tl);
          }
        }
      } catch (e) {
        // ignore
      }
    }
    // Filter to only 2025-2026 and valid started academic years
    const now = new Date();
    const valid = Array.from(list).filter((tl) => {
      if (tl === '2025-2026') return true;
      const match = String(tl).match(/^(\d{4})-(\d{4})$/);
      if (!match) return false;
      const s = parseInt(match[1], 10);
      if (s < FIRST_ACADEMIC_YEAR) return false;
      const startOfCycle = new Date(s, 6, 1);
      return now >= startOfCycle;
    });
    return valid.sort();
  }, [workspaceByTimeline, appraisals, user, isSameUser, draftUserKey, isReviewMode]);

  const hydratedTimelinesRef = useRef(new Set());
  const hasUserEditedRef = useRef(new Set());
  const [isInitialCloudSynced, setIsInitialCloudSynced] = useState(false);

  // Reset session edit & hydration trackers when user switches
  useEffect(() => {
    hydratedTimelinesRef.current.clear();
    hasUserEditedRef.current.clear();
    setIsInitialCloudSynced(false);
  }, [user?.email, user?.personalEmail]);

  // Safety fallback for initial cloud sync in case user is offline or network is sluggish
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsInitialCloudSynced(true);
    }, 2000);
    return () => clearTimeout(timer);
  }, []);

  const saveLocalDraft = useCallback((nextFormDataState) => {
    // Never write empty/unhydrated states to localStorage on initial mount
    if (!hydratedTimelinesRef.current.has(selectedTimeline)) return;
    if (draftUserKey && selectedTimeline && nextFormDataState) {
      try {
        const stamped = { ...nextFormDataState, _savedAt: Date.now() };
        localStorage.setItem(`draft_${draftUserKey}_${selectedTimeline}`, JSON.stringify(stamped));
      } catch (e) {
        console.warn("Failed to write local draft to localStorage:", e);
      }
    }
  }, [draftUserKey, selectedTimeline]);

  // Helper to save in-progress draft directly to MongoDB Atlas cloud database (enabling cross-device sync from college PC to home laptop)
  const saveDraftToCloud = useCallback(async (isAuto = false, isUnloading = false) => {
    const recordStatus = (activeTimelineRecord?.appraisalStatus || '').toUpperCase().trim();
    const isLockedOrSubmitted = ['PENDING', 'SUBMITTED', 'PENDING REVIEW', 'APPROVED', 'HOD APPROVED', 'IQAC APPROVED', 'RATIFIED', 'ENDORSED', 'PRINCIPAL APPROVED'].includes(recordStatus);
    if (!user || !selectedTimeline || isPrincipal || isRegistrar || formFreezeRef.current?.frozen || !isEditable || isLockedOrSubmitted) return;
    const activeToken = getAuthToken() || user?.token;
    if (!activeToken) return;

    const currentDraft = workspaceByTimeline[selectedTimeline];
    if (!currentDraft) return;
    if (isAuto && !hasSectionEntries(currentDraft)) return;

    try {
      const submissionEmail = (user?.email || user?.personalEmail || '').toLowerCase().trim();
      const targetDeptToSubmit = isMasterUser ? (masterAppraisalMode === 'AIDED' ? 'GENERAL' : masterAppraisalMode) : (user?.department || inferDepartmentFromEmail(user?.email || user?.personalEmail || '') || 'CSE');
      const effScores = computeEffectiveScores(currentDraft, activeTimelineRecord?.hodSubsectionScores || {}, activeDept);

      const cleanedSection1Data = {
        coursesHandled: cleanDraftArray(currentDraft.coursesHandled),
        courseFiles: cleanDraftArray(currentDraft.courseFiles),
        coursesDesigned: cleanDraftArray(currentDraft.coursesDesigned),
        valueAdded: cleanDraftArray(currentDraft.valueAdded),
        innovativeMethods: cleanDraftArray(currentDraft.innovativeMethods),
        studioPedagogy: cleanDraftArray(currentDraft.studioPedagogy),
        educationalTours: cleanDraftArray(currentDraft.educationalTours),
        academicCollaborations: cleanDraftArray(currentDraft.academicCollaborations),
        mentoring: Array.isArray(currentDraft.mentoring) ? cleanDraftArray(currentDraft.mentoring) : (currentDraft.mentoring || {}),
        certifications: cleanDraftArray(currentDraft.certifications),
        studentFeedback: cleanDraftArray(currentDraft.studentFeedback),
        resultAnalysis: cleanDraftArray(currentDraft.resultAnalysis),
        coAttainment: cleanDraftArray(currentDraft.coAttainment),
      };

      const cleanedSection2Data = {
        journalPapers: cleanDraftArray(currentDraft.journalPapers),
        citationsReceived: currentDraft.citationsReceived || {},
        q1Citations: currentDraft.q1Citations || {},
        bookPublications: cleanDraftArray(currentDraft.bookPublications),
        conferencePapers: cleanDraftArray(currentDraft.conferencePapers),
        researchCollaborations: cleanDraftArray(currentDraft.researchCollaborations),
        phdRegistered: cleanDraftArray(currentDraft.phdRegistered),
        phdAwarded: cleanDraftArray(currentDraft.phdAwarded),
        creativeScholarship: cleanDraftArray(currentDraft.creativeScholarship),
      };

      const cleanedSection3Data = {
        patentsPublished: cleanDraftArray(currentDraft.patentsPublished),
        patentsGranted: cleanDraftArray(currentDraft.patentsGranted),
        transferOfTechnology: cleanDraftArray(currentDraft.transferOfTechnology),
        prototypesDeveloped: cleanDraftArray(currentDraft.prototypesDeveloped),
        hackathonPrizes: cleanDraftArray(currentDraft.hackathonPrizes),
        designPatents: cleanDraftArray(currentDraft.designPatents),
      };

      const cleanedSection4Data = {
        researchProjects: cleanDraftArray(currentDraft.researchProjects).map(r => ({
          ...r,
          completedDate: r.status === 'Completed' ? (r.completedDate || '') : ''
        })),
        consultancyProjects: cleanDraftArray(currentDraft.consultancyProjects),
      };

      const cleanedSection5Data = {
        internationalEngagement: cleanDraftArray(currentDraft.internationalEngagement),
        visitingPositions: cleanDraftArray(currentDraft.visitingPositions).map(r => ({
          ...r,
          duration: (r.fromDate && r.toDate) ? calculateInclusiveDays(r.fromDate, r.toDate) : (r.duration || '')
        })),
        foreignFaculty: cleanDraftArray(currentDraft.foreignFaculty),
        reputationSurvey: cleanDraftArray(currentDraft.reputationSurvey).map(r => ({
          ...r,
          startDate: r.date || r.startDate || '',
          evidenceSubmitted: r.evidenceSubmitted || 'Yes',
          submitted: r.submitted || r.evidenceSubmitted || 'Yes'
        })),
        nirfSurvey: cleanDraftArray(currentDraft.nirfSurvey).map(r => ({
          ...r,
          startDate: r.date || r.startDate || '',
          evidenceSubmitted: r.evidenceSubmitted || 'Yes',
          submitted: r.submitted || r.evidenceSubmitted || 'Yes'
        })),
        internationalDesignStudio: cleanDraftArray(currentDraft.internationalDesignStudio),
      };

      const cleanedSection6Data = {
        fdpAttended: cleanDraftArray(currentDraft.fdpAttended),
        programsOrganized: cleanDraftArray(currentDraft.programsOrganized),
        resourcePerson: cleanDraftArray(currentDraft.resourcePerson),
        professionalMembership: cleanDraftArray(currentDraft.professionalMembership).map(r => ({
          ...r,
          status: r.status || 'Active'
        })),
        editorialBoard: cleanDraftArray(currentDraft.editorialBoard).map(r => ({
          ...r,
          isTillDate: Boolean(r.isTillDate),
          toDate: Boolean(r.isTillDate) ? '' : (r.toDate || ''),
          period: (r.fromDate || (Boolean(r.isTillDate) ? '' : r.toDate) || Boolean(r.isTillDate))
            ? (Boolean(r.isTillDate) ? `${r.fromDate || ''} to Present` : (r.fromDate && r.toDate ? `${r.fromDate} to ${r.toDate}` : (r.fromDate || '')))
            : (r.period || '')
        })),
        moocDeveloped: cleanDraftArray(currentDraft.moocDeveloped).map(r => {
          const intFilled = r.internalStudents !== undefined && r.internalStudents !== '';
          const extFilled = r.externalStudents !== undefined && r.externalStudents !== '';
          return {
            ...r,
            totalStudents: (intFilled || extFilled)
              ? String((Number(r.internalStudents) || 0) + (Number(r.externalStudents) || 0))
              : (r.totalStudents || ''),
            takersCount: (intFilled || extFilled)
              ? `Internal: ${r.internalStudents || 0}, External: ${r.externalStudents || 0}`
              : (r.takersCount || '')
          };
        }),
      };

      const cleanedSection7Data = {
        partialDelivery: cleanDraftArray(currentDraft.partialDelivery),
        industrialVisits: cleanDraftArray(currentDraft.industrialVisits),
        facultyInternships: cleanDraftArray(currentDraft.facultyInternships),
        employerEngagement: cleanDraftArray(currentDraft.employerEngagement),
      };

      const cleanedSection8Data = {
        projectPublications: cleanDraftArray(currentDraft.projectPublications),
        hackathonMentoring: cleanDraftArray(currentDraft.hackathonMentoring),
        startupSupport: cleanDraftArray(currentDraft.startupSupport),
        studentExhibitions: cleanDraftArray(currentDraft.studentExhibitions),
      };

      const cleanedSection9Data = {
        deptActivities: cleanDraftArray(currentDraft.deptActivities),
        collegeActivities: cleanDraftArray(currentDraft.collegeActivities),
        adminResponsibilities: cleanDraftArray(currentDraft.adminResponsibilities),
      };

      const payload = {
        timeline: selectedTimeline,
        facultyName: user?.name || "Faculty Member",
        email: submissionEmail,
        department: targetDeptToSubmit,
        convertedScore: effScores.grandTotal || 0,
        appraisalStatus: 'Draft',
        hodSubsectionScores: activeTimelineRecord?.hodSubsectionScores || {},
        subsectionRemarks: activeTimelineRecord?.subsectionRemarks || {},
        section1Data: cleanedSection1Data,
        section2Data: cleanedSection2Data,
        section3Data: cleanedSection3Data,
        section4Data: cleanedSection4Data,
        section5Data: cleanedSection5Data,
        section6Data: cleanedSection6Data,
        section7Data: cleanedSection7Data,
        section8Data: cleanedSection8Data,
        section9Data: cleanedSection9Data,
      };

      if (isUnloading) {
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const beaconUrl = `${API_BASE_URL}/appraisals?token=${encodeURIComponent(activeToken)}`;
        let beaconSent = false;
        if (navigator.sendBeacon) {
          try {
            beaconSent = navigator.sendBeacon(beaconUrl, blob);
          } catch {
            beaconSent = false;
          }
        }
        if (!beaconSent) {
          fetch(beaconUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
            body: JSON.stringify(payload),
            keepalive: true,
          }).catch(() => {});
        }
        return;
      }

      setCloudSyncState('saving');
      const response = await axios.post(
        `${API_BASE_URL}/appraisals`,
        payload,
        {
          withCredentials: true,
          headers: { Authorization: `Bearer ${activeToken}` },
        }
      );

      setCloudSyncState('saved');
      setLastCloudSyncTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

      // Immediately keep activeTimelineRecord in sync with cloud (only on manual save to avoid typing glitch loops)
      if (!isAuto && response.data && response.data.data) {
        const savedDoc = response.data.data;
        setAppraisals((prevAppraisals) => {
          const cleanId = String(savedDoc._id || savedDoc.id || '');
          const filtered = (prevAppraisals || []).filter(
            (a) => String(a._id || a.id || '') !== cleanId && !(isSameUser(a.email || a.facultyEmail, user) && a.timeline === selectedTimeline)
          );
          return [savedDoc, ...filtered];
        });
      }

      return response.data?.data || true;
    } catch (err) {
      if (err?.response?.status === 423) {
        const lockedMsg = err?.response?.data?.message || 'Appraisal form is locked by the administration.';
        setFormFreezeState((prev) => {
          const next = { ...prev, loaded: true, frozen: true, editable: false, message: lockedMsg };
          formFreezeRef.current = next;
          return next;
        });
      }
      console.error("Cloud draft sync failed:", err.message);
      setCloudSyncState('error');
      throw err;
    }
  }, [user, selectedTimeline, workspaceByTimeline, isMasterUser, masterAppraisalMode, activeTimelineRecord, activeDept, isSameUser, isPrincipal, isRegistrar, isEditable]);

  // Handler for explicit, manual "Save Draft" action across general & architecture appraisals
  const handleManualSaveDraft = useCallback(async () => {
    if (isPrincipal || isRegistrar) return;
    if (isManualSaving || isSubmitting) return;
    setIsManualSaving(true);
    setManualSaveToast(null);

    // Write to local cache first so localStorage stays in lockstep
    const currentDraft = workspaceByTimeline[selectedTimeline];
    if (currentDraft) {
      saveLocalDraft(currentDraft);
    }
    if (onWorkspaceSave) {
      onWorkspaceSave(workspaceByTimeline);
    }

    try {
      const latestFreeze = await fetchFormFreezeState();
      if (latestFreeze?.frozen || formFreezeRef.current?.frozen) {
        setManualSaveToast({
          type: 'error',
          message: latestFreeze?.message || 'Appraisal form is locked by the administration.',
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        return;
      }

      await saveDraftToCloud(false, false);
      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setJustSavedDraft(true);
      setTimeout(() => setJustSavedDraft(false), 3000);
      setManualSaveToast({
        type: 'success',
        message: `Draft successfully saved to cloud database at ${timeStr}. You can now safely switch devices or log out!`,
        time: timeStr,
      });
    } catch (err) {
      console.error("Manual save draft failed:", err);
      const isLocked423 = err?.response?.status === 423;
      const errMsg = err?.response?.data?.message || err?.message || 'Network error';
      setManualSaveToast({
        type: 'error',
        message: isLocked423
          ? (err?.response?.data?.message || 'Appraisal form is locked by the administration.')
          : `Failed to save draft: ${errMsg}. Please check your internet connection and retry.`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
    } finally {
      setIsManualSaving(false);
    }
  }, [isManualSaving, isSubmitting, workspaceByTimeline, selectedTimeline, saveLocalDraft, onWorkspaceSave, saveDraftToCloud, isPrincipal, isRegistrar, fetchFormFreezeState]);

  // Check for local or cloud draft on timeline switch / mount (prevents typing overwrites & synchronizes cloud drafts across devices)
  useEffect(() => {
    if (!selectedTimeline) return;
    if (!isInitialCloudSynced) return;

    // If the user has already actively edited this timeline in this session, do not clobber their in-progress typing!
    if (hasUserEditedRef.current.has(selectedTimeline)) return;

    const savedDraft = draftUserKey ? localStorage.getItem(`draft_${draftUserKey}_${selectedTimeline}`) : null;
    let localData = null;
    if (savedDraft) {
      try {
        localData = JSON.parse(savedDraft);
      } catch (error) {
        console.error("Failed to parse local draft:", error);
      }
    }

    const cloudData = activeTimelineRecord ? flattenAppraisalRecord(activeTimelineRecord) : null;
    const hasLocal = Boolean(localData && hasSectionEntries(localData));
    const hasCloud = Boolean(cloudData && (hasSectionEntries(cloudData) || activeTimelineRecord?._id || activeTimelineRecord?.id));

    // If already hydrated and no newer cloud record has arrived, skip
    if (hydratedTimelinesRef.current.has(selectedTimeline) && !hasCloud) return;

    const isCloudSubmitted = activeTimelineRecord && !['DRAFT', ''].includes(String(activeTimelineRecord.appraisalStatus || '').toUpperCase().trim());
    let finalData = null;
    if ((isCloudSubmitted || formFreezeState.frozen) && hasCloud) {
      // Cloud is authoritative for submitted/locked/frozen appraisals (keep localStorage draft untouched)
      finalData = cloudData;
    } else if (hasLocal && hasCloud) {
      // For in-progress drafts, merge cloud and local drafts so no work from either device is ever lost!
      const cloudTime = activeTimelineRecord?.updatedAt ? new Date(activeTimelineRecord.updatedAt).getTime() : 0;
      const localTime = Number(localData?._savedAt) || 0;
      if (localTime > cloudTime) {
        finalData = mergeSectionState(cloudData, localData);
      } else {
        finalData = mergeSectionState(localData, cloudData);
      }
      if (draftUserKey && selectedTimeline) {
        try {
          localStorage.setItem(`draft_${draftUserKey}_${selectedTimeline}`, JSON.stringify({ ...finalData, _savedAt: Math.max(cloudTime, localTime) }));
        } catch (e) {}
      }
    } else if (hasCloud) {
      finalData = cloudData;
      if (draftUserKey && selectedTimeline) {
        try {
          const cloudTime = activeTimelineRecord?.updatedAt ? new Date(activeTimelineRecord.updatedAt).getTime() : Date.now();
          localStorage.setItem(`draft_${draftUserKey}_${selectedTimeline}`, JSON.stringify({ ...cloudData, _savedAt: cloudTime }));
        } catch (e) {}
      }
    } else if (hasLocal) {
      finalData = localData;
    } else {
      finalData = createEmptySectionState();
    }

    finalData = { ...finalData, ...normalizeSection6Data(finalData) };
    hydratedTimelinesRef.current.add(selectedTimeline);
    setWorkspaceByTimeline((prev) => ({
      ...prev,
      [selectedTimeline]: finalData,
    }));
  }, [selectedTimeline, draftUserKey, activeTimelineRecord, isInitialCloudSynced]);

  // Auto-save local draft to localStorage whenever workspace data changes (debounced by 350ms so typing never stutters)
  useEffect(() => {
    if (!draftUserKey || !selectedTimeline) return;
    const currentData = workspaceByTimeline[selectedTimeline];
    if (!currentData) return;

    const timer = setTimeout(() => {
      saveLocalDraft(currentData);
    }, 350);

    return () => clearTimeout(timer);
  }, [workspaceByTimeline, draftUserKey, selectedTimeline, saveLocalDraft]);

  // Fully automated background cloud draft sync with retry on network disruption (4s debounce so typing is uninterrupted)
  useEffect(() => {
    const recordStatus = (activeTimelineRecord?.appraisalStatus || '').toUpperCase().trim();
    const isLockedOrSubmitted = ['PENDING', 'SUBMITTED', 'PENDING REVIEW', 'APPROVED', 'HOD APPROVED', 'IQAC APPROVED', 'RATIFIED', 'ENDORSED', 'PRINCIPAL APPROVED'].includes(recordStatus);
    if (!user || !selectedTimeline || isReviewMode || isPrincipal || isRegistrar || !isEditable || isLockedOrSubmitted) return;
    const currentData = workspaceByTimeline[selectedTimeline];
    if (!currentData) return;
    if (!hasSectionEntries(currentData)) return;

    let retryTimeout = null;
    let isCancelled = false;

    const executeSave = async (retryCount = 0) => {
      try {
        await saveDraftToCloud(true, false);
      } catch (err) {
        if (err?.response?.status === 423) return;
        if (!isCancelled && retryCount < 3) {
          const nextRetry = (retryCount + 1) * 2000;
          console.warn(`⏳ Auto-save network hiccup, retrying in ${nextRetry}ms (attempt ${retryCount + 1}/3)...`);
          retryTimeout = setTimeout(() => executeSave(retryCount + 1), nextRetry);
        }
      }
    };

    const timer = setTimeout(() => {
      executeSave(0);
    }, 4000);

    const handleUnload = () => {
      if (isLockedOrSubmitted) return;
      saveDraftToCloud(true, true);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleUnload();
      }
    };

    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
      if (retryTimeout) clearTimeout(retryTimeout);
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [workspaceByTimeline, selectedTimeline, user, isReviewMode, isPrincipal, isRegistrar, activeTimelineRecord, saveDraftToCloud, isEditable]);

  // ── PERIODIC SAFETY NET SYNC (60s interval) ──
  // Guarantees data reaches the cloud even if the debounced change-based auto-save was
  // skipped (e.g. user stopped typing exactly before the 4s window, or closed laptop lid).
  useEffect(() => {
    const recordStatus = (activeTimelineRecord?.appraisalStatus || '').toUpperCase().trim();
    const isLockedOrSubmitted = ['PENDING', 'SUBMITTED', 'PENDING REVIEW', 'APPROVED', 'HOD APPROVED', 'IQAC APPROVED', 'RATIFIED', 'ENDORSED', 'PRINCIPAL APPROVED'].includes(recordStatus);
    if (!user || !selectedTimeline || isReviewMode || isPrincipal || isRegistrar || !isEditable || isLockedOrSubmitted) return;

    const intervalId = setInterval(async () => {
      const currentData = workspaceByTimeline[selectedTimeline];
      if (!currentData || !hasSectionEntries(currentData)) return;
      try {
        await saveDraftToCloud(true, false);
      } catch (err) {
        console.warn('⏳ Periodic safety sync failed, will retry next cycle:', err.message);
      }
    }, 60000); // Every 60 seconds

    // Also sync immediately when the tab regains focus (user returns from another tab/app)
    const handleFocusSync = async () => {
      const currentData = workspaceByTimeline[selectedTimeline];
      if (!currentData || !hasSectionEntries(currentData)) return;
      try {
        await saveDraftToCloud(true, false);
      } catch (err) {
        console.warn('⏳ Focus-restore sync failed:', err.message);
      }
    };
    window.addEventListener('focus', handleFocusSync);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', handleFocusSync);
    };
  }, [user, selectedTimeline, isReviewMode, isPrincipal, isRegistrar, activeTimelineRecord, isEditable, workspaceByTimeline, saveDraftToCloud]);

  // ── INACTIVITY / SESSION TIMEOUT WATCHDOG (15-Minute Idle Threshold) ──
  // Automatically logs out inactive faculty/staff sessions after 15 minutes of inactivity.
  // Displays a 2-minute countdown warning at the 13-minute mark, and executes an emergency
  // auto-save of current draft changes before cleanly concluding the session.
  const [showInactivityWarning, setShowInactivityWarning] = useState(false);
  const [inactivitySecondsRemaining, setInactivitySecondsRemaining] = useState(120);
  const lastActivityRef = useRef(Date.now());
  const isLoggingOutRef = useRef(false);

  const resetActivityTimer = useCallback(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
    } catch (e) {}
    setShowInactivityWarning(false);
  }, []);

  const handleInactivityTimeout = useCallback(async () => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    console.warn("⏳ 15 minutes of inactivity reached. Executing auto-save and signing out...");

    try {
      // Emergency background cloud draft sync before session cleanup
      if (typeof saveDraftToCloud === 'function') {
        await saveDraftToCloud(true, true);
      }
    } catch (err) {
      console.error("Draft save on inactivity timeout:", err);
    }

    try {
      localStorage.removeItem(ACTIVITY_STORAGE_KEY);
    } catch (e) {}

    onSignOut(true);
  }, [saveDraftToCloud, onSignOut]);

  useEffect(() => {
    if (!user) return;

    const initialNow = Date.now();
    lastActivityRef.current = initialNow;
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, String(initialNow));
    } catch (e) {}

    let lastThrottle = Date.now();
    const handleUserInteraction = () => {
      const now = Date.now();
      // Throttle event handlers to update at most once every 1.5 seconds
      if (now - lastThrottle > 1500) {
        lastThrottle = now;
        lastActivityRef.current = now;
        try {
          localStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
        } catch (e) {}
        if (showInactivityWarning) {
          setShowInactivityWarning(false);
        }
      }
    };

    const trackedEvents = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
    trackedEvents.forEach((evt) => {
      window.addEventListener(evt, handleUserInteraction, { passive: true });
    });

    // Cross-tab activity synchronization
    const handleStorageChange = (e) => {
      if (e.key === ACTIVITY_STORAGE_KEY && e.newValue) {
        const remoteTime = Number(e.newValue);
        if (remoteTime > lastActivityRef.current) {
          lastActivityRef.current = remoteTime;
          if (showInactivityWarning) {
            setShowInactivityWarning(false);
          }
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);

    // Watchdog timer running every second to calculate elapsed idle time
    const watchdogInterval = setInterval(() => {
      if (isLoggingOutRef.current) return;

      let effectiveLastActivity = lastActivityRef.current;
      try {
        const storedTime = Number(localStorage.getItem(ACTIVITY_STORAGE_KEY));
        if (storedTime && storedTime > effectiveLastActivity) {
          effectiveLastActivity = storedTime;
          lastActivityRef.current = storedTime;
        }
      } catch (e) {}

      const idleDuration = Date.now() - effectiveLastActivity;

      if (idleDuration >= INACTIVITY_TIMEOUT_MS) {
        clearInterval(watchdogInterval);
        handleInactivityTimeout();
      } else if (idleDuration >= (INACTIVITY_TIMEOUT_MS - INACTIVITY_WARNING_MS)) {
        const remainingMs = INACTIVITY_TIMEOUT_MS - idleDuration;
        const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
        setInactivitySecondsRemaining(remainingSec);
        setShowInactivityWarning(true);
      } else {
        if (showInactivityWarning) {
          setShowInactivityWarning(false);
        }
      }
    }, 1000);

    return () => {
      trackedEvents.forEach((evt) => {
        window.removeEventListener(evt, handleUserInteraction);
      });
      window.removeEventListener('storage', handleStorageChange);
      clearInterval(watchdogInterval);
    };
  }, [user, showInactivityWarning, handleInactivityTimeout]);

  // ── LIVE SINGLE-WINDOW SESSION WATCHDOG ──
  // Regularly checks that this session has not been superseded by a login on another device.
  useEffect(() => {
    const activeToken = user?.token || getAuthToken();
    if (!activeToken) return;

    let isDisposed = false;

    const checkLiveSession = async () => {
      try {
        await axios.get(`${API_BASE_URL}/auth/heartbeat`, {
          headers: { Authorization: `Bearer ${activeToken}` },
          withCredentials: true
        });
      } catch (err) {
        if (!isDisposed && axios.isAxiosError(err)) {
          if (err.response?.status === 401 && err.response?.data?.domainBlocked) {
            console.warn('⚠️ Live session blocked: unauthorized email domain.');
            onSignOut('domain_blocked');
            return;
          }
          if (err.response?.status === 401 && err.response?.data?.sessionTerminated) {
            console.warn("⚠️ Live session invalidated: Logged in from another device. Terminating this window...");
            onSignOut('concurrent_login');
          }
        }
      }
    };

    checkLiveSession();
    const heartbeatTimer = setInterval(checkLiveSession, 20000);
    return () => {
      isDisposed = true;
      clearInterval(heartbeatTimer);
    };
  }, [user?.token, onSignOut]);

  const lastReviewSyncAtRef = useRef(0);

  // Watchdog: syncs appraisal records from MongoDB Atlas
  const syncHistoryFromCloud = useCallback(async (currentUser, roleOverride, deptOverride) => {
    if (!currentUser || !currentUser.email) return;
    const activeToken = currentUser.token || getAuthToken();

    try {
      const userRole = roleOverride !== undefined ? roleOverride : (currentUser.role || user?.role || "");
      let userDept = deptOverride !== undefined ? deptOverride : (currentUser.department || user?.department || "");
      if (userRole === 'HOD' && userDept && userDept !== 'ALL') {
        userDept = normalizeDepartmentCode(userDept);
      }
      const headers = activeToken
        ? { Authorization: `Bearer ${activeToken}`, 'Cache-Control': 'no-cache' }
        : { 'Cache-Control': 'no-cache' };
      const response = await axios.get(
        `${API_BASE_URL}/appraisals?email=${encodeURIComponent(currentUser.email.trim())}&role=${encodeURIComponent(userRole)}&department=${encodeURIComponent(userDept)}&_ts=${Date.now()}`, 
        {
          headers,
          withCredentials: true
        }
      );
      
      const remoteData = response.data?.data || response.data;
      if (Array.isArray(remoteData)) {
        lastReviewSyncAtRef.current = Date.now();
        setAppraisals(remoteData);
      }
    } catch (error) {
      console.error("Cloud synchronization failed:", error.message);
    } finally {
      setIsInitialCloudSynced(true);
    }
  }, [user]);

  // Trigger the sync whenever the authenticated user session, effective role, or department filter changes.
  useEffect(() => {
    if (user) {
      const hodMatch = String(user.email || '').toLowerCase().trim().match(/^hod([a-z]+)@/i);
      const inferredHodDept = hodMatch ? normalizeDepartmentCode(hodMatch[1].toUpperCase()) : '';
      const resolvedHodDept = (user.department && String(user.department).toUpperCase() !== 'ALL')
        ? normalizeDepartmentCode(user.department)
        : (inferredHodDept || 'MCA');
      const currentDeptParam = (isPrincipal || isRegistrar || isIQAC || isMasterUser)
        ? 'ALL'
        : (effectiveRole === 'HOD' ? resolvedHodDept : (user.department || 'ALL'));
      const roleForSync = effectiveRole;
      syncHistoryFromCloud(user, roleForSync, currentDeptParam);
    }
  }, [user, effectiveRole, hodWorkspaceMode, iqacWorkspaceMode, isIQACUser, isPrincipal, isRegistrar, isIQAC, isMasterUser, syncHistoryFromCloud]);

  // Live Review Sync: Refresh cloud data on tab focus/visibility resume and every 60s when not editing/reviewing a modal
  useEffect(() => {
    if (!user || !isReviewMode) return;

    const getDeptParam = () => {
      if (isPrincipal || isRegistrar || isIQAC || isMasterUser) return 'ALL';
      if (effectiveRole === 'HOD') {
        const hodMatch = String(user.email || '').toLowerCase().trim().match(/^hod([a-z]+)@/i);
        const inferredHodDept = hodMatch ? normalizeDepartmentCode(hodMatch[1].toUpperCase()) : '';
        return (user.department && String(user.department).toUpperCase() !== 'ALL')
          ? normalizeDepartmentCode(user.department)
          : (inferredHodDept || 'MCA');
      }
      return user.department || 'ALL';
    };

    const refreshIfStale = () => {
      if (selectedAppraisal) return;
      if (Date.now() - lastReviewSyncAtRef.current < 10000) return;
      syncHistoryFromCloud(user, effectiveRole, getDeptParam());
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        refreshIfStale();
      }
    };

    window.addEventListener('focus', refreshIfStale);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const reviewPollTimer = setInterval(() => {
      if (!selectedAppraisal) {
        syncHistoryFromCloud(user, effectiveRole, getDeptParam());
      }
    }, 60000);

    return () => {
      window.removeEventListener('focus', refreshIfStale);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(reviewPollTimer);
    };
  }, [user, isReviewMode, effectiveRole, selectedDeptFilter, isPrincipal, isRegistrar, isIQAC, isMasterUser, selectedAppraisal, syncHistoryFromCloud]);

  const isApprovedByActiveAuthority = useCallback((rec) => {
    if (!rec) return false;
    if (isRegistrarSubmissionRecord(rec)) {
      return isRegistrarPrincipalApproved(rec);
    }
    return isIqacApprovedRecord(rec);
  }, []);

  const handleIqacVerifySubmission = useCallback(async (recordId, recordEmail = '', recordTimeline = '', customRemarks = null, _customStatus = 'Approved') => {
    try {
      const cleanId = extractStringId(recordId);
      const roleTitle = effectiveRole === 'Principal' ? 'Principal' : 'IQAC';
      let trimmedRemarks = '';
      if (customRemarks !== null) {
        trimmedRemarks = String(customRemarks).trim();
      }

      const targetStatus = 'Approved';
      const targetEmail = recordEmail ? String(recordEmail).toLowerCase().trim() : '';

      // OPTIMISTIC LOCAL STATE UPDATE (0 ms instant UI render)
      setAppraisals(prev => prev.map(rec => {
        const recIdStr = extractStringId(rec._id || rec.id);
        const recEmail = (rec.facultyEmail || rec.email || '').toLowerCase().trim();
        const isMatch = (cleanId && recIdStr === cleanId) || 
                        (targetEmail && recEmail === targetEmail && (!recordTimeline || rec.timeline === recordTimeline));
        if (isMatch) {
          if (isRegistrarSubmissionRecord(rec)) {
            const nextPrincipalStatus = rec.principalApprovalStatus === 'Ratified' ? 'Ratified' : 'Approved';
            return {
              ...rec,
              principalApprovalStatus: nextPrincipalStatus,
              principalEndorsedAt: new Date().toISOString(),
              ...(trimmedRemarks ? { principalRemarks: trimmedRemarks } : {}),
              appraisalStatus: 'Approved',
            };
          }
          return {
            ...rec,
            iqacStatus: 'Approved',
            appraisalStatus: 'Approved',
            ...(trimmedRemarks !== undefined ? { iqacAuditRemarks: trimmedRemarks } : {}),
            iqacEvaluatedAt: new Date().toISOString(),
            iqacEvaluatedBy: roleTitle,
            principalApprovalStatus: rec.principalApprovalStatus === 'Ratified' ? 'Ratified' : 'Approved'
          };
        }
        return rec;
      }));

      // Safely close Audit Data view so user returns to list with updated status
      setSelectedAppraisal(null);
      setSelectedReviewAppraisal(null);
      setIqacRemarksInput('');
      setHodRemarksInput('');
      setHodSubsectionRemarks({});
      setHodSubsectionScores({});

      setSubmitSuccess(`Appraisal successfully approved by ${roleTitle}!`);

      const activeToken = getAuthToken() || user?.token;
      const headers = activeToken ? { Authorization: `Bearer ${activeToken}` } : {};
      await axios.post(
        `${API_BASE_URL}/appraisals/iqac-verify`,
        { 
          id: cleanId, 
          email: recordEmail,
          timeline: recordTimeline,
          iqacStatus: 'Approved',
          iqacAuditRemarks: trimmedRemarks,
          evaluatorRole: roleTitle
        },
        { headers }
      );
      
      const currentDeptParam = (isPrincipal || isRegistrar || isIQAC) ? selectedDeptFilter : (user?.department || 'ALL');
      await syncHistoryFromCloud(user, effectiveRole, currentDeptParam);
    } catch (err) {
      console.error('IQAC/Principal Verification Error:', err);
      setSubmitError(err.response?.data?.message || 'Failed to update approval status.');
    }
  }, [user, effectiveRole, isPrincipal, isRegistrar, isIQAC, selectedDeptFilter, syncHistoryFromCloud]);

  const handleOpenBulkApproveConfirm = useCallback(() => {
    if (!selectedIqacRowIds || selectedIqacRowIds.length === 0) return;
    const selectedIdSet = new Set(selectedIqacRowIds.map(String));
    const selectedRecords = appraisals.filter(rec =>
      (selectedIdSet.has(String(rec._id || rec.id)) || (rec._id && selectedIdSet.has(String(rec._id)))) &&
      String(rec.appraisalStatus || '').toUpperCase().trim() !== 'DRAFT' &&
      !rec.isDraft &&
      !isApprovedByActiveAuthority(rec)
    );
    if (selectedRecords.length === 0) return;

    const count = selectedRecords.length;
    const facultyName = selectedRecords[0].facultyName || selectedRecords[0].name || selectedRecords[0].facultyEmail || selectedRecords[0].email || 'Faculty Member';
    setLeadershipConfirmModal({
      type: 'APPROVE',
      title: 'Confirm Approval',
      message: count === 1
        ? `Are you sure you want to approve the appraisal of ${facultyName}?`
        : `Are you sure you want to approve ${count} selected appraisals?`,
      confirmButtonText: 'Yes, Approve',
      confirmButtonClass: 'bg-emerald-700 hover:bg-emerald-800 text-white',
      records: selectedRecords
    });
  }, [selectedIqacRowIds, appraisals, isApprovedByActiveAuthority]);

  const handleOpenMoveToPendingConfirm = useCallback(() => {
    if (!selectedIqacRowIds || selectedIqacRowIds.length === 0) return;
    const selectedIdSet = new Set(selectedIqacRowIds.map(String));
    const selectedRecords = appraisals.filter(rec =>
      (selectedIdSet.has(String(rec._id || rec.id)) || (rec._id && selectedIdSet.has(String(rec._id)))) &&
      String(rec.appraisalStatus || '').toUpperCase().trim() !== 'DRAFT' &&
      !rec.isDraft &&
      isApprovedByActiveAuthority(rec)
    );
    if (selectedRecords.length === 0) return;

    const count = selectedRecords.length;
    const facultyName = selectedRecords[0].facultyName || selectedRecords[0].name || selectedRecords[0].facultyEmail || selectedRecords[0].email || 'Faculty Member';
    setLeadershipConfirmModal({
      type: 'MOVE_TO_PENDING',
      title: 'Move to Pending Review',
      message: count === 1
        ? `Move the appraisal of ${facultyName} back to Pending Review?`
        : `Move ${count} selected appraisals back to Pending Review?`,
      confirmButtonText: 'Yes, Move',
      confirmButtonClass: 'bg-amber-600 hover:bg-amber-700 text-white',
      records: selectedRecords
    });
  }, [selectedIqacRowIds, appraisals, isApprovedByActiveAuthority]);

  const handleExecuteLeadershipConfirm = useCallback(async () => {
    if (!leadershipConfirmModal || isSubmitting) return;
    const { type, records } = leadershipConfirmModal;
    if (!records || records.length === 0) {
      setLeadershipConfirmModal(null);
      return;
    }
    setIsSubmitting(true);
    try {
      const roleTitle = isPrincipal ? 'Principal' : 'IQAC';
      const activeToken = getAuthToken() || user?.token;
      const headers = activeToken ? { Authorization: `Bearer ${activeToken}` } : {};

      if (type === 'APPROVE') {
        const results = await Promise.allSettled(
          records.map(rec => {
            const cleanId = extractStringId(rec._id || rec.id);
            return axios.post(
              `${API_BASE_URL}/appraisals/iqac-verify`,
              {
                id: cleanId,
                email: rec.facultyEmail || rec.email || '',
                timeline: rec.timeline || '',
                iqacStatus: 'Approved',
                evaluatorRole: roleTitle
              },
              { headers }
            );
          })
        );

        const fulfilledCount = results.filter(r => r.status === 'fulfilled').length;
        const rejectedList = records.filter((_, idx) => results[idx].status === 'rejected');

        if (rejectedList.length === 0) {
          setSubmitSuccess(`Successfully approved ${fulfilledCount} appraisal(s).`);
        } else {
          const failedNames = rejectedList.map(r => r.facultyName || r.facultyEmail || r.id).join(', ');
          setSubmitError(`Approved ${fulfilledCount} appraisal(s). Failed for ${rejectedList.length} record(s): ${failedNames}`);
        }
      } else if (type === 'MOVE_TO_PENDING') {
        const results = await Promise.allSettled(
          records.map(rec => {
            const cleanId = extractStringId(rec._id || rec.id);
            return axios.post(
              `${API_BASE_URL}/appraisals/iqac-verify`,
              {
                id: cleanId,
                email: rec.facultyEmail || rec.email || '',
                timeline: rec.timeline || '',
                iqacStatus: 'Pending',
                evaluatorRole: roleTitle,
                iqacAuditRemarks: ''
              },
              { headers }
            );
          })
        );

        const fulfilledCount = results.filter(r => r.status === 'fulfilled').length;
        const rejectedList = records.filter((_, idx) => results[idx].status === 'rejected');

        if (rejectedList.length === 0) {
          setSubmitSuccess(`Successfully moved ${fulfilledCount} appraisal(s) back to Pending Review.`);
        } else {
          const failedNames = rejectedList.map(r => r.facultyName || r.facultyEmail || r.id).join(', ');
          setSubmitError(`Moved ${fulfilledCount} appraisal(s) back to Pending Review. Failed for ${rejectedList.length} record(s): ${failedNames}`);
        }
      }

      setSelectedIqacRowIds([]);
      setIsIqacSelectMode(false);
      setLeadershipConfirmModal(null);

      const currentDeptParam = (isPrincipal || isRegistrar || isIQAC) ? selectedDeptFilter : (user?.department || 'ALL');
      await syncHistoryFromCloud(user, effectiveRole, currentDeptParam);
    } catch (err) {
      console.error('Leadership bulk action execution error:', err);
      setSubmitError('Failed to execute bulk update.');
    } finally {
      setIsSubmitting(false);
    }
  }, [leadershipConfirmModal, isSubmitting, isPrincipal, user, selectedDeptFilter, effectiveRole, syncHistoryFromCloud]);

  const handleIqacToggleExclusion = useCallback(async (recordId, currentExcludedState, recordEmail = '', recordTimeline = '') => {
    try {
      const cleanId = extractStringId(recordId);
      let remarks = '';
      if (!currentExcludedState) {
        const inputReason = window.prompt("🚫 (Optional) Enter reason/feedback for soft-hiding this faculty member from the active IQAC list:");
        if (inputReason === null) return;
        remarks = inputReason.trim();
      }

      const nextExcludedState = !currentExcludedState;
      const targetEmail = recordEmail ? String(recordEmail).toLowerCase().trim() : '';

      // OPTIMISTIC LOCAL STATE UPDATE (0 ms instant UI render)
      setAppraisals(prev => prev.map(rec => {
        const recIdStr = extractStringId(rec._id || rec.id);
        const recEmail = (rec.facultyEmail || rec.email || '').toLowerCase().trim();
        const isMatch = (cleanId && recIdStr === cleanId) || 
                        (targetEmail && recEmail === targetEmail && (!recordTimeline || rec.timeline === recordTimeline));
        if (isMatch) {
          return {
            ...rec,
            iqacExcluded: nextExcludedState,
            ...(remarks ? { iqacAuditRemarks: remarks } : {})
          };
        }
        return rec;
      }));

      // Update selectedAppraisal state if currently open in modal
      setSelectedAppraisal(prev => {
        if (!prev) return null;
        const prevIdStr = extractStringId(prev._id || prev.id);
        const prevEmail = (prev.facultyEmail || prev.email || '').toLowerCase().trim();
        const isMatch = (cleanId && prevIdStr === cleanId) || 
                        (targetEmail && prevEmail === targetEmail && (!recordTimeline || prev.timeline === recordTimeline));
        if (isMatch) {
          return {
            ...prev,
            iqacExcluded: nextExcludedState,
            ...(remarks ? { iqacAuditRemarks: remarks } : {})
          };
        }
        return prev;
      });

      setSubmitSuccess(currentExcludedState ? 'Faculty restored to active IQAC audit list.' : 'Faculty soft-hidden from active IQAC audit list.');

      const activeToken = getAuthToken() || user?.token;
      const headers = activeToken ? { Authorization: `Bearer ${activeToken}` } : {};
      await axios.patch(
        `${API_BASE_URL}/appraisals/${encodeURIComponent(cleanId)}/iqac-status`,
        { 
          iqacExcluded: nextExcludedState,
          email: recordEmail,
          timeline: recordTimeline,
          ...(remarks ? { iqacAuditRemarks: remarks } : {})
        },
        { headers }
      );
      
      // Delay sync to ensure MongoDB updateMany completes before re-fetching
      const currentDeptParam = (isPrincipal || isRegistrar || isIQAC) ? selectedDeptFilter : (user.department || 'ALL');
      setTimeout(() => syncHistoryFromCloud(user, effectiveRole, currentDeptParam), 1500);
    } catch (err) {
      console.error('IQAC Exclusion Error:', err);
      setSubmitError(err.response?.data?.message || 'Failed to update curation status.');
      // Do NOT call syncHistoryFromCloud here — it would overwrite the optimistic state with stale server data
    }
  }, [user, effectiveRole, isPrincipal, isRegistrar, isIQAC, selectedDeptFilter, syncHistoryFromCloud]);

  // HOD/Registrar/IQAC INBOX BRIDGE: selectedInboxRows computes live inbox rows via useMemo directly from appraisals.
  useEffect(() => {
    if (!user || !isReviewMode) return;
    const activeToken = user.token || getAuthToken();
    const headers = activeToken ? { Authorization: `Bearer ${activeToken}` } : {};
    axios.get(`${API_BASE_URL}/directory/faculty?_ts=${Date.now()}`, { headers, withCredentials: true })
      .then((res) => {
        const list = res.data?.data || res.data;
        if (Array.isArray(list)) {
          setDirectoryFacultyList(list);
        }
      })
      .catch((err) => {
        console.warn('Directory faculty fetch warning:', err.message);
      });
  }, [user, isReviewMode, activeReviewTab]);

  const { nonLoggedFacultyRows, nonLoggedAllDeptsList, nonLoggedDeptCounts } = useMemo(() => {
    if (!isReviewMode || !Array.isArray(directoryFacultyList) || directoryFacultyList.length === 0) {
      return { nonLoggedFacultyRows: [], nonLoggedAllDeptsList: [], nonLoggedDeptCounts: {} };
    }

    const normPersonName = (s) =>
      String(s || '')
        .toLowerCase()
        .replace(/\b(dr|mr|mrs|ms|prof|ar)\b\.?/g, '')
        .replace(/[^a-z]/g, '');

    const activeAppraisalEmails = new Set();
    const activeAppraisalNames = new Set();

    (appraisals || []).forEach((a) => {
      if (selectedTimeline !== 'All' && a.timeline && a.timeline !== selectedTimeline) return;
      const e1 = String(a.email || '').toLowerCase().trim();
      const e2 = String(a.facultyEmail || '').toLowerCase().trim();
      if (e1) activeAppraisalEmails.add(e1);
      if (e2) activeAppraisalEmails.add(e2);
      const nn = normPersonName(a.facultyName || a.name);
      if (nn) activeAppraisalNames.add(nn);
    });

    const seenDirEmails = new Set();
    const allNonLogged = [];
    const deptCounts = {};

    directoryFacultyList.forEach((f) => {
      if (f.active === false) return;
      const rawEmail = String(f.personalEmail || f.email || '').toLowerCase().trim().replace(/\[underscore\]/g, '_');
      if (!rawEmail) return;
      if (rawEmail.endsWith('@gmail.com') || rawEmail.endsWith('@student.tce.edu') || rawEmail === 'testprof@tce.edu') return;
      if (/^hod[a-z]{2,6}@tce\.edu$/i.test(rawEmail)) return;
      if (['principal@tce.edu', 'registrar@tce.edu', 'iqac@tce.edu', 'headiqac@tce.edu'].includes(rawEmail)) return;
      if (/^dean[a-z]{2,8}@tce\.edu$/i.test(rawEmail)) return;
      if (seenDirEmails.has(rawEmail)) return;
      seenDirEmails.add(rawEmail);

      const candidateEmails = [
        rawEmail,
        String(f.email || '').toLowerCase().trim(),
        String(f.personalEmail || '').toLowerCase().trim(),
        ...(Array.isArray(f.alternateEmails) ? f.alternateEmails.map((e) => String(e || '').toLowerCase().trim()) : [])
      ].filter(Boolean);

      const hasStartedOrSubmitted =
        candidateEmails.some((ce) => activeAppraisalEmails.has(ce)) ||
        (normPersonName(f.name) && activeAppraisalNames.has(normPersonName(f.name)));

      if (!hasStartedOrSubmitted) {
        const normDept = normalizeDepartmentCode(f.department || inferDepartmentFromEmail(rawEmail) || 'CSE');
        deptCounts[normDept] = (deptCounts[normDept] || 0) + 1;
        allNonLogged.push({
          id: f._id || rawEmail,
          name: f.name || rawEmail,
          email: rawEmail,
          designation: f.designation || 'Assistant Professor',
          department: normDept,
          departmentName: f.departmentName || normDept,
        });
      }
    });

    allNonLogged.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));

    let scopedList = allNonLogged;
    if (effectiveRole === 'HOD' && !isIQAC && !isPrincipal && !isRegistrar && !isMasterUser) {
      const hodMatch = String(user?.email || '').toLowerCase().trim().match(/^hod([a-z]+)@/i);
      const inferredHodDept = hodMatch ? normalizeDepartmentCode(hodMatch[1].toUpperCase()) : '';
      const hodDept = (user?.department && String(user.department).toUpperCase() !== 'ALL')
        ? normalizeDepartmentCode(user.department)
        : (inferredHodDept || 'MCA');
      scopedList = allNonLogged.filter((item) => item.department === hodDept);
    } else if (selectedDeptFilter && selectedDeptFilter !== 'ALL') {
      const normSelected = normalizeDepartmentCode(selectedDeptFilter);
      scopedList = allNonLogged.filter((item) => item.department === normSelected);
    }

    return {
      nonLoggedFacultyRows: scopedList,
      nonLoggedAllDeptsList: allNonLogged,
      nonLoggedDeptCounts: deptCounts,
    };
  }, [isReviewMode, directoryFacultyList, appraisals, selectedTimeline, effectiveRole, isIQAC, isPrincipal, isRegistrar, isMasterUser, user, selectedDeptFilter]);

  const currentSectionData =
    workspaceByTimeline[selectedTimeline] || createEmptySectionState();

  const autoFillLists = useMemo(() => {
    const codeSet = new Set();
    const nameSet = new Set();
    const instSet = new Set();
    const journalSet = new Set();

    const addVal = (setObj, val) => {
      if (val && typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.length > 0) setObj.add(trimmed);
      }
    };

    if (currentSectionData && typeof currentSectionData === 'object') {
      Object.values(currentSectionData).forEach((sectionItem) => {
        if (Array.isArray(sectionItem)) {
          sectionItem.forEach((row) => {
            if (row && typeof row === 'object') {
              addVal(codeSet, row.courseCode);
              if (row.courseDetails) {
                const codeMatch = String(row.courseDetails).match(/^([A-Z0-9]{5,7})/i);
                if (codeMatch) addVal(codeSet, codeMatch[1].toUpperCase());
              }
              addVal(nameSet, row.courseName);
              addVal(instSet, row.institution);
              addVal(instSet, row.partner);
              addVal(instSet, row.industry);
              addVal(instSet, row.industryName);
              addVal(instSet, row.venue);
              addVal(journalSet, row.journalName);
              addVal(journalSet, row.bodyName);
              addVal(journalSet, row.proceedingName);
              addVal(journalSet, row.societyName);
            }
          });
        }
      });
    }

    return {
      courseCodes: Array.from(codeSet),
      courseNames: Array.from(nameSet),
      institutions: Array.from(instSet),
      journals: Array.from(journalSet),
    };
  }, [currentSectionData]);
  const coursesHandledColumns = [
    { name: 'courseCode', label: 'Course Code', placeholder: 'Course Code' },
    {
      name: 'section',
      label: 'Section',
      type: 'select',
      options: COURSE_SECTION_OPTIONS,
      placeholder: 'Section',
    },
    {
      name: 'courseName',
      label: 'Course Name',
      placeholder: 'Course Name',
    },
    {
      name: 'type',
      label: 'Type',
      type: 'select',
      options: ['Theory', 'Lab', 'Integrated/TCP'],
    },
    {
      name: 'semester',
      label: 'Semester',
      type: 'select',
      options: SEMESTER_OPTIONS,
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const studioPedagogyColumns = [
    { name: 'activityName', label: 'Studio Activity / Project Name', placeholder: 'Studio Activity / Project Name' },
    { name: 'batchOrSem', label: 'Batch / Semester', placeholder: 'Batch / Semester' },
    { name: 'outcomes', label: 'Pedagogical Outcomes / Deliverables', placeholder: 'Pedagogical Outcomes / Deliverables' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const educationalToursColumns = [
    { name: 'tourType', label: 'Type', type: 'select', options: ['Educational Tour (4 marks)', 'Case Study Visit (2 marks)'] },
    { name: 'place', label: 'Location / Monuments Visited', placeholder: 'Location / Monuments Visited' },
    { name: 'batch', label: 'Batch / Semester', placeholder: 'Batch / Semester' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const creativeScholarshipColumns = [
    { name: 'title', label: 'Title of Essay / Article / Heritage Doc', placeholder: 'Title of Essay, Article, or Heritage Documentation' },
    { name: 'publisher', label: 'Design Magazine / Publisher', placeholder: 'Design Magazine / Publisher Name' },
    { name: 'category', label: 'Category', type: 'select', options: ['Design Magazine', 'Architectural Critique', 'Urban Commentary', 'Visual Essay', 'Heritage Documentation'] },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const designPatentsColumns = [
    { name: 'refNumber', label: 'Design Patent Application / Registration No', placeholder: 'Design Patent Application / Registration Number' },
    { name: 'title', label: 'Design Title / Form', placeholder: 'Design Title / Form' },
    { name: 'dateGranted', label: 'Date Granted', type: 'date', calendarType: 'academic' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const internationalDesignStudioColumns = [
    { name: 'institution', label: 'Partner Institution', placeholder: 'Partner Institution Name' },
    { name: 'nature', label: 'Nature of Joint Studio / Workshop', placeholder: 'Nature of Joint Studio / Workshop' },
    { name: 'country', label: 'Country', placeholder: 'Country Name' },
    { name: 'period', label: 'Period / Dates', type: 'timeline', placeholder: 'Select Period / Dates' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const studentExhibitionsColumns = [
    { name: 'title', label: 'Exhibition / Expo Title', placeholder: 'Exhibition / Expo Title' },
    { name: 'venue', label: 'Venue / Platform', placeholder: 'Venue / Platform Name' },
    { name: 'date', label: 'Date Conducted', type: 'date', calendarType: 'academic' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const courseFilesColumns = [
    { name: 'courseCode', label: 'Course Code', placeholder: 'Course Code' },
    {
      name: 'section',
      label: 'Section',
      type: 'select',
      options: COURSE_SECTION_OPTIONS,
      placeholder: 'Section',
    },
    {
      name: 'courseName',
      label: 'Course Name',
      placeholder: 'Course Name',
    },
    {
      name: 'compliance',
      label: 'Compliance',
      type: 'select',
      options: ['Full', 'Partial', 'No'],
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const coAttainmentColumns = [
    { name: 'courseCode', label: 'Course Code', placeholder: 'Course Code (e.g. 21AR101)' },
    {
      name: 'section',
      label: 'Section',
      type: 'select',
      options: COURSE_SECTION_OPTIONS,
      placeholder: 'Section',
    },
    {
      name: 'courseName',
      label: 'Course Name',
      placeholder: 'Course Name',
    },
    {
      name: 'attainmentPct',
      label: 'Target CO Attainment % (OBE Assessment)',
      type: 'number',
      max: 100,
      placeholder: 'Target CO Attainment % (0 - 100)',
    },
    { name: 'evidenceLink', label: 'CO Attainment Report Link', type: 'url', placeholder: "CO Calculation Report Link" },
  ];
  const coursesDesignedColumns = [
    { name: 'courseCode', label: 'Course Code', placeholder: 'Course Code' },
    {
      name: 'courseName',
      label: 'Course Name',
      placeholder: 'Course Name',
    },
    {
      name: 'remarks',
      label: 'Remarks',
      placeholder: 'Course Design / Syllabus Details',
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const valueAddedColumns = [
    {
      name: 'courseName',
      label: 'Course Name',
      placeholder: 'Course Name',
    },
    {
      name: 'particulars',
      label: 'Particulars',
      placeholder: 'Course Particulars / Scope',
    },
    {
      name: 'studentCount',
      label: 'Student Count',
      type: 'number',
      placeholder: 'Student Count',
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const resultAnalysisColumns = [
    { name: 'courseCode', label: 'Course Code', placeholder: 'Course Code (e.g. 21AR101)' },
    {
      name: 'section',
      label: 'Section',
      type: 'select',
      options: COURSE_SECTION_OPTIONS,
      placeholder: 'Section',
    },
    {
      name: 'courseName',
      label: 'Course Name',
      placeholder: 'Course Name',
    },
    {
      name: 'passPercentage',
      label: 'Exam Pass % (End-Sem Results)',
      type: 'number',
      max: 100,
      placeholder: 'Student Pass % (0 - 100)',
    },
    { name: 'evidenceLink', label: 'Grade Sheet / Result Sheet Link', type: 'url', placeholder: "Grade Sheet / Result Sheet Link" },
  ];
  const innovativeMethodsColumns = [
    { name: 'courseCode', label: 'Course Code', placeholder: 'Course Code' },
    {
      name: 'section',
      label: 'Section',
      type: 'select',
      options: COURSE_SECTION_OPTIONS,
      placeholder: 'Section',
    },
    {
      name: 'method',
      label: 'Method',
      placeholder: 'Innovative Teaching Methodology Details',
    },
    {
      name: 'semesterType',
      label: 'Semester',
      type: 'select',
      options: ['Odd', 'Even'],
      placeholder: 'Select Semester',
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const certificationsColumns = [
    {
      name: 'courseName',
      label: 'Course / Certification Title',
      placeholder: 'Course / Certification Title',
    },
    {
      name: 'platform',
      label: 'Platform / Body',
      type: 'select',
      options: ['NPTEL / SWAYAM', 'Coursera', 'Udemy', 'IUCEE', 'IEEE', 'AWS / Industry Certification', 'Other Professional Platform'],
    },
    {
      name: 'certType',
      label: 'Certification Type',
      placeholder: 'Certification Type / Level',
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const academicCollaborationsColumns = [
    { name: 'organization', label: 'Organization / Partner Institution', placeholder: 'Organization / Institution' },
    {
      name: 'collaborationType',
      label: 'Collaboration Type',
      type: 'select',
      options: ACADEMIC_COLLABORATION_TYPES,
    },
    {
      name: 'semesterType',
      label: 'Semester',
      type: 'select',
      options: ['Odd', 'Even', 'Both'],
      placeholder: 'Select Semester',
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const studentFeedbackColumns = [
    { name: 'courseName', label: 'Course Name', placeholder: 'Course Name' },
    { name: 'feedbackPct', label: 'Feedback Average', type: 'number', max: 100, placeholder: 'The feedback average' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: "Supporting Document Link" },
  ];
  const mentoringColumns = [
    { name: 'menteeCount', label: 'Mentee Count', type: 'number', min: 0, placeholder: 'Mentee Count' },
    { name: 'batch', label: 'Batch', type: 'select', groups: MENTORING_BATCH_GROUPS, placeholder: 'Select Batch' },
    { name: 'description', label: 'Mentoring Description', type: 'text', placeholder: 'Mentoring Description' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const journalPapersColumns = [
    { name: 'paperTitle', label: 'Paper Title', placeholder: 'Paper Title' },
    { name: 'journalName', label: 'Journal Name', placeholder: 'Journal Name' },
    { name: 'doi', label: 'DOI (Digital Object Identifier)', placeholder: 'DOI (Digital Object Identifier)' },
    { name: 'publisher', label: 'Publisher', placeholder: 'Publisher Name' },
    { name: 'volumeIssue', label: 'Vol, Issue & Page Nos.', placeholder: 'Vol, Issue & Page Nos.' },
    { name: 'pubDate', label: 'Publication Date', type: 'date', calendarType: 'year' },
    {
      name: 'tier',
      label: 'Journal Tier',
      type: 'select',
      options: [
        { value: 'Q1', label: 'Q1 Tier (6 marks)' },
        { value: 'Q2', label: 'Q2 Tier (4 marks)' },
        { value: 'Q3', label: 'Q3 Tier (2 marks)' },
      ],
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const bookPublicationsColumns = [
    { name: 'title', label: 'Book / Chapter Title', placeholder: 'Book / Chapter Title' },
    { name: 'doi', label: 'DOI (Digital Object Identifier)', placeholder: 'DOI (Digital Object Identifier)' },
    { name: 'publisher', label: 'Publisher', placeholder: 'Publisher Name' },
    { name: 'isbnIssn', label: 'ISBN / ISSN No.', placeholder: 'ISBN / ISSN No.' },
    { name: 'pubDate', label: 'Publication Date', type: 'date', calendarType: 'year' },
    {
      name: 'type',
      label: 'Publication Type',
      type: 'select',
      options: [
        { value: 'Book (Author)', label: 'Book (Author) (5 marks)' },
        { value: 'Chapter', label: 'Chapter (2 marks)' },
        { value: 'Editor', label: 'Editor (2 marks)' },
      ],
    },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const conferencePapersColumns = [
    { name: 'paperTitle', label: 'Conference Paper Title', placeholder: 'Paper Title' },
    { name: 'proceedingName', label: 'Proceeding Name', placeholder: 'Proceeding Name' },
    { name: 'doi', label: 'DOI (Digital Object Identifier)', placeholder: 'DOI (Digital Object Identifier)' },
    { name: 'publisher', label: 'Publisher / Organizer', placeholder: 'Publisher / Organizer Name' },
    { name: 'pubDate', label: 'Conference Date', type: 'date', calendarType: 'year' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const researchCollaborationsColumns = [
    { name: 'title', label: 'Paper / Project Title', placeholder: 'Paper / Project Title' },
    { name: 'partner', label: 'Partner Inst. / Expert', placeholder: 'Collaboration with premium institution or industry experts' },
    {
      name: 'type',
      label: 'Collaboration Type',
      type: 'select',
      options: [
        { value: 'International', label: 'International (3 marks)' },
        { value: 'National', label: 'National (2 marks)' },
        { value: 'Industry', label: 'Industry (2 marks)' },
      ],
    },
    { name: 'nirfRanking', label: 'NIRF Ranking', type: 'number', min: 0, isWholeNumber: true, optional: true, placeholder: 'NIRF Ranking' },
    { name: 'qsRanking', label: 'QS Ranking', type: 'number', min: 0, isWholeNumber: true, optional: true, placeholder: 'QS Ranking' },
    { name: 'evidenceLink', label: 'Supporting Document Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  const phdRegisteredColumns = [
    { name: 'scholarName', label: 'Scholar Name', placeholder: 'Scholar Name' },
    { name: 'researchArea', label: 'Title / Area of Research', placeholder: 'Research Area / Title' },
    {
      name: 'semesterType',
      label: 'Semester',
      type: 'select',
      options: ['Odd', 'Even'],
      placeholder: 'Select Semester',
    },
    { name: 'evidenceLink', label: 'Notification / Evidence Link', type: 'url', placeholder: 'Supporting Document Link' },
  ];
  
  
  const fdpAttendedColumns = [
    { name: "programName", label: "Name of Program", type: "text", placeholder: "Name of Program" },
    { name: "organizer", label: "Organizer", type: "text", placeholder: "Organizer / Institution Name" },
    { name: "dateRange", label: "Start Date", type: "date", calendarType: "academic", endDateField: "endDate" },
    { name: "endDate", label: "End Date", type: "date", calendarType: "academic", isEndDate: true, startDateField: "dateRange" },
    { name: "duration", label: "Duration (Days)", type: "number", min: 0, placeholder: "Duration in Days", isCalculatedDays: true },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const programsOrganizedColumns = [
    { name: "programName", label: "Name of Program", type: "text", placeholder: "Name of Program" },
    { name: "dateRange", label: "Start Date", type: "date", calendarType: "academic", endDateField: "endDate" },
    { name: "endDate", label: "End Date", type: "date", calendarType: "academic", isEndDate: true, startDateField: "dateRange" },
    { name: "days", label: "Number of Days", type: "number", min: 0, placeholder: "No. of Days", isCalculatedDays: true },
    {
      name: "role",
      label: "Role in Program",
      type: "select",
      options: [
        "Coordinator",
        "Co-Coordinator",
        "Convener",
        "Co-Convener",
        "Organizing Secretary",
        "Joint Secretary",
        "Session Chair / Resource Person",
        "Committee Member",
        "Co-Organizer"
      ]
    },
    { name: "participants", label: "Number of Participants (Internal, External)", type: "number", min: 0, isWholeNumber: true, placeholder: "No. of Participants" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const resourcePersonColumns = [
    { name: "eventName", label: "Event Name", type: "text", placeholder: "Event Name" },
    { name: "level", label: "International / National", type: "select", options: ["International", "National"] },
    { name: "topic", label: "Topic", type: "text", placeholder: "Talk / Session Topic" },
    { name: "venue", label: "Venue / Host Institution", type: "text", placeholder: "Venue / Host Institution" },
    { name: "date", label: "Date of Session", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const professionalMembershipColumns = [
    { name: "societyName", label: "Name of Society", type: "text", placeholder: "Name of Professional Society" },
    { name: "membershipType", label: "Membership Type", type: "text", placeholder: "Membership Type" },
    { name: "fromDate", label: "From Date", type: "date", calendarType: "academic", endDateField: "toDate" },
    { name: "toDate", label: "Till Date", type: "date", calendarType: "academic", isEndDate: true, startDateField: "fromDate" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const editorialBoardColumns = [
    { name: "bodyName", label: "Name of Body", type: "text", placeholder: "Name of Journal / Editorial Body" },
    { name: "position", label: "Position Held", type: "text", placeholder: "Position Held" },
    { name: "fromDate", label: "From Date", type: "date", calendarType: "academic", endDateField: "toDate" },
    { name: "toDate", label: "To Date", type: "date", calendarType: "academic", isEndDate: true, startDateField: "fromDate" },
    { name: "isTillDate", label: "Till Date / Present", type: "checkbox" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const moocDevelopedColumns = [
    { name: "courseName", label: "Course Code & Name", type: "text", placeholder: "Course Code & Name" },
    { name: "weeks", label: "Duration (Weeks / Credits)", type: "number", placeholder: "Duration in Weeks or Credits" },
    { name: "coFacultyCount", label: "No. of Modules", type: "text", placeholder: "No. of Modules" },
    { name: "internalStudents", label: "No. of Internal Students", type: "number", placeholder: "No. of Internal Students" },
    { name: "externalStudents", label: "No. of External Students", type: "number", placeholder: "No. of External Students" },
    { name: "totalStudents", label: "Total No. of Students", type: "number", isReadOnly: true, placeholder: "Total Students" },
    { name: "evidenceLink", label: "Proof / Evidence Link (Syllabus, Video or Platform URL)", type: "url", placeholder: "Supporting Document Link" }
  ];

  const partialDeliveryColumns = [
    { name: "courseDetails", label: "Course Code & Course Name", type: "text", placeholder: "Course Code & Course Name" },
    { name: "mode", label: "Online/Offline", type: "select", options: ["Online", "Offline"] },
    { name: "industryName", label: "Name of the Industry", type: "text", placeholder: "Name of the Industry" },
    { name: "expertDetails", label: "Name of the Expert & Designation", type: "text", placeholder: "Name of the Expert & Designation" },
    { name: "duration", label: "Duration (Hours)", type: "number", min: 0, placeholder: "Duration in Hours" },
    { name: "date", label: "Lecture Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const industrialVisitsColumns = [
    { name: "visitDetails", label: "Visit Details", type: "text", placeholder: "Industrial Visit Details" },
    { name: "industry", label: "Industry", type: "text", placeholder: "Industry / Organization Name" },
    { name: "studentsCount", label: "No. of Students", type: "number", min: 0, placeholder: "No. of Students" },
    { name: "date", label: "Visit Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const facultyInternshipsColumns = [
    { name: "industryName", label: "Industry Name", type: "text", placeholder: "Industry Name" },
    { name: "duration", label: "Duration (Days)", type: "number", min: 0, placeholder: "Duration in Days" },
    { name: "purpose", label: "Purpose", type: "text", placeholder: "Internship Purpose / Scope" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const employerEngagementColumns = [
    { name: "activityName", label: "Activity Name", type: "text", placeholder: "Activity Name" },
    { name: "involvedParty", label: "Alumni / Employer Involved", type: "text", placeholder: "Alumni / Employer Involved" },
    { name: "date", label: "Engagement Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];

  const projectPublicationsColumns = [
    { name: "title", label: "Publication Title", type: "text", placeholder: "Publication Title" },
    { name: "students", label: "Student Name(s)", type: "text", placeholder: "Student Name(s)" },
    { name: "journalDetails", label: "Journal / Conference details", type: "text", placeholder: "Journal / Conference Details" },
    { name: "doi", label: "DOI (Digital Object Identifier)", placeholder: "DOI (Digital Object Identifier)" },
    { name: "publisher", label: "Publisher", placeholder: "Publisher Name" },
    { name: "date", label: "Date of Publication", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const hackathonMentoringColumns = [
    { name: "eventName", label: "Hackathon / Event Name", type: "text", placeholder: "Hackathon / Event Name" },
    { name: "students", label: "Students Mentored", type: "text", placeholder: "Students Mentored" },
    { name: "outcome", label: "Outcome", type: "text", placeholder: "Outcome / Award Details" },
    { name: "dateRange", label: "Event Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const startupSupportColumns = [
    { name: "startupName", label: "Activity / Startup Name", type: "text", placeholder: "Activity / Startup Name" },
    { name: "role", label: "Role", type: "text", placeholder: "Faculty Role" },
    { name: "duration", label: "Duration", type: "select", options: STARTUP_DURATION_OPTIONS },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];

  const deptActivitiesColumns = [
    { name: "description", label: "Activity Description", type: "text", placeholder: "Department Activity Description" },
    { name: "type", label: "Activity Type", type: "select", options: ["DLCs and File Maintenance", "Dept. Activity & File Maintenance"] },
    { name: "role", label: "Role (Major/Supporting)", type: "select", options: ["Major", "Supporting"] },
    { name: "approval", label: "HoD Approval", type: "select", options: ["Yes", "No"] },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const collegeActivitiesColumns = [
    { name: "description", label: "Activity Description", type: "text", placeholder: "College Activity Description" },
    { 
      name: "category", 
      label: "Activity Category", 
      type: "select", 
      options: [
        "Committee Members in College Level Activities",
        "Members in Internal Review Committee",
        "CLCs",
        "Dy.Warden",
        "Chief Coordinator (FDP)",
        "Chief Coordinator (Branding)",
        "Chief Coordinator (Alumni)",
        "Women Chief Coordinator",
        "Associate Deans",
        "Dy.Registrar",
        "Dy.CoE",
        "Warden",
        "5S Coordinator",
        "Alumni Coordinator",
        "IQAC Coordinator",
        "Others"
      ] 
    },
    { name: "role", label: "Role (Major/Supporting)", type: "select", options: ["Major", "Supporting"] },
    { name: "approval", label: "Section Head Approval", type: "select", options: ["Yes", "No"] },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const adminResponsibilitiesColumns = [
    { name: "role", label: "Administrative Position Held", type: "select", options: ["Registrar", "Dean", "CoE", "Head IQAC", "HoD", "Warden"] },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];

  const patentsPublishedColumns = [
    { name: "refNumber", label: "Patent Ref / Application Number", type: "text", placeholder: "Patent Ref / Application Number" },
    {
      name: "patentType",
      label: "Patent Category",
      type: "select",
      options: ["Design Patent", "Utility / Invention Patent", "Process Patent", "Software Patent / Copyright"]
    },
    { name: "title", label: "Title", type: "text", placeholder: "Patent Title" },
    { name: "inventors", label: "Name of Inventors", type: "text", placeholder: "Name of Inventors" },
    { name: "datePublished", label: "Date Published", type: "date", calendarType: "year" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const patentsGrantedColumns = [
    { name: "refNumber", label: "Patent Grant / Registration Number", type: "text", placeholder: "Patent Grant / Registration Number" },
    {
      name: "patentType",
      label: "Patent Category",
      type: "select",
      options: ["Design Patent", "Utility / Invention Patent", "Process Patent", "Software Patent / Copyright"]
    },
    { name: "title", label: "Title", type: "text", placeholder: "Patent Title" },
    { name: "inventors", label: "Name of Inventors", type: "text", placeholder: "Name of Inventors" },
    { name: "dateGranted", label: "Date Granted", type: "date", calendarType: "year" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const transferOfTechnologyColumns = [
    { name: "title", label: "Title", type: "text", placeholder: "Technology Transfer Title" },
    { name: "industryPartner", label: "Industry Partner", type: "text", placeholder: "Industry Partner Name" },
    { name: "amount", label: "Amount (Rs.)", type: "number", min: 0, placeholder: "Amount in INR" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const prototypesDevelopedColumns = [
    { name: "title", label: "Title of Product", type: "text", placeholder: "Title of Prototype / Product" },
    { name: "studentsInvolved", label: "Students Involved", type: "text", placeholder: "Student Name(s) Involved" },
    { name: "date", label: "Development Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const hackathonPrizesColumns = [
    { name: "eventName", label: "Hackathon/Event Name", type: "text", placeholder: "Hackathon / Event Name" },
    { name: "studentsMentored", label: "Students Mentored", type: "text", placeholder: "Students Mentored" },
    { name: "prize", label: "Prize / Achievement", type: "text", placeholder: "Prize / Achievement" },
    { name: "date", label: "Award Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  
  const researchProjectsColumns = [
    { name: "projectName", label: "Project Name", type: "text", placeholder: "Project Name" },
    { name: "fundingAgency", label: "Funding Agency", type: "text", placeholder: "Funding Agency Name" },
    { name: "period", label: "Period", type: "timeline", restrictToBatch: true, calendarType: "academic", placeholder: "Select Period" },
    { name: "amount", label: "Sanctioned Amount (Rs.)", type: "number", isLakhs: true, min: 0, placeholder: "Sanctioned amount" },
    { name: "role", label: "Role", type: "select", options: ["PI", "Co-PI"] },
    { name: "status", label: "Project Status", type: "select", options: ["Ongoing", "Completed"] },
    {
      name: "completedDate",
      label: "Completion Date",
      type: "date",
      calendarType: "academic",
      condition: (row) => row.status === "Completed",
      placeholder: "Completion Date",
    },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const consultancyProjectsColumns = [
    { name: "title", label: "Title of Consultancy Project", type: "text", placeholder: "Title of Consultancy Project" },
    { name: "clientDetails", label: "Client Details", type: "text", placeholder: "Client Details / Organization" },
    { name: "period", label: "Period", type: "timeline", restrictToBatch: true, calendarType: "academic", placeholder: "Select Period" },
    { name: "amount", label: "Amount Generated (Rs.)", type: "number", isLakhs: true, min: 0, placeholder: "Sanctioned amount" },
    { name: "facultyInvolved", label: "Names of Faculty Involved", type: "text", placeholder: "Names of Faculty Involved" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];

  const internationalEngagementColumns = [
    { name: "institution", label: "Partner Institution", type: "text", placeholder: "Partner Institution Name" },
    { name: "country", label: "Country", type: "text", placeholder: "Country Name" },
    { name: "nature", label: "Nature of Collaboration", type: "text", placeholder: "Nature of Collaboration" },
    { name: "startDate", label: "Start Date", type: "date", calendarType: "academic", endDateField: "endDate" },
    { name: "endDate", label: "End Date", type: "date", calendarType: "academic", isEndDate: true, startDateField: "startDate" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const visitingPositionsColumns = [
    { name: "institution", label: "Institution", type: "text", placeholder: "Institution Name" },
    { name: "country", label: "Country", type: "text", placeholder: "Country Name" },
    { name: "fromDate", label: "From Date", type: "date", calendarType: "academic", endDateField: "toDate" },
    { name: "toDate", label: "To Date", type: "date", calendarType: "academic", isEndDate: true, startDateField: "fromDate" },
    { name: "duration", label: "Duration (Days)", type: "number", min: 0, placeholder: "Duration in Days", isCalculatedDays: true },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const foreignFacultyColumns = [
    { name: "name", label: "Name", type: "text", placeholder: "Foreign Faculty Name" },
    { name: "institution", label: "Institution / Country", type: "text", placeholder: "Institution & Country" },
    { name: "engagementType", label: "Engagement Type", type: "text", placeholder: "Engagement Type" },
    { name: "period", label: "Period / Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const reputationSurveyColumns = [
    { name: "surveyName", label: "Survey Name", type: "text", placeholder: "Survey Name" },
    { name: "contributionDetails", label: "Contribution Details", type: "text", placeholder: "Contribution Details" },
    { name: "date", label: "Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];
  const nirfSurveyColumns = [
    { name: "nominationDetails", label: "Nomination Details", type: "text", placeholder: "Nomination Details" },
    { name: "date", label: "Date", type: "date", calendarType: "academic" },
    { name: "evidenceLink", label: "Supporting Document Link", type: "url", placeholder: "Supporting Document Link" }
  ];

  const phdAwardedColumns = [
    { name: 'scholarName', label: 'Scholar Name', placeholder: 'Scholar Name' },
    { name: 'researchArea', label: 'Title / Area of Research', placeholder: 'Research Area / Title' },
    { name: 'vivaDate', label: 'Viva Date', type: 'date', calendarType: 'year', placeholder: 'Viva Date' },
    { name: 'evidenceLink', label: 'Viva Circular Link', type: 'url', placeholder: 'Viva Circular Link' },
  ];
  const timelineApprovalStatus = currentSectionData.appraisalStatus || 'Not Approved';
  const timelineHodRemarks = currentSectionData.hodRemarks || 'No HoD remarks available.';
  const hodRemarksPreview = `${timelineHodRemarks.slice(0, 20)}...`;

  const selectedInboxRows = useMemo(() => {
    let rows = appraisals;

    // Department & role-perspective filtering:
    if (effectiveRole === 'HOD' && !isIQAC && !isPrincipal && !isRegistrar) {
      const hodMatch = String(user?.email || '').toLowerCase().trim().match(/^hod([a-z]+)@/i);
      const inferredHodDept = hodMatch ? normalizeDepartmentCode(hodMatch[1].toUpperCase()) : '';
      const hodDept = isMasterUser
        ? (selectedDeptFilter && selectedDeptFilter !== 'ALL' ? normalizeDepartmentCode(selectedDeptFilter) : 'ALL')
        : ((user?.department && String(user.department).toUpperCase() !== 'ALL')
            ? normalizeDepartmentCode(user.department)
            : (inferredHodDept || 'MCA'));
      if (hodDept && hodDept !== 'ALL') {
        rows = rows.filter(r => normalizeDepartmentCode(r.department || '') === hodDept);
      }
      rows = rows.filter((r) => {
        if (isHodSubmissionRecord(r) || isDeanSubmissionRecord(r) || isRegistrarSubmissionRecord(r)) return false;
        const resolvedStatus = String(r.appraisalStatus || r?.sectionData?.appraisalStatus || '').toUpperCase().trim();
        if (resolvedStatus === 'DRAFT' || r.isDraft || r.isDraftPresenceOnly) return false;
        return true;
      });
    } else if (isPrincipal || isRegistrar || isIQAC || isMasterUser) {
      if (selectedDeptFilter && selectedDeptFilter !== 'ALL') {
        const normSelected = normalizeDepartmentCode(selectedDeptFilter);
        rows = rows.filter(r => normalizeDepartmentCode(r.department || '') === normSelected);
      }
    }

    // HoD, Leadership & Institutional queues must NEVER include test accounts (purely for testing) or student accounts
    // Additionally, Registrar personal appraisals are strictly visible only to Principal (not in IQAC, Registrar, or HOD views)
    if (effectiveRole === 'HOD' || isReviewMode) {
      rows = rows.filter(r => {
        const em = String(r.email || r.facultyEmail || '').toLowerCase().trim();
        if (em === 'deansiddharth@gmail.com' || em === 'siddharthk@student.tce.edu') return false;
        if (em.endsWith('@student.tce.edu') || em.endsWith('@gmail.com') || em.endsWith('@googlemail.com')) return false;
        return true;
      });
    }

    // Timeline filtering:
    if (selectedTimeline !== 'All') {
      rows = rows.filter(r => r.timeline === selectedTimeline);
    }

    // IQAC & Principal role visibility: All department records for the selected timeline (HOD Approvals: Approved by HOD, Pending by HOD, Draft; Your Approvals: Pending Review, Approved)

    return rows.map((record) => {
      const flattenedData = flattenAppraisalRecord(record);
      const rowIsAidedSubmission = isNonMarkableAppraisal(record);
      const hodOverrides = record.hodSubsectionScores || flattenedData.hodSubsectionScores || {};
      const fullScores = rowIsAidedSubmission
        ? null
        : computeEffectiveScores(flattenedData, hodOverrides, record.department || flattenedData.department);
      const calculatedTotalScore = rowIsAidedSubmission
        ? null
        : (typeof fullScores?.grandTotal === 'number'
            ? fullScores.grandTotal
            : (record.convertedScore || (fullScores?.total || 0) + (fullScores?.section2Total || 0)));

      return {
        ...record,
        id: record._id || `${record.email}-${record.timeline}`,
        _id: record._id,
        timeline: record.timeline,
        facultyName: record.facultyName || record.name || record.email,
        facultyEmail: record.email || record.facultyEmail,
        department: record.department || inferDepartmentFromEmail(record.email || record.facultyEmail || '') || 'CSE',
        departmentName: record.departmentName || '',
        designation: record.designation || 'Assistant Professor',
        isHodSubmission: Boolean(isHodSubmissionRecord(record)),
        isDeanSubmission: Boolean(isDeanSubmissionRecord(record)),
        isRegistrarSubmission: Boolean(isRegistrarSubmissionRecord(record)),
        isAidedSubmission: rowIsAidedSubmission,
        appraisalStatus: flattenedData.appraisalStatus || record.appraisalStatus || 'Pending',
        iqacStatus: flattenedData.iqacStatus || record.iqacStatus || 'Pending',
        iqacExcluded: Boolean(record.iqacExcluded),
        iqacAuditRemarks: record.iqacAuditRemarks || '',
        iqacEvaluatedAt: record.iqacEvaluatedAt || null,
        iqacEvaluatedBy: flattenedData.iqacEvaluatedBy || record.iqacEvaluatedBy || '',
        principalApprovalStatus: flattenedData.principalApprovalStatus || record.principalApprovalStatus || 'Pending',
        hodRemarks: record.hodRemarks || '',
        subsectionRemarks: record.subsectionRemarks || {},
        hodSubsectionScores: record.hodSubsectionScores || {},
        submittedAt: record.submittedAt || record.createdAt || record.updatedAt,
        convertedScore: calculatedTotalScore,
        totalScore: calculatedTotalScore,
        section1Data: record.section1Data || {},
        section2Data: record.section2Data || {},
        section3Data: record.section3Data || {},
        section4Data: record.section4Data || {},
        section5Data: record.section5Data || {},
        section6Data: record.section6Data || {},
        section7Data: record.section7Data || {},
        section8Data: record.section8Data || {},
        section9Data: record.section9Data || {},
        sectionData: flattenedData,
      };
    });
  }, [appraisals, isPrincipal, isRegistrar, isIQAC, isMasterUser, selectedDeptFilter, effectiveRole, user?.department, user?.email, selectedTimeline, computeSectionScores]);

  const selectedInboxRecord = selectedInboxRows.find(
    (row) => row.id === selectedInboxRecordId
  );

  const scores = useMemo(
    () => computeEffectiveScores(currentSectionData, activeTimelineRecord?.hodSubsectionScores || {}, activeDept),
    [currentSectionData, activeTimelineRecord, activeDept]
  );

  const isArch = isFacultyUser
    ? Boolean(
        isArchDepartment(user?.department) ||
        isArchDepartment(user?.departmentName) ||
        isArchDepartment(activeTimelineRecord?.department) ||
        isArchDepartment(activeTimelineRecord?.departmentName) ||
        isArchDepartment(currentSectionData?.department) ||
        isArchDepartment(currentSectionData?.dept)
      )
    : Boolean(
        isArchInitial ||
        isArchDepartment(activeTimelineRecord?.department) ||
        isArchDepartment(activeTimelineRecord?.departmentName) ||
        isArchDepartment(currentSectionData?.department) ||
        isArchDepartment(currentSectionData?.dept) ||
        scores?.isArch
      );

  useEffect(() => {
    if (activeTimelineRecord && masterAppraisalMode !== 'AIDED') {
      if (isArchDepartment(activeTimelineRecord.department || activeTimelineRecord.departmentName)) {
        setMasterAppraisalMode('ARCH');
        try {
          localStorage.setItem('tce_masterAppraisalMode', 'ARCH');
        } catch (err) {}
      } else if (activeTimelineRecord.department || activeTimelineRecord.departmentName) {
        setMasterAppraisalMode('GENERAL');
        try {
          localStorage.setItem('tce_masterAppraisalMode', 'GENERAL');
        } catch (err) {}
      }
    }
  }, [activeTimelineRecord, masterAppraisalMode]);
  const sectionValidation = useMemo(() => {
    const emptyRowErrors = {
      coursesHandled: {},
      courseFiles: {},
      coAttainment: {},
      coursesDesigned: {},
      valueAdded: {},
      resultAnalysis: {},
      innovativeMethods: {},
      certifications: {},
      academicCollaborations: {},
      studentFeedback: {},
      mentoring: {},
    };

    if (isCurrentUserAided) {
      return {
        rowErrors: emptyRowErrors,
        mentoringErrors: {
          menteeCount: false,
          batch: false,
          description: false,
          evidenceLink: false,
        },
        mentoringTouched: false,
        errorCount: 0,
        hasErrors: false,
      };
    }

    const rowErrors = emptyRowErrors;

    const validateRows = (key, columns) => {
      const rows = currentSectionData[key] || [];
      if (!Array.isArray(rows) || rows.length === 0) {
        return;
      }

      rows.forEach((row) => {
        const errors = getRowValidationErrors(row, columns, rows, { batch: selectedTimeline });
        if (Object.keys(errors).length > 0) {
          rowErrors[key][row.id] = errors;
        }
      });
    };

    validateRows('coursesHandled', coursesHandledColumns);
    validateRows('courseFiles', courseFilesColumns);
    validateRows('coAttainment', coAttainmentColumns);
    validateRows('coursesDesigned', coursesDesignedColumns);
    validateRows('valueAdded', valueAddedColumns);
    validateRows('resultAnalysis', resultAnalysisColumns);
    validateRows('innovativeMethods', innovativeMethodsColumns);
    validateRows('certifications', certificationsColumns);
    validateRows('academicCollaborations', academicCollaborationsColumns);
    validateRows('studentFeedback', studentFeedbackColumns);

    if (Array.isArray(currentSectionData.mentoring)) {
      validateRows('mentoring', mentoringColumns);
    }

    const legacyMentoring = !Array.isArray(currentSectionData.mentoring) ? currentSectionData.mentoring : null;
    const mCount = legacyMentoring?.menteeCount;
    const mBatch = legacyMentoring?.batch;
    const mentoringTouched =
      isNonEmpty(mCount) ||
      (isNonEmpty(mBatch) && !isPlaceholderValue(mBatch)) ||
      isNonEmpty(legacyMentoring?.description) ||
      isNonEmpty(legacyMentoring?.evidenceLink);
    const mentoringErrors = {
      menteeCount:
        mentoringTouched && (!isNonEmpty(mCount) || Number(mCount) < 0),
      batch: mentoringTouched && (!isNonEmpty(mBatch) || isPlaceholderValue(mBatch)),
      description:
        mentoringTouched && !isNonEmpty(legacyMentoring?.description),
      evidenceLink:
        mentoringTouched &&
        !isValidEvidenceLink(legacyMentoring?.evidenceLink),
    };
    const rowErrorCount = Object.values(rowErrors).reduce(
      (sectionCount, section) =>
        sectionCount + Object.values(section).reduce((rowCount, fieldMap) => rowCount + Object.keys(fieldMap).length, 0),
      0
    );
    const mentoringErrorCount = Object.values(mentoringErrors).filter(Boolean).length;
    const hasMentoringErrors = Object.values(mentoringErrors).some(Boolean);
    const hasRowErrors = Object.values(rowErrors).some(
      (section) => Object.keys(section).length > 0
    );

    return {
      rowErrors,
      mentoringErrors,
      mentoringTouched,
      errorCount: rowErrorCount + mentoringErrorCount,
      hasErrors: hasRowErrors || hasMentoringErrors,
    };
  }, [
    currentSectionData,
    coursesHandledColumns,
    courseFilesColumns,
    coAttainmentColumns,
    coursesDesignedColumns,
    valueAddedColumns,
    resultAnalysisColumns,
    innovativeMethodsColumns,
    certificationsColumns,
    academicCollaborationsColumns,
    studentFeedbackColumns,
    mentoringColumns,
    selectedTimeline,
    isCurrentUserAided,
  ]);

  const mySubmissions = useMemo(() => {
    if (!user) return [];
    let filtered = appraisals.filter((row) => isSameUser(row.email || row.facultyEmail, user, row.facultyName || row.name));
    if (isMasterUser) {
      if (masterAppraisalMode === 'ARCH') {
        filtered = filtered.filter((row) => (row.department || '').toUpperCase() === 'ARCH');
      } else {
        filtered = filtered.filter((row) => (row.department || '').toUpperCase() !== 'ARCH');
      }
    }
    const rawList = !isReviewMode ? (filtered.length > 0 ? filtered : (isMasterUser ? [] : appraisals)) : filtered;
    return rawList.map((rec) => {
      const flat = flattenAppraisalRecord(rec);
      const eff = computeEffectiveScores(flat, rec.hodSubsectionScores || flat.hodSubsectionScores || {}, rec.department || flat.department);
      const score = typeof eff.grandTotal === 'number' ? eff.grandTotal : (rec.convertedScore || 0);
      return {
        ...rec,
        convertedScore: score,
        totalScore: score,
      };
    });
  }, [appraisals, user, isSameUser, isReviewMode, isMasterUser, masterAppraisalMode]);

  const facultyHistoryRows = useMemo(() => {
    // Primary source: cloud-synced appraisals state. Merge in any active local
    // workspace drafts so unsubmitted in-progress rows stay visible on screen.
    const dbByTimeline = {};
    appraisals.forEach((rec) => {
      if (isSameUser(rec.email || rec.facultyEmail, user) && rec.timeline) {
        if (isMasterUser) {
          const recDept = (rec.department || '').toUpperCase();
          if (masterAppraisalMode === 'ARCH' && recDept !== 'ARCH') return;
          if (masterAppraisalMode !== 'ARCH' && recDept === 'ARCH') return;
        }
        dbByTimeline[rec.timeline] = rec;
      }
    });
    const candidateTimelines = Array.from(new Set([
      ...Object.keys(dbByTimeline),
      ...Object.keys(workspaceByTimeline),
      ...TIMELINES
    ])).filter((t) => typeof t === 'string' && /^\d{4}-\d{4}$/.test(t.trim())).sort();

    return candidateTimelines.map((timeline) => {
      const dbRecord = dbByTimeline[timeline];
      const localSection =
        workspaceByTimeline[timeline] || createEmptySectionState();
      const hasLocalDraft = hasSectionEntries(localSection);
      const sectionData = hasLocalDraft
        ? localSection
        : flattenAppraisalRecord(dbRecord);
      const totalScore = computeSectionScores(sectionData, 'Faculty').grandTotal;

      return {
        timeline,
        submittedAt: dbRecord?.submittedAt || localSection.submittedAt,
        createdAt: dbRecord?.createdAt,
        status:
          dbRecord?.appraisalStatus ||
          localSection.appraisalStatus ||
          'Pending',
        convertedScore: typeof totalScore === 'number' ? totalScore : (dbRecord ? (dbRecord.convertedScore || 0) : totalScore),
        sectionData,
      };
    }).filter(
      (row) =>
        dbByTimeline[row.timeline] ||
        row.submittedAt ||
        hasSectionEntries(
          workspaceByTimeline[row.timeline] || createEmptySectionState()
        )
    );
  }, [workspaceByTimeline, appraisals, user, isSameUser, isMasterUser, masterAppraisalMode]);

  React.useEffect(() => {
    setShowHodRemarks(false);
    setSubmitError('');
    setSubmitSuccess('');
  }, [selectedTimeline]);

  const handleProceedToSectionOne = () => {
    if (isPrincipal || isRegistrar) return;
    setSubmitError('');
    setSubmitSuccess('');
    if (activeTimelineRecord) {
      const cloudFlattened = flattenAppraisalRecord(activeTimelineRecord);
      setWorkspaceByTimeline((prev) => {
        const currentInMemory = prev[selectedTimeline];
        const isCloudSubmitted = !['DRAFT', ''].includes(String(activeTimelineRecord.appraisalStatus || '').toUpperCase().trim());
        // For submitted/pending or admin-frozen records, cloud is authoritative; for editable drafts, merge preserving in-memory edits
        const merged = (isCloudSubmitted || isFormFrozenForFaculty)
          ? cloudFlattened
          : (currentInMemory ? mergeSectionState(cloudFlattened, currentInMemory) : cloudFlattened);
        return {
          ...prev,
          [selectedTimeline]: merged,
        };
      });
    } else {
      const savedDraft = draftUserKey ? localStorage.getItem(`draft_${draftUserKey}_${selectedTimeline}`) : null;
      let localData = null;
      if (savedDraft) {
        try {
          localData = JSON.parse(savedDraft);
        } catch (e) {}
      }
      if (localData && hasSectionEntries(localData)) {
        setWorkspaceByTimeline((prev) => ({
          ...prev,
          [selectedTimeline]: {
            ...createEmptySectionState(),
            ...localData,
          },
        }));
      }
    }
    setActiveView('section1');
  };

  const validateAppraisalForSubmission = useCallback((formData) => {
    if (isCurrentUserAided) {
      const data = formData && typeof formData === 'object' ? formData : {};
      const aidedSectionKeys = [
        { number: 1, keys: ['coursesHandled', 'courseFiles', 'coAttainment', 'coursesDesigned', 'valueAdded', 'resultAnalysis', 'innovativeMethods', 'certifications', 'academicCollaborations', 'mentoring', 'studentFeedback', 'studioPedagogy', 'educationalTours'] },
        { number: 2, keys: ['journalPapers', 'bookPublications', 'conferencePapers', 'researchCollaborations', 'phdRegistered', 'phdAwarded', 'creativeScholarship'] },
        { number: 3, keys: ['patentsPublished', 'patentsGranted', 'transferOfTechnology', 'prototypesDeveloped', 'hackathonPrizes', 'designPatents'] },
        { number: 4, keys: ['researchProjects', 'consultancyProjects'] },
        { number: 5, keys: ['internationalEngagement', 'visitingPositions', 'foreignFaculty', 'reputationSurvey', 'nirfSurvey', 'internationalDesignStudio'] },
        { number: 6, keys: ['fdpAttended', 'programsOrganized', 'resourcePerson', 'professionalMembership', 'editorialBoard', 'moocDeveloped'] },
        { number: 7, keys: ['partialDelivery', 'industrialVisits', 'facultyInternships', 'employerEngagement'] },
        { number: 8, keys: ['projectPublications', 'hackathonMentoring', 'startupSupport', 'studentExhibitions'] },
        { number: 9, keys: ['deptActivities', 'collegeActivities', 'adminResponsibilities'] },
      ];
      const completedSections = new Set();
      aidedSectionKeys.forEach((sec) => {
        const hasAnyRow = sec.keys.some((k) => Array.isArray(data[k]) && data[k].some(isAidedFilledRow));
        if (hasAnyRow) completedSections.add(sec.number);
      });
      if (
        isNonEmpty(data?.citationsReceived?.totalCount) ||
        isNonEmpty(data?.citationsReceived?.evidenceLink) ||
        isNonEmpty(data?.q1Citations?.totalCount) ||
        isNonEmpty(data?.q1Citations?.evidenceLink)
      ) {
        completedSections.add(2);
      }
      if (!Array.isArray(data?.mentoring) && data?.mentoring && isAidedFilledRow(data.mentoring)) {
        completedSections.add(1);
      }
      return {
        canSubmit: true,
        completedSectionsCount: completedSections.size,
        completedSections: Array.from(completedSections),
        errorList: [],
      };
    }

    if (!formData || typeof formData !== 'object') {
      return {
        canSubmit: false,
        reason: 'no_data',
        title: 'Incomplete Report',
        message: 'You have not drafted any sections yet. You must complete at least one section fully with valid details and supporting evidence links before submitting.',
        errorList: [],
      };
    }

    const fieldErrors = [];
    const completedSections = new Set();

    const SECTION_CONFIGS = [
      {
        number: 1,
        title: 'Section I (Teaching & Learning)',
        tables: [
          { key: 'coursesHandled', label: 'Courses Handled', columns: coursesHandledColumns },
          { key: 'courseFiles', label: 'Course Files', columns: courseFilesColumns },
          { key: 'coAttainment', label: 'CO Attainment', columns: coAttainmentColumns },
          { key: 'coursesDesigned', label: 'Courses Designed', columns: coursesDesignedColumns },
          { key: 'valueAdded', label: 'Value Added Courses', columns: valueAddedColumns },
          { key: 'resultAnalysis', label: 'Result Analysis', columns: resultAnalysisColumns },
          { key: 'innovativeMethods', label: 'Innovative Methods', columns: innovativeMethodsColumns },
          { key: 'certifications', label: 'Certifications', columns: certificationsColumns },
          { key: 'academicCollaborations', label: 'Academic Collaborations', columns: academicCollaborationsColumns },
          { key: 'mentoring', label: 'Mentoring System', columns: mentoringColumns },
          { key: 'studentFeedback', label: 'Student Feedback', columns: studentFeedbackColumns },
          { key: 'studioPedagogy', label: 'Studio Pedagogy', columns: studioPedagogyColumns },
          { key: 'educationalTours', label: 'Educational Tours', columns: educationalToursColumns },
        ],
        checkCustomComplete: (data) => {
          const m = data?.mentoring;
          if (Array.isArray(m)) {
            return m.some((r) => r.menteeCount && toNumber(r.menteeCount) > 0 && isNonEmpty(r.batch) && isNonEmpty(r.description) && isValidEvidenceLink(r.evidenceLink));
          }
          return Boolean(
            m &&
            m.menteeCount &&
            toNumber(m.menteeCount) > 0 &&
            isNonEmpty(m.batch) &&
            isNonEmpty(m.description) &&
            isValidEvidenceLink(m.evidenceLink)
          );
        },
        checkCustomErrors: (data) => {
          const errs = [];
          const m = data?.mentoring;
          if (Array.isArray(m)) return errs;
          const touched = m && (isNonEmpty(m.menteeCount) || (isNonEmpty(m.batch) && !isPlaceholderValue(m.batch)) || isNonEmpty(m.description) || isNonEmpty(m.evidenceLink));
          if (touched) {
            if (!isNonEmpty(m.menteeCount)) {
              errs.push('Section I (Mentoring): Number of mentees is required.');
            } else {
              const num = Number(m.menteeCount);
              if (num < 0) {
                errs.push('Section I (Mentoring): Number of mentees cannot be negative.');
              }
            }
            if (!isNonEmpty(m.batch) || isPlaceholderValue(m.batch)) errs.push('Section I (Mentoring): Mentoring batch is required.');
            if (!isNonEmpty(m.description)) errs.push('Section I (Mentoring): Mentoring description/activities are required.');
            if (!m.evidenceLink || !isValidEvidenceLink(m.evidenceLink)) {
              errs.push('Section I (Mentoring): Please enter a valid supporting link (e.g. Google Drive link https://...).');
            }
          }
          return errs;
        }
      },
      {
        number: 2,
        title: 'Section II (Research & Academic Contributions)',
        tables: [
          { key: 'journalPapers', label: 'Journal Papers', columns: journalPapersColumns },
          { key: 'bookPublications', label: 'Book Publications', columns: bookPublicationsColumns },
          { key: 'conferencePapers', label: 'Conference Papers', columns: conferencePapersColumns },
          { key: 'researchCollaborations', label: 'Research Collaborations', columns: researchCollaborationsColumns },
          { key: 'phdRegistered', label: 'PhD Scholars Registered', columns: phdRegisteredColumns },
          { key: 'phdAwarded', label: 'PhD Scholars Awarded', columns: phdAwardedColumns },
          { key: 'creativeScholarship', label: 'Creative Scholarship', columns: creativeScholarshipColumns },
        ],
        checkCustomComplete: (data) => {
          const cit = toNumber(data?.citationsReceived?.totalCount);
          const q1Cit = toNumber(data?.q1Citations?.totalCount);
          return cit > 0 || q1Cit > 0;
        },
        checkCustomErrors: (data) => {
          const errs = [];
          const cit = data?.citationsReceived?.totalCount;
          const citLink = String(data?.citationsReceived?.evidenceLink || '').trim();
          if (isNonEmpty(cit)) {
            const num = Number(cit);
            if (num < 0) {
              errs.push('Section II (2.2 Citations Received): Citations count cannot be negative.');
            } else if (num > 0 && !citLink) {
              errs.push('Section II (2.2 Citations Received): Supporting document link is required.');
            }
          }
          if (citLink && !parseLink(citLink).valid) {
            errs.push('Section II (2.2 Citations Received): Enter a valid supporting link.');
          }
          const q1Cit = data?.q1Citations?.totalCount;
          const q1Link = String(data?.q1Citations?.evidenceLink || '').trim();
          if (isNonEmpty(q1Cit)) {
            const num = Number(q1Cit);
            if (num < 0) {
              errs.push('Section II (2.3 Q1 Citations): Q1 citations count cannot be negative.');
            } else if (num > 0 && !q1Link) {
              errs.push('Section II (2.3 Q1 Citations): Supporting document link is required.');
            }
          }
          if (q1Link && !parseLink(q1Link).valid) {
            errs.push('Section II (2.3 Q1 Citations): Enter a valid supporting link.');
          }
          return errs;
        }
      },
      {
        number: 3,
        title: 'Section III (Patents & Innovations)',
        tables: [
          { key: 'patentsPublished', label: 'Patents Published', columns: patentsPublishedColumns },
          { key: 'patentsGranted', label: 'Patents Granted', columns: patentsGrantedColumns },
          { key: 'transferOfTechnology', label: 'Transfer of Technology', columns: transferOfTechnologyColumns },
          { key: 'prototypesDeveloped', label: 'Prototypes / Products Developed', columns: prototypesDevelopedColumns },
          { key: 'hackathonPrizes', label: 'Hackathon Prizes', columns: hackathonPrizesColumns },
          { key: 'designPatents', label: 'Design Patents', columns: designPatentsColumns },
        ],
      },
      {
        number: 4,
        title: 'Section IV (Sponsored Research & Consultancy)',
        tables: [
          { key: 'researchProjects', label: 'Sponsored Research Projects', columns: researchProjectsColumns },
          { key: 'consultancyProjects', label: 'Consultancy Projects', columns: consultancyProjectsColumns },
        ],
      },
      {
        number: 5,
        title: 'Section V (International Engagements)',
        tables: [
          { key: 'internationalEngagement', label: 'International Engagements', columns: internationalEngagementColumns },
          { key: 'visitingPositions', label: 'Visiting Faculty Positions', columns: visitingPositionsColumns },
          { key: 'foreignFaculty', label: 'Foreign Faculty Taught Courses', columns: foreignFacultyColumns },
          { key: 'reputationSurvey', label: 'Reputation Survey Nominations', columns: reputationSurveyColumns },
          { key: 'nirfSurvey', label: 'NIRF / QS Surveys', columns: nirfSurveyColumns },
          { key: 'internationalDesignStudio', label: 'International Design Studio', columns: internationalDesignStudioColumns },
        ],
      },
      {
        number: 6,
        title: 'Section VI (Professional Development & MOOC)',
        tables: [
          { key: 'fdpAttended', label: 'FDP / STTP / Workshops Attended', columns: fdpAttendedColumns },
          { key: 'programsOrganized', label: 'Programs Organized', columns: programsOrganizedColumns },
          { key: 'resourcePerson', label: 'Resource Person / Guest Lectures', columns: resourcePersonColumns },
          { key: 'professionalMembership', label: 'Professional Society Membership', columns: professionalMembershipColumns },
          { key: 'editorialBoard', label: 'Editorial Board / Reviewer Positions', columns: editorialBoardColumns },
          { key: 'moocDeveloped', label: 'MOOC Developed', columns: moocDevelopedColumns },
        ],
      },
      {
        number: 7,
        title: 'Section VII (Industry & Institutional Linkages)',
        tables: [
          { key: 'partialDelivery', label: 'Partial Course Delivery by Industry Experts', columns: partialDeliveryColumns },
          { key: 'industrialVisits', label: 'Industrial Visits', columns: industrialVisitsColumns },
          { key: 'facultyInternships', label: 'Faculty Industry Internships', columns: facultyInternshipsColumns },
          { key: 'employerEngagement', label: 'Employer / Alumni Engagement', columns: employerEngagementColumns },
        ],
      },
      {
        number: 8,
        title: 'Section VIII (Student Guidance & Mentoring Activities)',
        tables: [
          { key: 'projectPublications', label: 'Student Project Publications', columns: projectPublicationsColumns },
          { key: 'hackathonMentoring', label: 'Hackathon Mentoring', columns: hackathonMentoringColumns },
          { key: 'startupSupport', label: 'Student Startup Support', columns: startupSupportColumns },
          { key: 'studentExhibitions', label: 'Student Exhibitions Mentored', columns: studentExhibitionsColumns },
        ],
      },
      {
        number: 9,
        title: 'Section IX (Institutional Governance & Administration)',
        tables: [
          { key: 'deptActivities', label: 'Department Level Activities', columns: deptActivitiesColumns },
          { key: 'collegeActivities', label: 'College Level Activities', columns: collegeActivitiesColumns },
          { key: 'adminResponsibilities', label: 'Administrative Responsibilities', columns: adminResponsibilitiesColumns },
        ],
      },
    ];

    SECTION_CONFIGS.forEach((sec) => {
      let sectionHasCompletedEntry = false;

      if (sec.checkCustomComplete && sec.checkCustomComplete(formData)) {
        sectionHasCompletedEntry = true;
      }
      if (sec.checkCustomErrors) {
        const customErrs = sec.checkCustomErrors(formData);
        if (customErrs.length > 0) {
          fieldErrors.push(...customErrs);
        }
      }

      (sec.tables || []).forEach(({ key, label, columns }) => {
        const rows = formData[key] || [];
        if (!Array.isArray(rows)) return;

        rows.forEach((row, idx) => {
          if (isMeaningfullyFilledRow(row)) {
            const crossHackathons = key === 'hackathonPrizes'
              ? (formData.hackathonMentoring || []).map((r) => normalizeEventName(r.eventName)).filter(Boolean)
              : key === 'hackathonMentoring'
                ? (formData.hackathonPrizes || []).map((r) => normalizeEventName(r.eventName)).filter(Boolean)
                : null;
            const rowValidation = getRowValidationErrors(row, columns, rows, { batch: selectedTimeline, crossHackathons });
            const errKeys = Object.keys(rowValidation);

            if (errKeys.length > 0) {
              const errDetails = [];
              if (rowValidation.evidenceLink === 'google_id_missing') {
                errDetails.push('Enter the full link of your file or folder');
              } else if (rowValidation.evidenceLink === 'invalid_url') {
                errDetails.push('Enter a valid link');
              } else if (rowValidation.evidenceLink) {
                errDetails.push('Supporting document link is required');
              }
              if (rowValidation.courseCode === 'duplicate') {
                errDetails.push('Subject code already used in this section');
              } else if (rowValidation.courseCode) {
                errDetails.push('Use 5-7 alphanumeric course code (e.g., CS301)');
              }
              const otherMissing = errKeys.filter(k => k !== 'evidenceLink' && k !== 'courseCode');
              otherMissing.forEach(k => {
                const errVal = rowValidation[k];
                const colDef = columns.find(c => c.name === k);
                const colLabel = colDef ? colDef.label : k;
                if (errVal === 'google_id_missing') {
                  errDetails.push(`Enter the full link of your file or folder for ${colLabel}`);
                } else if (errVal === 'invalid_url') {
                  errDetails.push(`Enter a valid link for ${colLabel}`);
                } else if (errVal === 'invalid_doi') {
                  errDetails.push('Enter a valid DOI (example: 10.1109/ACCESS.2023.1234567)');
                } else if (errVal === 'hackathon_duplicate') {
                  errDetails.push(key === 'hackathonPrizes' ? 'Already entered in section 8.2' : 'Already entered in section 3.5');
                } else if (errVal === 'invalid_date') {
                  errDetails.push(`Enter a valid date for ${colLabel} (DD.MM.YYYY or YYYY-MM-DD)`);
                } else if (errVal === 'out_of_range') {
                  errDetails.push(`${colLabel} is out of the allowed calendar range for batch ${selectedTimeline}`);
                } else if (errVal === 'end_before_start') {
                  errDetails.push('End date cannot be earlier than start date');
                } else if (errVal === 'max_limit') {
                  const fieldMax = getNumericFieldMax(colDef || k);
                  errDetails.push(`${colLabel} cannot exceed ${fieldMax}`);
                } else if (errVal === 'min_limit') {
                  errDetails.push(`${colLabel} cannot be negative`);
                } else if (colDef && colDef.type === 'select') {
                  errDetails.push(`Please select an option for ${colLabel}`);
                } else {
                  errDetails.push(`Missing: ${colLabel}`);
                }
              });
              fieldErrors.push(`${sec.title} → ${label} (Row ${idx + 1}): ${errDetails.join('; ')}`);
            } else {
              sectionHasCompletedEntry = true;
            }
          }
        });
      });

      if (sectionHasCompletedEntry) {
        completedSections.add(sec.number);
      }
    });

    // Issue 5: Hackathon cross-check between 3.5 and 8.2
    const prizes3_5 = formData.hackathonPrizes || [];
    const ment8_2 = formData.hackathonMentoring || [];
    const eventNames3_5 = prizes3_5.map((r) => normalizeEventName(r.eventName)).filter(Boolean);
    const eventNames8_2 = ment8_2.map((r) => normalizeEventName(r.eventName)).filter(Boolean);
    const dupNames = eventNames3_5.filter((name) => eventNames8_2.includes(name));
    if (dupNames.length > 0) {
      fieldErrors.push(`Duplicate Hackathon Event: "${dupNames[0]}" cannot be entered in both Section 3.5 and Section 8.2.`);
    }

    // Issue 12: 6.1 Total duration must be at least 5 days
    const fdpList = formData.fdpAttended || [];
    if (fdpList.some((r) => isMeaningfullyFilledRow(r))) {
      const totDur = fdpList.reduce((acc, r) => acc + (Number(r.duration) || 0), 0);
      if (totDur < 5) {
        fieldErrors.push(`Section VI → 6.1 FDP Attended: Total duration must be at least 5 days (currently ${totDur}).`);
      }
    }

    if (fieldErrors.length > 0) {
      return {
        canSubmit: false,
        reason: 'validation_errors',
        title: 'Incomplete / Invalid Entries Found',
        message: 'Some of your entered details or supporting evidence links are invalid or incomplete. All entered entries must have valid supporting links (e.g. Google Drive link https://...) and required fields filled before submitting.',
        errorList: fieldErrors,
      };
    }

    if (completedSections.size === 0) {
      return {
        canSubmit: false,
        reason: 'no_section_completed',
        title: 'Incomplete Report',
        message: 'You have not completed any section yet. You must draft at least one section fully with valid details and supporting evidence links before submitting your Annual Faculty Report.',
        errorList: [],
      };
    }

    return {
      canSubmit: true,
      completedSectionsCount: completedSections.size,
      completedSections: Array.from(completedSections),
      errorList: [],
    };
  }, [
    coursesHandledColumns, courseFilesColumns, coAttainmentColumns, coursesDesignedColumns,
    valueAddedColumns, resultAnalysisColumns, innovativeMethodsColumns, certificationsColumns,
    academicCollaborationsColumns, studentFeedbackColumns, studioPedagogyColumns, educationalToursColumns,
    journalPapersColumns, bookPublicationsColumns, conferencePapersColumns, researchCollaborationsColumns,
    phdRegisteredColumns, phdAwardedColumns, creativeScholarshipColumns,
    patentsPublishedColumns, patentsGrantedColumns, transferOfTechnologyColumns, prototypesDevelopedColumns,
    hackathonPrizesColumns, designPatentsColumns,
    researchProjectsColumns, consultancyProjectsColumns,
    internationalEngagementColumns, visitingPositionsColumns, foreignFacultyColumns, reputationSurveyColumns,
    nirfSurveyColumns, internationalDesignStudioColumns,
    fdpAttendedColumns, programsOrganizedColumns, resourcePersonColumns, professionalMembershipColumns,
    editorialBoardColumns, moocDevelopedColumns,
    partialDeliveryColumns, industrialVisitsColumns, facultyInternshipsColumns, employerEngagementColumns,
    projectPublicationsColumns, hackathonMentoringColumns, startupSupportColumns, studentExhibitionsColumns,
    deptActivitiesColumns, collegeActivitiesColumns, adminResponsibilitiesColumns,
    mentoringColumns, selectedTimeline, isCurrentUserAided
  ]);

  const handleInitiateSubmit = async () => {
    const latestFreeze = await fetchFormFreezeState();
    if (latestFreeze?.frozen || isFormFrozenForFaculty) {
      setSubmitModalState({
        type: 'warning',
        title: 'Appraisal Form Locked',
        message: latestFreeze?.message || 'Appraisal form is locked by the administration.',
        errorList: [],
      });
      return;
    }
    if (!isEditable) {
      setSubmitModalState({
        type: 'warning',
        title: 'Report Already Submitted',
        message: `Your Annual Faculty Report for academic year ${selectedTimeline} has already been submitted or locked and cannot be resubmitted.`,
        errorList: [],
      });
      return;
    }

    const validation = validateAppraisalForSubmission(currentSectionData);
    if (!validation.canSubmit) {
      setSubmitModalState({
        type: 'warning',
        title: validation.title,
        message: validation.message,
        errorList: validation.errorList || [],
      });
      return;
    }

    // Faculty has completed at least one section with valid links and 0 errors!
    const totalScore = scores?.grandTotal || 0;
    const submitTargetMessage = isCurrentUserRegistrarPersonal
      ? 'Once submitted, editing will be locked and your Annual Faculty Report will be routed directly to the Principal for official approval.'
      : isCurrentUserHodPersonal
        ? 'Once submitted, editing will be locked and your Annual Faculty Report will be routed directly to IQAC and the Principal for official review (bypassing departmental HOD review).'
        : 'Once submitted, editing will be locked and your Annual Faculty Report will be routed to the Head of Department (HOD) for official review.';
    setSubmitModalState({
      type: 'confirm',
      title: 'Are you sure you want to submit?',
      message: isCurrentUserAided
        ? `You are about to submit your Grant-in-Aid (Aided) Annual Faculty Report for academic year ${selectedTimeline} (${validation.completedSectionsCount} section(s) completed). ${submitTargetMessage}`
        : `You are about to submit your Annual Faculty Report for academic year ${selectedTimeline} with a calculated score of ${totalScore} / 200 (${validation.completedSectionsCount} section(s) completed). ${submitTargetMessage}`,
      errorList: [],
    });
  };

  const handleConfirmSubmit = async () => {
    await handleSaveAndSubmit();
  };

  const handleSaveAndSubmit = async () => {
    const activeToken = getStoredAuthContext().token;
    const submissionEmail = (user?.email || user?.personalEmail || '').toLowerCase().trim();
    
    // Emergency Backup Lambda: Instantly locks form state to localStorage
    const backupCurrentDraft = () => {
      localStorage.setItem(`draft_${draftUserKey}_${selectedTimeline}`, JSON.stringify(currentSectionData));
    };

    const latestFreeze = await fetchFormFreezeState();
    if (latestFreeze?.frozen || formFreezeRef.current?.frozen) {
      backupCurrentDraft();
      setSubmitModalState({
        type: 'warning',
        title: 'Appraisal Form Locked',
        message: latestFreeze?.message || 'Appraisal form is locked by the administration.',
        errorList: [],
      });
      setSubmitError('Appraisal form is locked by the administration.');
      return;
    }

    if (!activeToken) {
      backupCurrentDraft();
      setSubmitModalState({
        type: 'warning',
        title: 'Session Expired',
        message: "⚠️ Your login session has expired. Your data has been securely saved offline! Please click Sign Out and sign back in to submit.",
        errorList: [],
      });
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmitError('');
      setSubmitSuccess('');

      const formData = currentSectionData;
      const cleanForSubmit = (arr) => (isCurrentUserAided
        ? (Array.isArray(arr) ? arr.filter(isAidedFilledRow) : [])
        : cleanSectionArray(arr));

      const cleanedSection1Data = {
        ...formData,
        coursesHandled: cleanForSubmit(formData.coursesHandled),
        courseFiles: cleanForSubmit(formData.courseFiles),
        coAttainment: cleanForSubmit(formData.coAttainment),
        coursesDesigned: cleanForSubmit(formData.coursesDesigned),
        valueAdded: cleanForSubmit(formData.valueAdded),
        resultAnalysis: cleanForSubmit(formData.resultAnalysis),
        innovativeMethods: cleanForSubmit(formData.innovativeMethods),
        studioPedagogy: cleanForSubmit(formData.studioPedagogy),
        educationalTours: cleanForSubmit(formData.educationalTours),
        academicCollaborations: cleanForSubmit(formData.academicCollaborations),
        certifications: cleanForSubmit(formData.certifications),
        studentFeedback: cleanForSubmit(formData.studentFeedback),
        mentoring: Array.isArray(formData.mentoring) ? cleanForSubmit(formData.mentoring) : (formData.mentoring || {}),
      };

      const cleanedSection2Data = {
        journalPapers: cleanForSubmit(formData.journalPapers),
        citationsReceived: formData.citationsReceived || { totalCount: '', evidenceLink: '' },
        q1Citations: formData.q1Citations || { totalCount: '', evidenceLink: '' },
        bookPublications: cleanForSubmit(formData.bookPublications),
        conferencePapers: cleanForSubmit(formData.conferencePapers),
        researchCollaborations: cleanForSubmit(formData.researchCollaborations),
        creativeScholarship: cleanForSubmit(formData.creativeScholarship),
        phdRegistered: cleanForSubmit(formData.phdRegistered),
        phdAwarded: cleanForSubmit(formData.phdAwarded),
      };

      const cleanedSection3Data = {
        patentsPublished: cleanForSubmit(formData.patentsPublished),
        patentsGranted: cleanForSubmit(formData.patentsGranted),
        transferOfTechnology: cleanForSubmit(formData.transferOfTechnology),
        prototypesDeveloped: cleanForSubmit(formData.prototypesDeveloped),
        hackathonPrizes: cleanForSubmit(formData.hackathonPrizes),
        designPatents: cleanForSubmit(formData.designPatents),
      };

      const cleanedSection4Data = {
        researchProjects: cleanForSubmit(formData.researchProjects).map(r => ({
          ...r,
          completedDate: r.status === 'Completed' ? (r.completedDate || '') : ''
        })),
        consultancyProjects: cleanForSubmit(formData.consultancyProjects),
      };

      const cleanedSection5Data = {
        internationalEngagement: cleanForSubmit(formData.internationalEngagement),
        visitingPositions: cleanForSubmit(formData.visitingPositions).map(r => ({
          ...r,
          duration: (r.fromDate && r.toDate) ? calculateInclusiveDays(r.fromDate, r.toDate) : (r.duration || '')
        })),
        foreignFaculty: cleanForSubmit(formData.foreignFaculty),
        reputationSurvey: cleanForSubmit(formData.reputationSurvey).map(r => ({
          ...r,
          startDate: r.date || r.startDate || '',
          evidenceSubmitted: r.evidenceSubmitted || 'Yes',
          submitted: r.submitted || r.evidenceSubmitted || 'Yes'
        })),
        nirfSurvey: cleanForSubmit(formData.nirfSurvey).map(r => ({
          ...r,
          startDate: r.date || r.startDate || '',
          evidenceSubmitted: r.evidenceSubmitted || 'Yes',
          submitted: r.submitted || r.evidenceSubmitted || 'Yes'
        })),
        internationalDesignStudio: cleanForSubmit(formData.internationalDesignStudio),
      };

      const cleanedSection6Data = {
        fdpAttended: cleanForSubmit(formData.fdpAttended),
        programsOrganized: cleanForSubmit(formData.programsOrganized),
        resourcePerson: cleanForSubmit(formData.resourcePerson),
        professionalMembership: cleanForSubmit(formData.professionalMembership).map(r => ({
          ...r,
          status: r.status || 'Active'
        })),
        editorialBoard: cleanForSubmit(formData.editorialBoard).map(r => ({
          ...r,
          isTillDate: Boolean(r.isTillDate),
          toDate: Boolean(r.isTillDate) ? '' : (r.toDate || ''),
          period: (r.fromDate || (Boolean(r.isTillDate) ? '' : r.toDate) || Boolean(r.isTillDate))
            ? (Boolean(r.isTillDate) ? `${r.fromDate || ''} to Present` : (r.fromDate && r.toDate ? `${r.fromDate} to ${r.toDate}` : (r.fromDate || '')))
            : (r.period || '')
        })),
        moocDeveloped: cleanForSubmit(formData.moocDeveloped).map(r => {
          const intFilled = r.internalStudents !== undefined && r.internalStudents !== '';
          const extFilled = r.externalStudents !== undefined && r.externalStudents !== '';
          return {
            ...r,
            totalStudents: (intFilled || extFilled)
              ? String((Number(r.internalStudents) || 0) + (Number(r.externalStudents) || 0))
              : (r.totalStudents || ''),
            takersCount: (intFilled || extFilled)
              ? `Internal: ${r.internalStudents || 0}, External: ${r.externalStudents || 0}`
              : (r.takersCount || '')
          };
        }),
      };

      const cleanedSection7Data = {
        partialDelivery: cleanForSubmit(formData.partialDelivery),
        industrialVisits: cleanForSubmit(formData.industrialVisits),
        facultyInternships: cleanForSubmit(formData.facultyInternships),
        employerEngagement: cleanForSubmit(formData.employerEngagement),
      };

      const cleanedSection8Data = {
        projectPublications: cleanForSubmit(formData.projectPublications),
        hackathonMentoring: cleanForSubmit(formData.hackathonMentoring),
        startupSupport: cleanForSubmit(formData.startupSupport),
        studentExhibitions: cleanForSubmit(formData.studentExhibitions),
      };

      const cleanedSection9Data = {
        deptActivities: cleanForSubmit(formData.deptActivities),
        collegeActivities: cleanForSubmit(formData.collegeActivities),
        adminResponsibilities: cleanForSubmit(formData.adminResponsibilities),
      };

      const totalScoreToSubmit = scores?.grandTotal || 0;
      const targetDeptToSubmit = isMasterUser ? (masterAppraisalMode === 'AIDED' ? 'GENERAL' : masterAppraisalMode) : (user?.department || inferDepartmentFromEmail(user?.email || user?.personalEmail || '') || 'CSE');

      const response = await axios.post(
        `${API_BASE_URL}/appraisals`,
        {
          timeline: selectedTimeline,
          facultyName: user?.name || "Faculty Member",
          email: submissionEmail,
          department: targetDeptToSubmit,
          convertedScore: totalScoreToSubmit,
          appraisalStatus: 'Pending',
          isSubmitted: true,
          section1Data: cleanedSection1Data,
          section2Data: cleanedSection2Data,
          section3Data: cleanedSection3Data,
          section4Data: cleanedSection4Data,
          section5Data: cleanedSection5Data,
          section6Data: cleanedSection6Data,
          section7Data: cleanedSection7Data,
          section8Data: cleanedSection8Data,
          section9Data: cleanedSection9Data,
        },
        {
          withCredentials: true,
          headers: { Authorization: `Bearer ${activeToken}` },
        }
      );

      if (response.status !== 200 && response.status !== 201) {
        setSubmitError('Submission failed. Please try again.');
        setSubmitModalState({
          type: 'error',
          title: 'Submission Failed',
          message: 'Server returned error status. Please check your network connection and try again.',
          errorList: [],
        });
        return;
      }

      const isRegistrarUser = isRegistrarSubmissionRecord(user);
      const isHodPersonalUser = !isRegistrarUser && (isHodSubmissionRecord(user) || isDeanSubmissionRecord(user));
      setSubmitModalState({
        type: 'success',
        title: 'Annual Faculty Report Submitted Successfully! 🎉',
        message: isRegistrarUser
          ? `Your Annual Faculty Report for academic year ${selectedTimeline} has been successfully submitted and forwarded directly to the Principal for approval.`
          : isHodPersonalUser
            ? `Your HOD Annual Faculty Report for academic year ${selectedTimeline} has been successfully submitted and forwarded directly to IQAC and the Principal for review. Your submission is now officially recorded and locked for audit.`
            : `Your Annual Faculty Report for academic year ${selectedTimeline} has been successfully submitted and forwarded to your Head of Department. Your submission is now officially recorded and locked for review.`,
        errorList: [],
      });
      localStorage.removeItem(`draft_${draftUserKey}_${selectedTimeline}`);

      const transaction = response.data?.data;
      const resolvedSubmittedNonMarkable = typeof transaction?.nonMarkable === 'boolean'
        ? transaction.nonMarkable
        : isCurrentUserAided;
      const submittedSection = {
        ...formData,
        ...cleanedSection1Data,
        ...cleanedSection2Data,
        ...cleanedSection3Data,
        ...cleanedSection4Data,
        ...cleanedSection5Data,
        ...cleanedSection6Data,
        ...cleanedSection7Data,
        ...cleanedSection8Data,
        ...cleanedSection9Data,
        nonMarkable: resolvedSubmittedNonMarkable,
        isAidedSubmission: resolvedSubmittedNonMarkable,
        submittedAt: transaction?.submittedAt || new Date().toISOString(),
        appraisalStatus: transaction?.appraisalStatus || 'Pending',
        hodRemarks: transaction?.hodRemarks || '',
      };
      updateCurrentTimeline(() => submittedSection);

      // Push this submission into the shared HOD inbox (persists across sign-outs),
      // excluding test accounts and leadership self-appraisals that bypass HOD review.
      const inboxRecord = {
        id: `${submissionEmail}-${selectedTimeline}`,
        facultyName: user?.name || "Faculty Member",
        facultyEmail: submissionEmail,
        department: transaction?.department || targetDeptToSubmit,
        appraisalStatus: 'Pending',
        nonMarkable: resolvedSubmittedNonMarkable,
        isAidedSubmission: resolvedSubmittedNonMarkable,
        hodRemarks: '',
        section1Data: cleanedSection1Data,
        section2Data: cleanedSection2Data,
        section3Data: cleanedSection3Data,
        section4Data: cleanedSection4Data,
        section5Data: cleanedSection5Data,
        section6Data: cleanedSection6Data,
        section7Data: cleanedSection7Data,
        section8Data: cleanedSection8Data,
        section9Data: cleanedSection9Data,
        sectionData: submittedSection,
      };
      const isTestAccount = submissionEmail === 'deansiddharth@gmail.com' || submissionEmail === 'siddharthk@student.tce.edu';
      const bypassesHodInbox = isTestAccount || isHodPersonalUser || isRegistrarUser;
      if (!bypassesHodInbox) {
        pushRecordToInboxStorage(selectedTimeline, inboxRecord);
      }
      if (transaction) {
        setAppraisals((prev) => {
          const idx = prev.findIndex((rec) => rec.timeline === selectedTimeline && isSameUser(rec.email || rec.facultyEmail, user));
          if (idx === -1) return [...prev, transaction];
          const next = [...prev];
          next[idx] = transaction;
          return next;
        });
      }
      // Also reflect in HOD inbox state only for regular faculty accounts routed to HOD
      if (!bypassesHodInbox) {
        setHodInboxByTimeline((prev) => {
          const rows = prev[selectedTimeline] || [];
          const existingIdx = rows.findIndex((r) => isSameUser(r.facultyEmail || r.email, user));
          const updated = [...rows];
          if (existingIdx !== -1) {
            updated[existingIdx] = inboxRecord;
          } else {
            updated.push(inboxRecord);
          }
          return { ...prev, [selectedTimeline]: updated };
        });
      }

      await syncHistoryFromCloud(user, effectiveRole, isRegistrar ? selectedDeptFilter : user.department);
      setSubmitSuccess('Annual Faculty Report saved and submitted successfully.');
      setActiveView('overview');
    } catch (err) {
      console.error("Submission catch triggered:", err);
      
      // FIREWALL INTERCEPTION: Catch 401 Unauthorized or expired pass responses
      if (err?.response?.status === 423) {
        backupCurrentDraft();
        const lockedMsg = err?.response?.data?.message || 'Appraisal form is locked by the administration.';
        setFormFreezeState((prev) => {
          const next = { ...prev, loaded: true, frozen: true, editable: false, message: lockedMsg };
          formFreezeRef.current = next;
          return next;
        });
        setSubmitModalState({
          type: 'warning',
          title: 'Appraisal Form Locked',
          message: lockedMsg,
          errorList: [],
        });
        setSubmitError(lockedMsg);
      } else if (err.response?.status === 401 || err.message?.includes("token") || err.response?.data?.message?.includes("token")) {
        backupCurrentDraft(); // Secure the state instantly
        setSubmitModalState({
          type: 'error',
          title: 'Session Security Pass Expired',
          message: "🔒 Session Security Pass Expired! To protect your work, your report has been fully backed up offline. Please click 'Sign Out', log back in immediately via Google, and click Submit again.",
          errorList: [],
        });
        setSubmitError("Session expired. Please sign out and sign in again.");
      } else {
        const responseData = err?.response?.data;
        const msg = responseData?.message || err.message || 'Unable to submit report.';
        setSubmitModalState({
          type: 'error',
          title: 'Submission Failed',
          message: `Submission failed: ${msg}. Please check your internet connection and try again.`,
          errorList: [],
        });
        setSubmitError(`Submission failed: ${msg}`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const openInboxRecord = (record) => {
    if (!record) return;
    setSelectedInboxRecordId(record.id || record._id || '');
    setHodFeedbackDraft(record.sectionData?.hodRemarks || record.hodRemarks || '');
  };

  const closeInboxRecord = () => {
    setSelectedInboxRecordId('');
    setHodFeedbackDraft('');
  };

  const updateInboxRecordStatus = (status) => {
    if (!selectedInboxRecordId) {
      return;
    }

    setHodInboxByTimeline((previous) => ({
      ...previous,
      [selectedTimeline]: (previous[selectedTimeline] || []).map((record) =>
        record.id === selectedInboxRecordId
          ? {
              ...record,
              sectionData: {
                ...record.sectionData,
                appraisalStatus: status,
                hodRemarks: status === 'Not Approved' ? hodFeedbackDraft : '',
              },
            }
          : record
      ),
    }));
  };

  const processHodReviewAction = async (statusUpdateValue) => {
    if (!selectedReviewAppraisal) return;
    
    let activeToken = getAuthToken() || user?.token;
    if (!activeToken) {
      const storedProfile = localStorage.getItem('tce_appraisal_user');
      if (storedProfile) {
        try { activeToken = JSON.parse(storedProfile)?.token; } catch (e) { activeToken = null; }
      }
    }

    if (!activeToken) {
      alert("🔒 Authorization session expired. Please sign out and log back in.");
      return;
    }

    try {
      const targetId = selectedReviewAppraisal._id || selectedReviewAppraisal.id;
      
      console.log(`📡 Sending [${statusUpdateValue}] validation to database for Document ID: ${targetId}`);

      // Calculate the final evaluated grand total score with HoD manual overrides across all 9 sections
      const fullReviewData = flattenAppraisalRecord(selectedReviewAppraisal);
      const finalEvalScore = computeEffectiveScores(fullReviewData, hodSubsectionScores, fullReviewData.department || selectedReviewAppraisal.department).grandTotal;

      // 1. Single network dispatch to update the record in our MongoDB Atlas Cluster
      await axios.post(`${API_BASE_URL}/appraisals/review`, {
        id: targetId,
        appraisalStatus: statusUpdateValue,
        hodRemarks: hodRemarksInput || "",
        subsectionRemarks: hodSubsectionRemarks || {},
        hodSubsectionScores: hodSubsectionScores || {},
        finalScore: finalEvalScore,
        convertedScore: finalEvalScore
      }, {
        headers: { Authorization: `Bearer ${activeToken}` },
        withCredentials: true
      });

      alert(`✔ Appraisal status successfully updated to [${statusUpdateValue}] and recorded to the faculty's profile!`);

      // 2. CRITICAL SYNC HOOK: Force a clean re-fetch from the cloud to update active dashboard table rows live
      await syncHistoryFromCloud(user, effectiveRole, isRegistrar ? selectedDeptFilter : user.department);

      // 3. Clear review workbench parameters and return smoothly to dashboard view
      setSelectedReviewAppraisal(null);
      setSelectedAppraisal(null);
      setHodRemarksInput('');
    } catch (err) {
      console.error("❌ HOD APPRAISAL REVIEW ACTION FAULT:", err);
      alert(`Review transmission dropped: ${err.response?.data?.message || err.message}`);
    }
  };

  const handlePrincipalEndorse = async (targetId, remarks, facultyEmail, timeline) => {
    let activeToken = getAuthToken() || user?.token;
    if (!activeToken) {
      const storedProfile = localStorage.getItem('tce_appraisal_user');
      if (storedProfile) {
        try { activeToken = JSON.parse(storedProfile)?.token; } catch (e) { activeToken = null; }
      }
    }

    if (!activeToken) {
      alert("🔒 Authorization session expired. Please sign out and log back in.");
      return;
    }

    try {
      await axios.post(`${API_BASE_URL}/appraisals/endorse`, {
        id: targetId,
        remarks: remarks || "",
        email: facultyEmail,
        timeline: timeline,
      }, {
        headers: { Authorization: `Bearer ${activeToken}` },
        withCredentials: true
      });

      alert("🎓 Appraisal successfully ratified and permanently locked for institutional audit!");
      await syncHistoryFromCloud(user, effectiveRole, (isPrincipal || isRegistrar) ? selectedDeptFilter : user.department);
      setSelectedReviewAppraisal(null);
      setSelectedAppraisal(null);
    } catch (err) {
      console.error("❌ PRINCIPAL ENDORSEMENT FAULT:", err);
      alert(`Endorsement transmission dropped: ${err.response?.data?.message || err.message}`);
    }
  };

  const handleDeleteAppraisalRecord = async (targetRowId) => {
    if (!window.confirm("⚠️ Warning: Are you absolutely sure you want to permanently purge this appraisal record from the cloud database? This cannot be undone.")) return;
    const activeToken = getAuthToken() || user?.token;
    if (!activeToken) return;

    try {
      await axios.post(`${API_BASE_URL}/appraisals/delete`, { id: targetRowId }, {
        headers: { Authorization: `Bearer ${activeToken}` },
        withCredentials: true
      });
      alert("🗑️ Appraisal record permanently purged from database cluster!");
      await syncHistoryFromCloud(user, effectiveRole, isRegistrar ? selectedDeptFilter : user.department); // Dynamically refresh rows live
    } catch (err) {
      alert("Failed to remove document line item from server.");
    }
  };

  const updateCurrentTimeline = (updater) => {
    hasUserEditedRef.current.add(selectedTimeline);
    setWorkspaceByTimeline((previousState) => ({
      ...previousState,
      [selectedTimeline]: updater(
        previousState[selectedTimeline] || createEmptySectionState()
      ),
    }));
  };

  const addArrayRow = (key, template) => {
    updateCurrentTimeline((current) => ({
      ...current,
      [key]: [...(current[key] || []), { id: createRowId(), ...template }],
    }));
  };

  const updateArrayRow = (key, rowId, field, value) => {
    updateCurrentTimeline((current) => {
      let existingRows = current[key];
      if (key === 'mentoring') {
        if (!Array.isArray(existingRows) || existingRows.length === 0) {
          existingRows = [{ id: rowId || 'mentoring-1', menteeCount: '', batch: '', description: '', evidenceLink: '' }];
        }
      }
      return {
        ...current,
        [key]: (existingRows || []).map((row) => {
          if (row.id !== rowId) return row;
          const updated = { ...row, [field]: value };
          if (field === 'isTillDate' && Boolean(value)) {
            updated.toDate = '';
          }
          if (key === 'fdpAttended') {
            if (field === 'dateRange' || field === 'endDate') {
              updated.duration = calculateInclusiveDays(updated.dateRange, updated.endDate);
            }
          } else if (key === 'programsOrganized') {
            if (field === 'dateRange' || field === 'endDate') {
              updated.days = calculateInclusiveDays(updated.dateRange, updated.endDate);
            }
          } else if (key === 'visitingPositions') {
            if (field === 'fromDate' || field === 'toDate') {
              updated.duration = (updated.fromDate && updated.toDate)
                ? calculateInclusiveDays(updated.fromDate, updated.toDate)
                : '';
            }
          } else if (key === 'researchProjects') {
            if (field === 'status' && value !== 'Completed') {
              updated.completedDate = '';
            }
          } else if (key === 'moocDeveloped') {
            if (field === 'internalStudents' || field === 'externalStudents') {
              const intVal = Number(updated.internalStudents || 0);
              const extVal = Number(updated.externalStudents || 0);
              const hasInt = updated.internalStudents !== '' && updated.internalStudents !== undefined;
              const hasExt = updated.externalStudents !== '' && updated.externalStudents !== undefined;
              updated.totalStudents = (hasInt || hasExt) ? String(intVal + extVal) : '';
            }
          }
          const startKey = updated.startDate !== undefined ? 'startDate' : updated.dateRange !== undefined ? 'dateRange' : updated.fromDate !== undefined ? 'fromDate' : null;
          const endKey = updated.endDate !== undefined ? 'endDate' : updated.toDate !== undefined ? 'toDate' : null;
          if (startKey && endKey && field === startKey && updated[endKey]) {
            const sIso = parseDateStringToIso(updated[startKey]);
            const eIso = parseDateStringToIso(updated[endKey]);
            if (sIso && sIso !== 'invalid' && eIso && eIso !== 'invalid' && eIso < sIso) {
              updated[endKey] = '';
              if (key === 'fdpAttended') {
                updated.duration = '';
              } else if (key === 'programsOrganized') {
                updated.days = '';
              } else if (key === 'visitingPositions') {
                updated.duration = '';
              }
            }
          }
          return updated;
      }),
    };
  });
};

  const removeArrayRow = (key, rowId) => {
    updateCurrentTimeline((current) => ({
      ...current,
      [key]: (current[key] || []).filter((row) => row.id !== rowId),
    }));
  };

  const updateMentoringField = (field, value) => {
    updateCurrentTimeline((current) => ({
      ...current,
      mentoring: {
        ...current.mentoring,
        [field]: value,
      },
    }));
  };

  const updateNestedField = (parentKey, field, value) => {
    updateCurrentTimeline((current) => ({
      ...current,
      [parentKey]: {
        ...(current[parentKey] || {}),
        [field]: value,
      },
    }));
  };


  // â”€â”€ Excel export â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // ————————————————————————————————————————————————————————————————
  const exportToPDF = useCallback(() => {
    const section = workspaceByTimeline[selectedTimeline] || createEmptySectionState();
    const effScores = scores || computeEffectiveScores(section, activeTimelineRecord?.hodSubsectionScores || {}, activeDept);
    exportAppraisalToPDF({
      user,
      timeline: selectedTimeline,
      sectionData: section,
      scores: effScores,
      record: activeTimelineRecord || {},
      isAided: isCurrentUserAided,
    });
  }, [workspaceByTimeline, selectedTimeline, user, scores, activeTimelineRecord, activeDept, isCurrentUserAided]);

  const exportToExcel = useCallback(() => {
    const section = workspaceByTimeline[selectedTimeline] || createEmptySectionState();
    exportAppraisalToExcel({
      user,
      timeline: selectedTimeline,
      sectionData: section,
      scores,
      record: activeTimelineRecord || {},
      isAided: isCurrentUserAided,
    });
  }, [workspaceByTimeline, selectedTimeline, user, scores, activeTimelineRecord, isCurrentUserAided]);

  const scoreboardItems = isArch ? [
    { label: '1.1 Courses Handled', value: scores.coursesHandled ?? scores.sub1_1 ?? 0, max: 8 },
    { label: '1.2 Course File', value: scores.courseFile ?? scores.sub1_2 ?? 0, max: 5 },
    { label: '1.3 Course Design', value: scores.coursesDesigned ?? scores.sub1_3 ?? 0, max: 5 },
    { label: '1.4 Value-Added', value: scores.valueAdded ?? scores.sub1_4 ?? 0, max: 4 },
    { label: '1.5.1 Innovative Teaching Methods', value: scores.sub1_5_1 ?? scores.sub1_5 ?? 0, max: 5 },
    { label: '1.5.2 Studio Based Teaching and Design Education', value: scores.sub1_5_2 ?? 0, max: 3 },
    { label: '1.6 Educational Tours & Case Studies', value: scores.academicCollaborations ?? scores.sub1_6 ?? 0, max: 4 },
    { label: '1.7 Mentoring System', value: scores.mentoring ?? scores.sub1_7 ?? 0, max: 2 },
    { label: '1.8 NPTEL Certifications', value: scores.certifications ?? scores.sub1_8 ?? 0, max: 4 },
    { label: '1.9 Student Feedback', value: scores.studentFeedback ?? scores.sub1_9 ?? 0, max: 4 },
    { label: '1.10 Result Analysis', value: scores.resultAnalysis ?? scores.sub1_10 ?? 0, max: 3 },
    { label: '1.11 CO Attainment %', value: scores.coAttainment ?? scores.sub1_11 ?? 0, max: 3 },
  ] : [
    { label: '1.1 Courses Handled', value: scores.coursesHandled ?? scores.sub1_1 ?? 0, max: 8 },
    { label: '1.2 Course File', value: scores.courseFile ?? scores.sub1_2 ?? 0, max: 5 },
    { label: '1.3 Course Design', value: scores.coursesDesigned ?? scores.sub1_3 ?? 0, max: 5 },
    { label: '1.4 Value-Added', value: scores.valueAdded ?? scores.sub1_4 ?? 0, max: 4 },
    { label: '1.5 Innovative Methods', value: scores.innovativeMethods ?? scores.sub1_5 ?? 0, max: 5 },
    { label: '1.6 Academic Collaborations', value: scores.academicCollaborations ?? scores.sub1_6 ?? 0, max: 4 },
    { label: '1.7 Mentoring System', value: scores.mentoring ?? scores.sub1_7 ?? 0, max: 2 },
    { label: '1.8 NPTEL Certifications', value: scores.certifications ?? scores.sub1_8 ?? 0, max: 4 },
    { label: '1.9 Student Feedback', value: scores.studentFeedback ?? scores.sub1_9 ?? 0, max: 4 },
    { label: '1.10 Result Analysis', value: scores.resultAnalysis ?? scores.sub1_10 ?? 0, max: 5 },
    { label: '1.11 CO Attainment %', value: scores.coAttainment ?? scores.sub1_11 ?? 0, max: 4 },
  ];

  const renderOverview = () => {
    // Tally counts across all workflow concepts for the active department/timeline scope
    const statusCounts = { ALL: 0, SUBMITTED: 0, DRAFT: 0, PENDING: 0, APPROVED: 0, IQAC_APPROVED: 0, RATIFIED: 0 };
    
    // Two-level classification helpers for IQAC & Principal
    const isDraftRecord = (r) => String(r.appraisalStatus || '').toUpperCase().trim() === 'DRAFT' || Boolean(r.isDraft);
    const isAidedRow = (r) => isNonMarkableAppraisal(r);
    const isHodSubmissionRow = isHodSubmissionRecord;
    const isRegistrarSubmissionRow = isRegistrarSubmissionRecord;
    const isDeanSubmissionRow = isDeanSubmissionRecord;
    const isRegularFacultyRow = (r) => !isHodSubmissionRow(r) && !isDeanSubmissionRow(r) && !isRegistrarSubmissionRow(r);
    const isAidedPendingHodRow = (r) => isAidedRow(r) && !isDraftRecord(r) && isRegularFacultyRow(r) && !isHodApprovedOrLater(r);
    const isAidedReadyForAuthority = (r) => isAidedRow(r) && !isDraftRecord(r) && !isApprovedByActiveAuthority(r) && !isAidedPendingHodRow(r);
    const isAidedApproved = (r) => isAidedRow(r) && !isDraftRecord(r) && isApprovedByActiveAuthority(r);
    const isRegularDraftRecord = (r) => isDraftRecord(r) && isRegularFacultyRow(r);
    const isApprovedByHod = (r) => !isDraftRecord(r) && isRegularFacultyRow(r) && isHodApprovedOrLater(r);
    const isPendingByHod = (r) => !isDraftRecord(r) && isRegularFacultyRow(r) && !isHodApprovedOrLater(r);
    const isLeadershipApproved = (r) => !isDraftRecord(r) && isRegularFacultyRow(r) && isIqacApprovedRecord(r);
    const isLeadershipPending = (r) => !isDraftRecord(r) && isRegularFacultyRow(r) && isHodApprovedOrLater(r) && !isIqacApprovedRecord(r);
    const isHodDirectPending = (r) => !isDraftRecord(r) && isHodSubmissionRow(r) && !isApprovedByActiveAuthority(r);
    const isHodDirectApproved = (r) => !isDraftRecord(r) && isHodSubmissionRow(r) && isApprovedByActiveAuthority(r);
    const isHodDirectDraft = (r) => isDraftRecord(r) && isHodSubmissionRow(r);
    const isDeanDirectPending = (r) => !isDraftRecord(r) && isDeanSubmissionRow(r) && !isApprovedByActiveAuthority(r);
    const isDeanDirectApproved = (r) => !isDraftRecord(r) && isDeanSubmissionRow(r) && isApprovedByActiveAuthority(r);
    const isDeanDirectDraft = (r) => isDraftRecord(r) && isDeanSubmissionRow(r);
    const isRegistrarDirectPending = (r) => !isDraftRecord(r) && isRegistrarSubmissionRow(r) && !isApprovedByActiveAuthority(r);
    const isRegistrarDirectApproved = (r) => !isDraftRecord(r) && isRegistrarSubmissionRow(r) && isApprovedByActiveAuthority(r);
    const isRegistrarDirectDraft = (r) => isDraftRecord(r) && isRegistrarSubmissionRow(r);

    const hodCounts = {
      HOD_APPROVED: 0,
      HOD_PENDING: 0,
      DRAFT: 0,
      TOTAL: 0
    };
    const yourCounts = {
      PENDING_REVIEW: 0,
      APPROVED: 0,
      TOTAL: 0
    };
    const hodSubmissionCounts = {
      PENDING_REVIEW: 0,
      APPROVED: 0,
      DRAFT: 0,
      TOTAL: 0
    };
    const deanSubmissionCounts = {
      PENDING_REVIEW: 0,
      APPROVED: 0,
      DRAFT: 0,
      TOTAL: 0
    };
    const registrarSubmissionCounts = {
      PENDING_REVIEW: 0,
      APPROVED: 0,
      DRAFT: 0,
      TOTAL: 0
    };
    const aidedSubmissionCounts = {
      SUBMITTED: 0,
      PENDING_HOD: 0,
      PENDING_REVIEW: 0,
      APPROVED: 0,
      DRAFT: 0,
      TOTAL: 0
    };
    const aidedInboxCount = selectedInboxRows.filter((row) => !row.iqacExcluded && isAidedRow(row)).length;

    if (isIQAC || isPrincipal) {
      const rawFrom = iqacScoreFrom === '' ? 0 : Number(iqacScoreFrom);
      const rawTo = iqacScoreTo === '' ? 200 : Number(iqacScoreTo);
      const safeFrom = isNaN(rawFrom) ? 0 : Math.max(0, Math.min(200, rawFrom));
      const safeTo = isNaN(rawTo) ? 200 : Math.max(0, Math.min(200, rawTo));
      const countMinBound = Math.min(safeFrom, safeTo);
      const countMaxBound = Math.max(safeFrom, safeTo);
      const hasActiveScoreRange = countMinBound > 0 || countMaxBound < 200;

      const baseRowsForCounts = selectedInboxRows.filter((row) => {
        if (row.iqacExcluded) return false;
        if (!hasActiveScoreRange) return true;
        const totalScore = Number(row.totalScore ?? row.convertedScore) || 0;
        return totalScore >= countMinBound && totalScore <= countMaxBound;
      });

      baseRowsForCounts.forEach((row) => {
        if (isHodSubmissionRow(row)) {
          if (isDraftRecord(row)) {
            hodSubmissionCounts.DRAFT++;
          } else if (isApprovedByActiveAuthority(row)) {
            hodSubmissionCounts.APPROVED++;
          } else {
            hodSubmissionCounts.PENDING_REVIEW++;
          }
          return;
        }
        if (isRegistrarSubmissionRow(row)) {
          if (isDraftRecord(row)) {
            registrarSubmissionCounts.DRAFT++;
          } else if (isApprovedByActiveAuthority(row)) {
            registrarSubmissionCounts.APPROVED++;
          } else {
            registrarSubmissionCounts.PENDING_REVIEW++;
          }
          return;
        }
        if (isDeanSubmissionRow(row)) {
          if (isDraftRecord(row)) {
            deanSubmissionCounts.DRAFT++;
          } else if (isApprovedByActiveAuthority(row)) {
            deanSubmissionCounts.APPROVED++;
          } else {
            deanSubmissionCounts.PENDING_REVIEW++;
          }
          return;
        }
        if (isDraftRecord(row)) {
          hodCounts.DRAFT++;
          return;
        }
        if (isApprovedByHod(row)) {
          hodCounts.HOD_APPROVED++;
          if (isLeadershipApproved(row)) {
            yourCounts.APPROVED++;
          } else {
            yourCounts.PENDING_REVIEW++;
          }
        } else if (isPendingByHod(row)) {
          hodCounts.HOD_PENDING++;
        }
      });
      hodCounts.TOTAL = hodCounts.HOD_APPROVED + hodCounts.HOD_PENDING + hodCounts.DRAFT;
      yourCounts.TOTAL = yourCounts.PENDING_REVIEW + yourCounts.APPROVED;
      hodSubmissionCounts.TOTAL = hodSubmissionCounts.PENDING_REVIEW + hodSubmissionCounts.APPROVED + hodSubmissionCounts.DRAFT;
      deanSubmissionCounts.TOTAL = deanSubmissionCounts.PENDING_REVIEW + deanSubmissionCounts.APPROVED + deanSubmissionCounts.DRAFT;
      registrarSubmissionCounts.TOTAL = registrarSubmissionCounts.PENDING_REVIEW + registrarSubmissionCounts.APPROVED + registrarSubmissionCounts.DRAFT;

      selectedInboxRows.forEach((row) => {
        if (row.iqacExcluded || !isAidedRow(row)) return;
        if (isDraftRecord(row)) {
          aidedSubmissionCounts.DRAFT++;
        } else {
          aidedSubmissionCounts.SUBMITTED++;
          if (isAidedPendingHodRow(row)) {
            aidedSubmissionCounts.PENDING_HOD++;
          } else if (isApprovedByActiveAuthority(row)) {
            aidedSubmissionCounts.APPROVED++;
          } else {
            aidedSubmissionCounts.PENDING_REVIEW++;
          }
        }
      });
      aidedSubmissionCounts.TOTAL = aidedSubmissionCounts.SUBMITTED + aidedSubmissionCounts.DRAFT;

      // Populate statusCounts for live summary cards
      statusCounts.ALL = baseRowsForCounts.filter(r => !isDraftRecord(r) && isRegularFacultyRow(r)).length;
      statusCounts.APPROVED = yourCounts.APPROVED;
      statusCounts.PENDING = yourCounts.PENDING_REVIEW;
      statusCounts.DRAFT = hodCounts.DRAFT;
    } else {
      const baseNonIqacRows = aidedOnlyFilter ? selectedInboxRows.filter(isAidedRow) : selectedInboxRows;
      baseNonIqacRows.forEach((row) => {
        const apStatus = (row.appraisalStatus || 'Pending').toUpperCase().trim();
        const prStatus = (row.principalApprovalStatus || '').toUpperCase().trim();
        if (apStatus === 'DRAFT') {
          statusCounts.DRAFT++;
        } else {
          statusCounts.SUBMITTED++;
          if (apStatus === 'APPROVED' || apStatus.includes('IQAC') || apStatus === 'RATIFIED' || prStatus === 'RATIFIED') {
            statusCounts.APPROVED++;
          } else {
            statusCounts.PENDING++;
          }
        }

        if (isIqacApprovedRecord(row)) statusCounts.IQAC_APPROVED++;
        if (prStatus === 'RATIFIED' || apStatus === 'RATIFIED') statusCounts.RATIFIED++;
      });
      statusCounts.ALL = baseNonIqacRows.length;
    }

    let displayInboxRows = (aidedOnlyFilter && !((isIQAC || isPrincipal) && leadershipTopBox === 'AIDED_SUBMISSIONS'))
      ? selectedInboxRows.filter(isAidedRow)
      : selectedInboxRows;

    if (isIQAC || isPrincipal) {
      if (leadershipTopBox === 'HOD_APPROVALS') {
        if (hodApprovalsTab === 'HOD_APPROVED') {
          displayInboxRows = displayInboxRows.filter(isApprovedByHod);
        } else if (hodApprovalsTab === 'HOD_PENDING') {
          displayInboxRows = displayInboxRows.filter(isPendingByHod);
        } else if (hodApprovalsTab === 'DRAFT') {
          displayInboxRows = displayInboxRows.filter(isRegularDraftRecord);
        }
      } else if (leadershipTopBox === 'YOUR_APPROVALS') {
        if (yourApprovalsTab === 'PENDING_REVIEW') {
          displayInboxRows = displayInboxRows.filter(isLeadershipPending);
        } else if (yourApprovalsTab === 'APPROVED') {
          displayInboxRows = displayInboxRows.filter(isLeadershipApproved);
        }
      } else if (leadershipTopBox === 'HOD_SUBMISSIONS') {
        if (yourApprovalsTab === 'PENDING_REVIEW') {
          displayInboxRows = displayInboxRows.filter(isHodDirectPending);
        } else if (yourApprovalsTab === 'APPROVED') {
          displayInboxRows = displayInboxRows.filter(isHodDirectApproved);
        } else if (yourApprovalsTab === 'DRAFT') {
          displayInboxRows = displayInboxRows.filter(isHodDirectDraft);
        }
      } else if (leadershipTopBox === 'DEAN_SUBMISSIONS') {
        if (yourApprovalsTab === 'PENDING_REVIEW') {
          displayInboxRows = displayInboxRows.filter(isDeanDirectPending);
        } else if (yourApprovalsTab === 'APPROVED') {
          displayInboxRows = displayInboxRows.filter(isDeanDirectApproved);
        } else if (yourApprovalsTab === 'DRAFT') {
          displayInboxRows = displayInboxRows.filter(isDeanDirectDraft);
        }
      } else if (leadershipTopBox === 'REGISTRAR_SUBMISSIONS') {
        if (yourApprovalsTab === 'PENDING_REVIEW') {
          displayInboxRows = displayInboxRows.filter(isRegistrarDirectPending);
        } else if (yourApprovalsTab === 'APPROVED') {
          displayInboxRows = displayInboxRows.filter(isRegistrarDirectApproved);
        } else if (yourApprovalsTab === 'DRAFT') {
          displayInboxRows = displayInboxRows.filter(isRegistrarDirectDraft);
        }
      } else if (leadershipTopBox === 'AIDED_SUBMISSIONS') {
        if (aidedSubTab === 'SUBMITTED') {
          displayInboxRows = displayInboxRows.filter((r) => isAidedRow(r) && !isDraftRecord(r));
        } else if (aidedSubTab === 'PENDING_HOD') {
          displayInboxRows = displayInboxRows.filter(isAidedPendingHodRow);
        } else if (aidedSubTab === 'PENDING_REVIEW') {
          displayInboxRows = displayInboxRows.filter(isAidedReadyForAuthority);
        } else if (aidedSubTab === 'APPROVED') {
          displayInboxRows = displayInboxRows.filter(isAidedApproved);
        } else if (aidedSubTab === 'DRAFT') {
          displayInboxRows = displayInboxRows.filter((r) => isAidedRow(r) && isDraftRecord(r));
        }
      } else {
        displayInboxRows = [];
      }
    } else {
      const effectiveStatusFilter = (isHod && leadershipStatusFilter === 'DRAFT') ? 'ALL' : leadershipStatusFilter;
      if (effectiveStatusFilter !== 'ALL') {
        displayInboxRows = displayInboxRows.filter((row) => {
          const apStatus = (row.appraisalStatus || 'Pending').toUpperCase().trim();
          const prStatus = (row.principalApprovalStatus || '').toUpperCase().trim();
          if (effectiveStatusFilter === 'DRAFT') return apStatus === 'DRAFT';
          if (effectiveStatusFilter === 'SUBMITTED') return apStatus !== 'DRAFT';
          if (effectiveStatusFilter === 'PENDING') return apStatus === 'PENDING' || apStatus === 'PENDING REVIEW' || ['NOT APPROVED', 'FIX NEEDED', 'REJECTED'].includes(apStatus) || !apStatus;
          if (effectiveStatusFilter === 'APPROVED') return apStatus === 'APPROVED' || apStatus.includes('IQAC') || apStatus === 'RATIFIED' || prStatus === 'RATIFIED';
          if (effectiveStatusFilter === 'IQAC_APPROVED') return isIqacApprovedRecord(row);
          if (effectiveStatusFilter === 'RATIFIED') return prStatus === 'RATIFIED' || apStatus === 'RATIFIED';
          return true;
        });
      }
      if ((isRegistrar || isMasterUser) && !isHod && iqacStatusWorkflowFilter !== 'ALL') {
        displayInboxRows = displayInboxRows.filter((row) => {
          if (isDraftRecord(row)) return false;
          if (iqacStatusWorkflowFilter === 'APPROVED') return isHodApprovedOrLater(row);
          if (iqacStatusWorkflowFilter === 'PENDING') return !isHodApprovedOrLater(row);
          return true;
        });
      }
    }

    // Score Filter for HoD, IQAC & Principal (bypassed when Aided-only filter or Aided sector is active)
    if (isIQAC || isPrincipal) {
      if (leadershipTopBox !== 'AIDED_SUBMISSIONS' && !aidedOnlyFilter) {
        const rawFrom = iqacScoreFrom === '' ? 0 : Number(iqacScoreFrom);
        const rawTo = iqacScoreTo === '' ? 200 : Number(iqacScoreTo);
        const safeFrom = isNaN(rawFrom) ? 0 : Math.max(0, Math.min(200, rawFrom));
        const safeTo = isNaN(rawTo) ? 200 : Math.max(0, Math.min(200, rawTo));
        const minBound = Math.min(safeFrom, safeTo);
        const maxBound = Math.max(safeFrom, safeTo);
        if (minBound > 0 || maxBound < 200) {
          displayInboxRows = displayInboxRows.filter((row) => {
            const totalScore = Number(row.totalScore ?? row.convertedScore) || 0;
            return totalScore >= minBound && totalScore <= maxBound;
          });
        }
      }
    } else if (isHod && !aidedOnlyFilter) {
      const safeN = isNaN(Number(hodScoreSliderValue)) ? 200 : Number(hodScoreSliderValue);
      if (hodScoreFilterMode === 'all') {
        // All Scores: shows all records, ignores slider value
      } else if (hodScoreFilterMode === 'min') {
        displayInboxRows = displayInboxRows.filter((row) => (Number(row.totalScore) || 0) >= safeN);
      } else if (hodScoreFilterMode === 'exact') {
        displayInboxRows = displayInboxRows.filter((row) => (Number(row.totalScore) || 0) === safeN);
      } else {
        // Default behavior (0 to given value): score between 0 and N (score <= N)
        // At slider = 200, ALL records must be shown
        if (safeN < 200) {
          displayInboxRows = displayInboxRows.filter((row) => {
            const totalScore = Number(row.totalScore) || 0;
            return totalScore >= 0 && totalScore <= safeN;
          });
        }
      }
    } else if ((isRegistrar || isMasterUser) && !aidedOnlyFilter) {
      if (iqacScoreFilterMode === 'min') {
        const target = Number(iqacTargetScoreFilter) || 0;
        displayInboxRows = displayInboxRows.filter((row) => (Number(row.totalScore ?? row.convertedScore) || 0) >= target);
      } else if (iqacScoreFilterMode === 'exact') {
        const target = Number(iqacTargetScoreFilter) || 0;
        displayInboxRows = displayInboxRows.filter((row) => (Number(row.totalScore ?? row.convertedScore) || 0) === target);
      } else if (iqacScoreFilterMode === 'range') {
        const rawFrom = iqacScoreFrom === '' ? 0 : Number(iqacScoreFrom);
        const rawTo = iqacScoreTo === '' ? 200 : Number(iqacScoreTo);
        const safeFrom = isNaN(rawFrom) ? 0 : Math.max(0, Math.min(200, rawFrom));
        const safeTo = isNaN(rawTo) ? 200 : Math.max(0, Math.min(200, rawTo));
        const minBound = Math.min(safeFrom, safeTo);
        const maxBound = Math.max(safeFrom, safeTo);
        displayInboxRows = displayInboxRows.filter((row) => {
          const totalScore = Number(row.totalScore ?? row.convertedScore) || 0;
          return totalScore >= minBound && totalScore <= maxBound;
        });
      }
    }

    if (isIQAC || isPrincipal) {
      displayInboxRows = displayInboxRows.filter((row) => !row.iqacExcluded);
    }

    const activeAuthoritySubTab = leadershipTopBox === 'AIDED_SUBMISSIONS' ? aidedSubTab : yourApprovalsTab;
    const isDirectApprovalBox = ['YOUR_APPROVALS', 'HOD_SUBMISSIONS', 'DEAN_SUBMISSIONS', 'REGISTRAR_SUBMISSIONS', 'AIDED_SUBMISSIONS'].includes(leadershipTopBox);
    const isBulkSelectAllowed = (isIQAC || isPrincipal)
      ? (isDirectApprovalBox && ['PENDING_REVIEW', 'APPROVED'].includes(activeAuthoritySubTab))
      : false;
    const isRowSelectable = (row) => {
      if (isIQAC || isPrincipal) {
        if (!isDirectApprovalBox) return false;
        if (leadershipTopBox === 'AIDED_SUBMISSIONS') {
          if (aidedSubTab === 'PENDING_REVIEW') return isAidedReadyForAuthority(row);
          if (aidedSubTab === 'APPROVED') return isAidedApproved(row);
          return false;
        }
        if (yourApprovalsTab === 'PENDING_REVIEW') return !isDraftRecord(row) && !isApprovedByActiveAuthority(row);
        if (yourApprovalsTab === 'APPROVED') return !isDraftRecord(row) && isApprovedByActiveAuthority(row);
        return false;
      }
      return false;
    };
    const selectableInboxRows = displayInboxRows.filter(isRowSelectable);

    const handleExportRosterCSV = () => {
      const roleLabel = isPrincipal
        ? 'Principal'
        : isIQAC
          ? 'IQAC'
          : isRegistrar
            ? 'Registrar'
            : isHod
              ? `HOD_${user?.department || 'Dept'}`
              : 'Review';
      const deptScope = isHod && !isIQAC && !isPrincipal && !isRegistrar
        ? (user?.department || 'Dept')
        : (selectedDeptFilter || 'ALL');

      if (activeReviewTab === 'non_logged') {
        const q = nonLoggedSearch.trim().toLowerCase();
        const filteredRows = nonLoggedFacultyRows.filter((r) =>
          (!aidedOnlyFilter || isAidedFacultyRecord(r)) && (
            !q ||
            (r.name || '').toLowerCase().includes(q) ||
            (r.email || '').toLowerCase().includes(q) ||
            (r.department || '').toLowerCase().includes(q) ||
            (r.designation || '').toLowerCase().includes(q)
          )
        );
        const headers = ['S.No', 'Department', 'Faculty Name', 'Designation', 'Email', 'Academic Year', 'Status'];
        const csvRows = [headers.join(',')];
        filteredRows.forEach((r, idx) => {
          csvRows.push([
            idx + 1,
            `"${r.department || ''}"`,
            `"${String(r.name || '').replace(/"/g, '""')}"`,
            `"${String(r.designation || '').replace(/"/g, '""')}"`,
            `"${r.email || ''}"`,
            `"${selectedTimeline}"`,
            '"Not Logged In / Not Started"'
          ].join(','));
        });
        const csvContent = '\uFEFF' + csvRows.join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `${roleLabel}_Non_Logged_Faculty_${deptScope}_${selectedTimeline}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        return;
      }

      const headers = [
        'S.No',
        'Faculty Name',
        'Designation',
        'Faculty Email',
        'Department',
        'Category',
        'Academic Year',
        'Date Submitted',
        'Final Score (/200)',
        'HoD Status',
        'IQAC Status',
        'Principal Status',
        'HoD Remarks',
        'IQAC Audit Remarks'
      ];
      const csvRows = [headers.join(',')];

      displayInboxRows.forEach((row, idx) => {
        const rawDate = row.submittedAt || row.createdAt || row.updatedAt;
        const formattedDate = rawDate && !isNaN(new Date(rawDate).getTime())
          ? new Date(rawDate).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
          : '—';
        const isAidedCsv = isAidedRow(row);
        const totalScore = Number(row.totalScore ?? row.convertedScore) || 0;
        const category = isRegistrarSubmissionRecord(row)
          ? 'Registrar'
          : isDeanSubmissionRecord(row)
            ? 'Dean'
            : isHodSubmissionRecord(row)
              ? 'HOD'
              : 'Faculty';
        const apSt = String(row.appraisalStatus || 'Pending').trim();
        const iqSt = isIqacApprovedRecord(row) ? 'Approved' : (String(row.iqacStatus || 'Pending').trim());
        const prSt = String(row.principalApprovalStatus || 'Pending').trim();
        const cleanHodRemarks = String(row.hodRemarks || '').replace(/\r?\n/g, ' | ').replace(/"/g, '""');
        const cleanIqacRemarks = String(row.iqacAuditRemarks || '').replace(/\r?\n/g, ' | ').replace(/"/g, '""');

        csvRows.push([
          idx + 1,
          `"${String(row.facultyName || row.name || '').replace(/"/g, '""')}"`,
          `"${String(row.designation || 'Assistant Professor').replace(/"/g, '""')}"`,
          `"${String(row.facultyEmail || row.email || '').replace(/"/g, '""')}"`,
          `"${String(row.department || 'CSE').replace(/"/g, '""')}"`,
          `"${category}${isAidedCsv ? ' (Aided)' : ''}"`,
          `"${String(row.timeline || selectedTimeline).replace(/"/g, '""')}"`,
          `"${formattedDate}"`,
          `"${isAidedCsv ? 'Aided (Non-Marking)' : `${totalScore} / 200`}"`,
          `"${apSt.replace(/"/g, '""')}"`,
          `"${iqSt.replace(/"/g, '""')}"`,
          `"${prSt.replace(/"/g, '""')}"`,
          `"${cleanHodRemarks}"`,
          `"${cleanIqacRemarks}"`
        ].join(','));
      });

      const csvContent = '\uFEFF' + csvRows.join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `${roleLabel}_Appraisal_Roster_${deptScope}_${selectedTimeline}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    };

    return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200/80 bg-white/80 backdrop-blur-sm p-4 shadow-sm shadow-black/5 hover:bg-white/95 hover:border-[#4A1519]/20 glass-card-float">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-xl">
            {isPrincipal ? null : isIQAC ? (
              <h2 className="text-xl font-semibold text-slate-900">
                IQAC
              </h2>
            ) : (
              <>
                <p className="text-sm font-bold uppercase tracking-wide text-gray-700">
                  {isRegistrar ? '🏛️ Institutional Governance & Review' : isHod ? 'DEPARTMENTAL EVALUATION' : 'Academic Timeline'}
                </p>
                {!isHod && (
                  <>
                    <h2 className="mt-1 text-xl font-semibold text-slate-900">
                      {isRegistrar
                        ? 'Campus-Wide Report Overview'
                        : `Annual Faculty Report for ${selectedTimeline}`}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {isRegistrar
                        ? 'Monitor, filter, and validate annual faculty performance submissions across all 16 TCE academic departments.'
                        : 'Select the academic year and create your Section I submission when ready.'}
                    </p>
                  </>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-3">
            {(isPrincipal || isRegistrar || isIQAC || isMasterUser) && (
              <label className="block">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                  Filter Department
                </span>
                <select
                  value={selectedDeptFilter}
                  onChange={(e) => {
                    setSelectedDeptFilter(e.target.value);
                  }}
                  className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-[#4A1519] outline-none focus:border-[#4A1519] focus:ring-1 focus:ring-[#4A1519]"
                >
                  {TCE_DEPARTMENTS.map((dept) => (
                    <option key={dept.code} value={dept.code}>
                      {dept.code === 'ALL' ? '🏛️ All 17 Departments' : `${dept.code} - ${dept.name}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {(isIQAC || isPrincipal) && (
              <div className="flex items-center gap-1 h-8 bg-slate-100 p-0.5 rounded-md border border-slate-300">
                {[
                  { key: 'HOD_SUBMISSIONS', label: 'HOD', counts: hodSubmissionCounts, title: 'View HOD Personal Appraisals' },
                  { key: 'DEAN_SUBMISSIONS', label: 'Dean', counts: deanSubmissionCounts, title: 'View Dean Personal Appraisals' },
                  { key: 'REGISTRAR_SUBMISSIONS', label: 'Registrar', counts: registrarSubmissionCounts, title: 'View Registrar Personal Appraisals' },
                  { key: 'AIDED_SUBMISSIONS', label: 'Aided', counts: aidedSubmissionCounts, title: 'View Grant-in-Aid (Aided) Faculty Appraisals' },
                ].map((sector) => {
                  const isActiveSector = leadershipTopBox === sector.key;
                  const nextSubTab = sector.key === 'AIDED_SUBMISSIONS'
                    ? (sector.counts.SUBMITTED > 0
                        ? 'SUBMITTED'
                        : (sector.counts.PENDING_REVIEW > 0
                            ? 'PENDING_REVIEW'
                            : (sector.counts.PENDING_HOD > 0
                                ? 'PENDING_HOD'
                                : (sector.counts.APPROVED > 0 ? 'APPROVED' : (sector.counts.DRAFT > 0 ? 'DRAFT' : 'SUBMITTED')))))
                    : (sector.counts.PENDING_REVIEW > 0
                        ? 'PENDING_REVIEW'
                        : (sector.counts.APPROVED > 0 ? 'APPROVED' : (sector.counts.DRAFT > 0 ? 'DRAFT' : 'PENDING_REVIEW')));
                  return (
                    <button
                      key={sector.key}
                      type="button"
                      onClick={() => {
                        setActiveReviewTab('inbox');
                        if (isActiveSector) {
                          setLeadershipTopBox('HOD_APPROVALS');
                          setHodApprovalsTab('HOD_APPROVED');
                        } else {
                          setSelectedDeptFilter('ALL');
                          setLeadershipTopBox(sector.key);
                          if (sector.key === 'AIDED_SUBMISSIONS') {
                            setAidedSubTab(nextSubTab);
                          } else {
                            setYourApprovalsTab(nextSubTab);
                          }
                        }
                        setIsIqacSelectMode(false);
                        setSelectedIqacRowIds([]);
                      }}
                      className={`h-full px-2.5 text-xs font-semibold rounded transition cursor-pointer flex items-center gap-1.5 ${
                        isActiveSector
                          ? 'bg-[#4A1519] text-white shadow-sm font-bold'
                          : 'text-slate-700 hover:text-[#4A1519] hover:bg-white'
                      }`}
                      title={sector.title}
                    >
                      <span>{sector.label}</span>
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        isActiveSector ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                      }`}>
                        {sector.counts.TOTAL}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <AcademicTimelinePicker
              value={selectedTimeline}
              onChange={(val) => {
                setSelectedTimeline(val);
                if (val && val !== 'All') {
                  setWorkspaceByTimeline((prev) => ({
                    ...prev,
                    [val]: prev[val] || createEmptySectionState(),
                  }));
                }
                if (isReviewMode && user) {
                  const currentDeptParam = (isPrincipal || isRegistrar || isIQAC || isMasterUser) 
                    ? 'ALL' 
                    : (effectiveRole === 'HOD' ? normalizeDepartmentCode(user.department) : (user.department || 'ALL'));
                  syncHistoryFromCloud(user, effectiveRole, currentDeptParam);
                }
              }}
              isReviewMode={isReviewMode}
              currentAcademicYear={getCurrentAcademicYear()}
              minYear={FIRST_ACADEMIC_YEAR}
              maxYear={2100}
              createdTimelines={!isReviewMode ? createdTimelines : undefined}
            />

            {isReviewMode && (
              <button
                type="button"
                onClick={() => syncHistoryFromCloud(user, effectiveRole, (isPrincipal || isRegistrar || isIQAC || isMasterUser) ? 'ALL' : user.department)}
                className="h-8 px-3 bg-white border border-slate-300 rounded-md text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-sm flex items-center gap-1.5 transition cursor-pointer"
              >
                <span>🔄</span> Refresh
              </button>
            )}

            {isReviewMode && (
              <button
                type="button"
                onClick={handleExportRosterCSV}
                className="h-8 px-3 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold rounded-md shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                title="Export current view as CSV"
              >
                <span>📥</span> Export CSV
              </button>
            )}

            {(isIQAC || isPrincipal) && (
              <button
                type="button"
                onClick={() => {
                  const rawFrom = iqacScoreFrom === '' ? 0 : Number(iqacScoreFrom);
                  const rawTo = iqacScoreTo === '' ? 200 : Number(iqacScoreTo);
                  const sFrom = isNaN(rawFrom) ? 0 : Math.max(0, Math.min(200, rawFrom));
                  const sTo = isNaN(rawTo) ? 200 : Math.max(0, Math.min(200, rawTo));
                  exportIqacRosterPDF({
                    rows: displayInboxRows,
                    timeline: selectedTimeline,
                    departmentFilter: selectedDeptFilter,
                    targetScore: Math.max(sFrom, sTo),
                    scoreFrom: Math.min(sFrom, sTo),
                    scoreTo: Math.max(sFrom, sTo),
                    scoreFilterMode: 'range',
                    showExcludedArchive: false,
                  });
                }}
                className="h-8 px-3 bg-[#4A1519] hover:bg-[#3B1013] text-white text-[11px] font-bold rounded-md shadow-sm transition flex items-center gap-1.5"
                title="Export Audit Report as PDF"
              >
                <span>📄</span> Export Audit PDF
              </button>
            )}

            {isIQAC && formFreezeState.canManageFreeze && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`h-8 px-2.5 rounded-md border text-[11px] font-bold inline-flex items-center gap-1.5 shadow-xs ${
                    formFreezeState.frozen
                      ? 'bg-rose-50 text-rose-800 border-rose-300'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  }`}
                >
                  <span>{formFreezeState.frozen ? '🔒' : '🔓'}</span>
                  <span>
                    {formFreezeState.frozen
                      ? 'Form: Frozen'
                      : (formFreezeState.editableUntilFormatted
                          ? `Form: Editable until ${formFreezeState.editableUntilFormatted}, 11:59 PM`
                          : 'Form: Editable')}
                  </span>
                </span>
                {!formFreezeState.frozen && (
                  <button
                    type="button"
                    onClick={() => {
                      setFreezeActionError('');
                      setShowFreezeConfirmModal(true);
                    }}
                    className="h-8 px-3 bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold rounded-md shadow-sm transition flex items-center gap-1 cursor-pointer"
                  >
                    Freeze
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenUnfreezePicker}
                  className="h-8 px-3 bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold rounded-md shadow-sm transition flex items-center gap-1 cursor-pointer"
                >
                  Unfreeze
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Score Range Filter & Measurement Scheme Toolbar (Registrar & Leadership - Removed for HoD, IQAC & Principal) */}
        {!isHod && !isIQAC && !isPrincipal && (isRegistrar || isMasterUser) && (
          <div className="mt-4 p-4 bg-gradient-to-r from-blue-900/10 via-slate-50 to-blue-900/10 border border-blue-200 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                {iqacScoreFilterMode === 'range' ? (
                  <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-slate-300 shadow-sm">
                    <span className="text-[11px] font-extrabold uppercase text-blue-900 tracking-wider">🎯 Score Range (From – To):</span>
                    <span className="text-xs font-bold text-slate-600">From</span>
                    <input
                      type="number"
                      min="0"
                      max="200"
                      value={iqacScoreFrom}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/^0+(?=\d)/, '');
                        setIqacScoreFrom(raw === '' ? '' : Math.min(200, Math.max(0, Number(raw))));
                      }}
                      className="w-16 px-2 py-0.5 border border-slate-300 rounded text-xs font-black text-blue-900 outline-none focus:border-blue-700 text-center"
                    />
                    <span className="text-xs font-bold text-slate-600">To</span>
                    <input
                      type="number"
                      min="0"
                      max="200"
                      value={iqacScoreTo}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/^0+(?=\d)/, '');
                        setIqacScoreTo(raw === '' ? '' : Math.min(200, Math.max(0, Number(raw))));
                      }}
                      className="w-16 px-2 py-0.5 border border-slate-300 rounded text-xs font-black text-blue-900 outline-none focus:border-blue-700 text-center"
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-slate-300 shadow-sm">
                    <span className="text-[11px] font-extrabold uppercase text-blue-900 tracking-wider">🎯 Target Score Filter:</span>
                    <input
                      type="number"
                      min="0"
                      max="200"
                      value={iqacTargetScoreFilter}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/^0+(?=\d)/, '');
                        setIqacTargetScoreFilter(raw === '' ? '' : Math.min(200, Math.max(0, Number(raw))));
                      }}
                      className="w-16 px-2 py-0.5 border border-slate-300 rounded text-xs font-black text-blue-900 outline-none focus:border-blue-700 text-center"
                    />
                    <input
                      type="range"
                      min="0"
                      max="200"
                      value={Number(iqacTargetScoreFilter) || 0}
                      onChange={(e) => setIqacTargetScoreFilter(Number(e.target.value))}
                      className="w-28 accent-blue-900 cursor-pointer"
                    />
                  </div>
                )}

                <div className="flex items-center bg-slate-200/80 p-0.5 rounded-lg border border-slate-300">
                  <button
                    type="button"
                    onClick={() => setIqacScoreFilterMode('all')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition ${iqacScoreFilterMode === 'all' ? 'bg-blue-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    All Scores
                  </button>
                  <button
                    type="button"
                    onClick={() => setIqacScoreFilterMode('min')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition ${iqacScoreFilterMode === 'min' ? 'bg-blue-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Score ≥ {iqacTargetScoreFilter}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIqacScoreFilterMode('exact')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition ${iqacScoreFilterMode === 'exact' ? 'bg-blue-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Exact ({iqacTargetScoreFilter})
                  </button>
                  <button
                    type="button"
                    onClick={() => setIqacScoreFilterMode('range')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition ${iqacScoreFilterMode === 'range' ? 'bg-blue-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Range ({iqacScoreFrom}–{iqacScoreTo})
                  </button>
                </div>

                <div className="flex items-center bg-slate-200/80 p-0.5 rounded-lg border border-slate-300">
                  <button
                    type="button"
                    onClick={() => setIqacStatusWorkflowFilter('ALL')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition ${iqacStatusWorkflowFilter === 'ALL' ? 'bg-blue-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    All Submissions
                  </button>
                  <button
                    type="button"
                    onClick={() => setIqacStatusWorkflowFilter('APPROVED')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition ${iqacStatusWorkflowFilter === 'APPROVED' ? 'bg-blue-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    HoD Approved
                  </button>
                  <button
                    type="button"
                    onClick={() => setIqacStatusWorkflowFilter('PENDING')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition ${iqacStatusWorkflowFilter === 'PENDING' ? 'bg-blue-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Pending Review
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setAidedOnlyFilter((prev) => !prev)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition cursor-pointer flex items-center gap-1.5 ${
                    aidedOnlyFilter
                      ? 'bg-teal-700 text-white border-teal-800 shadow-sm'
                      : 'bg-white text-teal-900 border-teal-300 hover:bg-teal-50'
                  }`}
                  title="Filter Grant-in-Aid (Aided) Faculty Appraisals"
                >
                  <span>🏛️ Aided</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    aidedOnlyFilter ? 'bg-white/20 text-white' : 'bg-teal-100 text-teal-800'
                  }`}>
                    {aidedInboxCount}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}


        {/* Live Metric Statistics Cards Row (HoD & Registrar only; removed for IQAC & Principal) */}
        {isReviewMode && !isIQAC && !isPrincipal && (
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 text-left">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total Submissions</p>
              <p className="text-2xl font-black text-slate-800 mt-1">
                {statusCounts.ALL}
              </p>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 text-left">
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                {isHod ? 'Approved' : 'Approved / Ratified'}
              </p>
              <p className="text-2xl font-black text-emerald-800 mt-1">
                {statusCounts.APPROVED}
              </p>
            </div>
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-left">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Pending Review</p>
              <p className="text-2xl font-black text-amber-800 mt-1">
                {statusCounts.PENDING}
              </p>
            </div>
          </div>
        )}

        {(!isPrincipal && !isRegistrar && !isReviewMode) && (() => {
          const isSubmitted = activeTimelineRecord && ['PENDING', 'APPROVED', 'RATIFIED', 'SUBMITTED', 'HOD APPROVED'].includes((activeTimelineRecord.appraisalStatus || '').toUpperCase().trim());
          return (
            <>
              {formFreezeState.loaded && (formFreezeState.frozen || formFreezeState.editableUntilFormatted) && (
                <div
                  className={`mt-4 rounded-lg border px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
                    formFreezeState.frozen
                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                  }`}
                >
                  <span>{formFreezeState.frozen ? '🔒' : '🗓️'}</span>
                  <span>
                    {formFreezeState.frozen
                      ? 'The appraisal form is locked by the administration. You can view your entries but cannot edit or submit.'
                      : `Appraisal form will be editable until ${formFreezeState.editableUntilFormatted}, 11:59 PM.`}
                  </span>
                </div>
              )}
              <div className="mt-4 flex flex-col sm:flex-row min-h-20 sm:items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 sm:px-4 sm:py-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-slate-700">
                      {`Annual Faculty Report Workspace: ${selectedTimeline}`}
                    </p>
                    {isCurrentUserAided && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                        🏛️ Grant-in-Aid (Aided • Non-Marking)
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isCurrentUserAided
                      ? (isSubmitted
                          ? `Submission Status: ${activeTimelineRecord.appraisalStatus || 'Submitted'} (Grant-in-Aid — Non-Marking)`
                          : (activeTimelineRecord
                              ? 'Draft Status: In-Progress Draft (Auto-Saved to Cloud) | Grant-in-Aid (Non-Marking)'
                              : 'Draft Status: Not Started | Click Edit to open report sections.'))
                      : (isSubmitted
                          ? `Submission Status: ${activeTimelineRecord.appraisalStatus || 'Submitted'} (${activeTimelineRecord.convertedScore || 0} / 200 Marks)`
                          : (activeTimelineRecord
                              ? `Draft Status: In-Progress Draft (Auto-Saved to Cloud) | ${activeTimelineRecord.convertedScore || 0} / 200 Marks`
                              : 'Draft Status: Not Started | Click Edit to open report sections.'))}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleProceedToSectionOne}
                    className={`text-xs py-1.5 px-4 rounded-md font-bold text-white shadow-sm transition flex items-center gap-1.5 ${
                      (isSubmitted || isFormFrozenForFaculty)
                        ? 'bg-emerald-700 hover:bg-emerald-800'
                        : 'bg-[#4A1519] hover:bg-[#5a1c22]'
                    }`}
                  >
                    {(isSubmitted || isFormFrozenForFaculty) ? '👁️ View Report' : '✏️ Edit'}
                  </button>
                </div>
              </div>
            </>
          );
        })()}
      </div>

      {isReviewMode ? (
        <div className={(isIQAC || isPrincipal) ? "space-y-3" : "rounded-xl border border-slate-200 bg-white p-4 shadow-sm shadow-black/5"}>
          {!isIQAC && !isPrincipal && (
            <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center w-full gap-3 sm:gap-4 mb-4">
              <div>
                <h3 className="text-sm font-bold uppercase tracking-wide text-gray-700">
                  {isRegistrar ? 'Institutional Faculty Dashboard' : isHod ? 'ANNUAL FACULTY REPORT DASHBOARD' : 'Department Annual Faculty Report Dashboard'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Showing {displayInboxRows.length} {selectedTimeline === 'All' ? 'total submission(s)' : `submission(s) for ${selectedTimeline}`}
                  {isRegistrar && selectedDeptFilter !== 'ALL' ? ` [Filtered: Department of ${selectedDeptFilter}]` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <div className="flex rounded-md shadow-sm border border-slate-200 p-1 bg-slate-50">
                  <button
                    onClick={() => setActiveReviewTab('inbox')}
                    className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'inbox' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" /></svg>
                    {isHod ? 'Inbox' : 'Inbox Roster'}
                  </button>
                  {!isHod && (
                    <button
                      onClick={() => setActiveReviewTab('analytics')}
                      className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'analytics' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
                      Analytics & Reports
                    </button>
                  )}
                  <button
                    onClick={() => setActiveReviewTab('section_audit')}
                    className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'section_audit' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>
                    {isHod ? 'Section Audit' : 'Section / Criteria Audit'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveReviewTab('non_logged')}
                    className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'non_logged' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    <span>🚫</span>
                    <span>Non-Logged Users</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${activeReviewTab === 'non_logged' ? 'bg-[#4A1519] text-white' : 'bg-rose-100 text-rose-800'}`}>
                      {nonLoggedFacultyRows.length}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {(isIQAC || isPrincipal) && (
            <div className="flex items-center">
              <div className="inline-flex flex-wrap rounded-md shadow-sm border border-slate-200 p-1 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setActiveReviewTab('inbox')}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'inbox' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" /></svg>
                  Inbox
                </button>
                <button
                  type="button"
                  onClick={() => setActiveReviewTab('analytics')}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'analytics' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
                  Analytics &amp; Reports
                </button>
                <button
                  type="button"
                  onClick={() => setActiveReviewTab('section_audit')}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'section_audit' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>
                  Section Audit
                </button>
                <button
                  type="button"
                  onClick={() => setActiveReviewTab('non_logged')}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-all duration-200 flex items-center gap-1.5 ${activeReviewTab === 'non_logged' ? 'bg-white text-maroon-700 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  <span>🚫</span>
                  <span>Non-Logged Users</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${activeReviewTab === 'non_logged' ? 'bg-[#4A1519] text-white' : 'bg-rose-100 text-rose-800'}`}>
                    {nonLoggedFacultyRows.length}
                  </span>
                </button>
              </div>
            </div>
          )}
          
          {activeReviewTab === 'inbox' && (
          <div className="space-y-3">
            {/* Task 3: ROW A - Compact segmented toggle */}
            {(isIQAC || isPrincipal) && !['HOD_SUBMISSIONS', 'DEAN_SUBMISSIONS', 'REGISTRAR_SUBMISSIONS', 'AIDED_SUBMISSIONS'].includes(leadershipTopBox) && (
              <div className="flex flex-wrap items-center">
                <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLeadershipTopBox('HOD_APPROVALS');
                      setHodApprovalsTab('HOD_APPROVED');
                      setIsIqacSelectMode(false);
                      setSelectedIqacRowIds([]);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition cursor-pointer ${
                      leadershipTopBox === 'HOD_APPROVALS'
                        ? 'bg-[#4A1519] text-white shadow-sm font-bold'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                    }`}
                  >
                    HOD Approvals
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLeadershipTopBox('YOUR_APPROVALS');
                      setYourApprovalsTab('PENDING_REVIEW');
                      setIsIqacSelectMode(false);
                      setSelectedIqacRowIds([]);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition cursor-pointer ${
                      leadershipTopBox === 'YOUR_APPROVALS'
                        ? 'bg-[#4A1519] text-white shadow-sm font-bold'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                    }`}
                  >
                    Your Approvals
                  </button>
                </div>
              </div>
            )}

            {(isIQAC || isPrincipal) && leadershipTopBox === null ? null : (
              <>
                {/* Quick Status Concept Filter Toolbar for Leadership & HoD */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 bg-slate-50/90 rounded-lg border border-slate-200 shadow-xs">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    {!isHod && !isIQAC && !isPrincipal && (
                      <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider mr-1 flex items-center gap-1">
                        <span>🎯</span> Status Concept:
                      </span>
                    )}
                    {(isIQAC || isPrincipal) ? (
                      leadershipTopBox === 'HOD_APPROVALS' ? (
                        [
                          { key: 'HOD_APPROVED', label: 'Approved by HOD', count: hodCounts.HOD_APPROVED, color: 'bg-[#4A1519] text-white' },
                          { key: 'HOD_PENDING', label: '⏳ Pending by HOD', count: hodCounts.HOD_PENDING, color: 'bg-amber-600 text-white' },
                          { key: 'DRAFT', label: '📝 Draft', count: hodCounts.DRAFT, color: 'bg-slate-600 text-white' },
                        ].map((tab) => (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => {
                              setHodApprovalsTab(tab.key);
                              setIsIqacSelectMode(false);
                              setSelectedIqacRowIds([]);
                            }}
                            className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                              hodApprovalsTab === tab.key
                                ? `${tab.color} shadow-sm ring-1 ring-slate-900/10`
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <span>{tab.label}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                                hodApprovalsTab === tab.key ? 'bg-black/20 text-white' : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {tab.count}
                            </span>
                          </button>
                        ))
                      ) : leadershipTopBox === 'AIDED_SUBMISSIONS' ? (
                        [
                          { key: 'SUBMITTED', label: 'All Submitted', count: aidedSubmissionCounts.SUBMITTED, color: 'bg-[#4A1519] text-white' },
                          { key: 'PENDING_HOD', label: '⏳ Pending HoD', count: aidedSubmissionCounts.PENDING_HOD, color: 'bg-amber-600 text-white' },
                          { key: 'PENDING_REVIEW', label: '⏳ Pending Review', count: aidedSubmissionCounts.PENDING_REVIEW, color: 'bg-blue-700 text-white' },
                          { key: 'APPROVED', label: '✔ Approved', count: aidedSubmissionCounts.APPROVED, color: 'bg-green-600 text-white' },
                          { key: 'DRAFT', label: '📝 Draft', count: aidedSubmissionCounts.DRAFT, color: 'bg-slate-600 text-white' },
                        ].map((tab) => (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => {
                              setAidedSubTab(tab.key);
                              setIsIqacSelectMode(false);
                              setSelectedIqacRowIds([]);
                            }}
                            className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                              aidedSubTab === tab.key
                                ? `${tab.color} shadow-sm ring-1 ring-slate-900/10`
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <span>{tab.label}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                                aidedSubTab === tab.key ? 'bg-black/20 text-white' : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {tab.count}
                            </span>
                          </button>
                        ))
                      ) : (
                        (() => {
                          const isLeadershipSector = ['HOD_SUBMISSIONS', 'DEAN_SUBMISSIONS', 'REGISTRAR_SUBMISSIONS'].includes(leadershipTopBox);
                          const activeBoxCounts = leadershipTopBox === 'HOD_SUBMISSIONS'
                            ? hodSubmissionCounts
                            : leadershipTopBox === 'DEAN_SUBMISSIONS'
                              ? deanSubmissionCounts
                              : leadershipTopBox === 'REGISTRAR_SUBMISSIONS'
                                ? registrarSubmissionCounts
                                : yourCounts;
                          const tabs = [
                            { key: 'PENDING_REVIEW', label: '⏳ Pending Review', count: activeBoxCounts.PENDING_REVIEW, color: 'bg-amber-600 text-white' },
                            { key: 'APPROVED', label: '✔ Approved', count: activeBoxCounts.APPROVED, color: 'bg-green-600 text-white' },
                          ];
                          if (isLeadershipSector) {
                            tabs.push({ key: 'DRAFT', label: '📝 Draft', count: activeBoxCounts.DRAFT || 0, color: 'bg-slate-600 text-white' });
                          }
                          return tabs;
                        })().map((tab) => (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => {
                              setYourApprovalsTab(tab.key);
                              setIsIqacSelectMode(false);
                              setSelectedIqacRowIds([]);
                            }}
                            className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                              yourApprovalsTab === tab.key
                                ? `${tab.color} shadow-sm ring-1 ring-slate-900/10`
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <span>{tab.label}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                                yourApprovalsTab === tab.key ? 'bg-black/20 text-white' : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {tab.count}
                            </span>
                          </button>
                        ))
                      )
                    ) : (isHod
                      ? [
                          { key: 'ALL', label: 'All Records', count: statusCounts.ALL, color: 'bg-slate-800 text-white' },
                          { key: 'PENDING', label: 'Pending Review', count: statusCounts.PENDING, color: 'bg-amber-600 text-white' },
                          { key: 'APPROVED', label: 'Approved', count: statusCounts.APPROVED, color: 'bg-green-600 text-white' },
                          { key: 'IQAC_APPROVED', label: 'Approved by Principal / IQAC', count: statusCounts.IQAC_APPROVED, color: 'bg-blue-600 text-white' },
                        ]
                      : [
                          { key: 'ALL', label: 'All Records', count: statusCounts.ALL, color: 'bg-slate-800 text-white' },
                          { key: 'SUBMITTED', label: '📨 Submitted', count: statusCounts.SUBMITTED, color: 'bg-teal-700 text-white' },
                          { key: 'DRAFT', label: '📝 Draft', count: statusCounts.DRAFT, color: 'bg-slate-600 text-white' },
                          { key: 'PENDING', label: '⏳ Pending Review', count: statusCounts.PENDING, color: 'bg-amber-600 text-white' },
                          { key: 'APPROVED', label: '✔ Approved by HoD', count: statusCounts.APPROVED, color: 'bg-green-600 text-white' },
                          { key: 'IQAC_APPROVED', label: '📊 IQAC Approved', count: statusCounts.IQAC_APPROVED, color: 'bg-blue-600 text-white' },
                          { key: 'RATIFIED', label: '🔒 Ratified', count: statusCounts.RATIFIED, color: 'bg-purple-600 text-white' },
                        ]
                    ).map((tab) => {
                      const activeStatusKey = (isHod && leadershipStatusFilter === 'DRAFT') ? 'ALL' : leadershipStatusFilter;
                      return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setLeadershipStatusFilter(tab.key)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                          activeStatusKey === tab.key
                            ? `${tab.color} shadow-sm ring-1 ring-slate-900/10`
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                            activeStatusKey === tab.key ? 'bg-black/20 text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {isBulkSelectAllowed && isIqacSelectMode && (
                      <div className="flex items-center gap-1.5 animate-in fade-in duration-150">
                        {((isIQAC || isPrincipal) ? activeAuthoritySubTab === 'PENDING_REVIEW' : (leadershipStatusFilter === 'ALL' || leadershipStatusFilter === 'PENDING')) && (
                          <button
                            type="button"
                            disabled={selectedIqacRowIds.length === 0 || isSubmitting}
                            onClick={handleOpenBulkApproveConfirm}
                            className="text-[11px] bg-blue-700 hover:bg-blue-800 text-white px-2.5 py-1 rounded-md shadow-sm transition font-bold flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                            title={`Approve all selected records by ${isPrincipal ? 'Principal' : 'IQAC'}`}
                          >
                            <span>✔</span> Approved
                          </button>
                        )}
                        {((isIQAC || isPrincipal) ? activeAuthoritySubTab === 'APPROVED' : leadershipStatusFilter === 'APPROVED') && (
                          <button
                            type="button"
                            disabled={selectedIqacRowIds.length === 0 || isSubmitting}
                            onClick={handleOpenMoveToPendingConfirm}
                            className="text-[11px] bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 rounded-md shadow-sm transition font-bold flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                            title="Move selected appraisals back to Pending Review"
                          >
                            <span>⏳</span> Add to Pending Review
                          </button>
                        )}
                      </div>
                    )}

                {(isIQAC || isPrincipal) ? (
                  leadershipTopBox === 'AIDED_SUBMISSIONS' ? (
                    <span className="px-2.5 py-1 rounded-md bg-teal-50 border border-teal-200 text-teal-900 text-[11px] font-bold">
                      🏛️ Grant-in-Aid (Aided) • Non-Marking
                    </span>
                  ) : (() => {
                    const numericFrom = iqacScoreFrom === '' ? 0 : Math.max(0, Math.min(200, Number(iqacScoreFrom) || 0));
                    const numericTo = iqacScoreTo === '' ? 200 : Math.max(0, Math.min(200, isNaN(Number(iqacScoreTo)) ? 200 : Number(iqacScoreTo)));
                    const effectiveMin = Math.min(numericFrom, numericTo);
                    const effectiveMax = Math.max(numericFrom, numericTo);
                    const leftPct = (effectiveMin / 200) * 100;
                    const rightPct = 100 - (effectiveMax / 200) * 100;

                    return (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setAidedOnlyFilter((prev) => !prev)}
                          className={`px-2.5 py-1 text-xs font-bold rounded-md border transition cursor-pointer flex items-center gap-1.5 ${
                            aidedOnlyFilter
                              ? 'bg-teal-700 text-white border-teal-800 shadow-sm'
                              : 'bg-white text-teal-900 border-teal-300 hover:bg-teal-50'
                          }`}
                          title="Filter Grant-in-Aid (Aided) Faculty Appraisals Only"
                        >
                          <span>🏛️ Aided</span>
                          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                            aidedOnlyFilter ? 'bg-white/20 text-white' : 'bg-teal-100 text-teal-800'
                          }`}>
                            {aidedInboxCount}
                          </span>
                        </button>
                        {aidedOnlyFilter ? (
                          <span className="px-2.5 py-1 rounded-md bg-teal-50 border border-teal-200 text-teal-900 text-[11px] font-bold">
                            Non-Marking Mode
                          </span>
                        ) : (
                      <div className="flex flex-wrap items-center gap-2 shrink-0 bg-white px-2.5 py-1 rounded-md border border-slate-200 shadow-2xs">
                        <span className="text-xs font-semibold text-slate-700 select-none whitespace-nowrap">Score Range:</span>
                        <input
                          type="number"
                          min="0"
                          max="200"
                          value={iqacScoreFrom}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '') {
                              setIqacScoreFrom('');
                              return;
                            }
                            const num = Math.max(0, Math.min(200, Number(val)));
                            if (!isNaN(num)) {
                              setIqacScoreFrom(num);
                              const currTo = iqacScoreTo === '' ? 200 : Number(iqacScoreTo);
                              if (!isNaN(currTo) && num > currTo) {
                                setIqacScoreTo(num);
                              }
                            }
                          }}
                          onBlur={() => {
                            if (iqacScoreFrom === '') setIqacScoreFrom(0);
                          }}
                          aria-label="Minimum score"
                          title="Minimum score (0 to 200)"
                          className="w-14 h-6 px-1.5 text-xs font-bold text-center text-[#4A1519] rounded border border-slate-300 focus:border-[#4A1519] focus:ring-1 focus:ring-[#4A1519] outline-none tabular-nums"
                        />
                        <span className="text-[11px] font-semibold text-slate-500 select-none">to</span>
                        <input
                          type="number"
                          min="0"
                          max="200"
                          value={iqacScoreTo}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '') {
                              setIqacScoreTo('');
                              return;
                            }
                            const num = Math.max(0, Math.min(200, Number(val)));
                            if (!isNaN(num)) {
                              setIqacScoreTo(num);
                              const currFrom = iqacScoreFrom === '' ? 0 : Number(iqacScoreFrom);
                              if (!isNaN(currFrom) && num < currFrom) {
                                setIqacScoreFrom(num);
                              }
                            }
                          }}
                          onBlur={() => {
                            if (iqacScoreTo === '') setIqacScoreTo(200);
                          }}
                          aria-label="Maximum score"
                          title="Maximum score (0 to 200)"
                          className="w-14 h-6 px-1.5 text-xs font-bold text-center text-[#4A1519] rounded border border-slate-300 focus:border-[#4A1519] focus:ring-1 focus:ring-[#4A1519] outline-none tabular-nums"
                        />
                        <div
                          className="relative w-28 sm:w-36 h-6 flex items-center select-none mx-1"
                          title={`Drag left handle for minimum (${effectiveMin}) or right handle for maximum (${effectiveMax})`}
                          onMouseDown={(e) => {
                            if (e.target.tagName === 'INPUT') return;
                            const rect = e.currentTarget.getBoundingClientRect();
                            if (!rect.width) return;
                            const clickVal = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 200);
                            const distMin = Math.abs(clickVal - effectiveMin);
                            const distMax = Math.abs(clickVal - effectiveMax);
                            if (distMin <= distMax) {
                              setIqacScoreFrom(Math.min(clickVal, effectiveMax));
                            } else {
                              setIqacScoreTo(Math.max(clickVal, effectiveMin));
                            }
                          }}
                        >
                          <div className="w-full h-1.5 bg-slate-200 rounded-full relative pointer-events-none">
                            <div
                              className="absolute h-1.5 bg-[#4A1519] rounded-full"
                              style={{ left: `${leftPct}%`, right: `${rightPct}%` }}
                            />
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="200"
                            step="1"
                            value={effectiveMin}
                            onChange={(e) => {
                              const nextFrom = Number(e.target.value);
                              setIqacScoreFrom(nextFrom);
                              if (nextFrom > effectiveMax) {
                                setIqacScoreTo(nextFrom);
                              }
                            }}
                            aria-label="Minimum score slider"
                            className={`absolute inset-0 w-full h-full appearance-none bg-transparent pointer-events-none [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#4A1519] [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow [&::-webkit-slider-thumb]:cursor-grab active:[&::-webkit-slider-thumb]:cursor-grabbing [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#4A1519] [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:shadow [&::-moz-range-thumb]:cursor-grab ${effectiveMin >= 190 ? 'z-30' : 'z-20'}`}
                          />
                          <input
                            type="range"
                            min="0"
                            max="200"
                            step="1"
                            value={effectiveMax}
                            onChange={(e) => {
                              const nextTo = Number(e.target.value);
                              setIqacScoreTo(nextTo);
                              if (nextTo < effectiveMin) {
                                setIqacScoreFrom(nextTo);
                              }
                            }}
                            aria-label="Maximum score slider"
                            className="absolute inset-0 w-full h-full appearance-none bg-transparent pointer-events-none z-20 [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#4A1519] [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow [&::-webkit-slider-thumb]:cursor-grab active:[&::-webkit-slider-thumb]:cursor-grabbing [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#4A1519] [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:shadow [&::-moz-range-thumb]:cursor-grab"
                          />
                        </div>
                        {(effectiveMin > 0 || effectiveMax < 200) && (
                          <button
                            type="button"
                            onClick={() => {
                              setIqacScoreFrom(0);
                              setIqacScoreTo(200);
                            }}
                            className="text-[10px] font-bold text-slate-600 hover:text-[#4A1519] bg-slate-100 hover:bg-slate-200 px-1.5 py-0.5 rounded transition cursor-pointer"
                            title="Reset range to 0 - 200"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                        )}
                      </div>
                    );
                  })()
                ) : isHod && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setAidedOnlyFilter((prev) => !prev)}
                      className={`px-2.5 py-1 text-xs font-bold rounded-md border transition cursor-pointer flex items-center gap-1.5 ${
                        aidedOnlyFilter
                          ? 'bg-teal-700 text-white border-teal-800 shadow-sm'
                          : 'bg-white text-teal-900 border-teal-300 hover:bg-teal-50'
                      }`}
                      title="Show Grant-in-Aid (Aided) Faculty Appraisals Only"
                    >
                      <span>🏛️ Aided</span>
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        aidedOnlyFilter ? 'bg-white/20 text-white' : 'bg-teal-100 text-teal-800'
                      }`}>
                        {aidedInboxCount}
                      </span>
                    </button>
                    {aidedOnlyFilter ? (
                      <span className="px-2.5 py-1 rounded-md bg-teal-50 border border-teal-200 text-teal-900 text-[11px] font-bold">
                        Non-Marking Mode
                      </span>
                    ) : (
                  <div className="relative flex items-center gap-2 shrink-0">
                  <span className="text-xs font-semibold text-slate-700 select-none whitespace-nowrap">Score Filter</span>
                  <input
                    type="range"
                    min="0"
                    max="200"
                    step="1"
                    value={hodScoreSliderValue}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setHodScoreSliderValue(val);
                      if (hodScoreFilterMode === 'all') {
                        setHodScoreFilterMode('default');
                      }
                    }}
                    className="w-24 sm:w-28 accent-[#4A1519] cursor-pointer"
                  />
                  <span className="text-xs font-bold text-slate-800 tabular-nums min-w-[24px] text-center select-none">
                    {hodScoreSliderValue}
                  </span>
                  <div className="relative" ref={scorePopoverRef}>
                    <button
                      type="button"
                      onClick={() => setIsScorePopoverOpen((prev) => !prev)}
                      aria-label="Filter by score"
                      title="Filter by score"
                      className={`p-1.5 rounded-md border text-xs transition flex items-center justify-center cursor-pointer ${
                        hodScoreFilterMode === 'min' ||
                        hodScoreFilterMode === 'exact' ||
                        (hodScoreFilterMode === 'default' && hodScoreSliderValue < 200) ||
                        isScorePopoverOpen
                          ? 'bg-[#4A1519] text-white border-[#4A1519] shadow-sm'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100 hover:text-slate-900 shadow-2xs'
                      }`}
                    >
                      <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M3 5a1 1 0 011-1h14a1 1 0 110 2H4a1 1 0 01-1-1zM6 10a1 1 0 011-1h8a1 1 0 110 2H7a1 1 0 01-1-1zM9 15a1 1 0 011-1h2a1 1 0 110 2h-2a1 1 0 01-1-1z" clipRule="evenodd" />
                      </svg>
                    </button>
                    {isScorePopoverOpen && (
                      <div className="absolute right-0 top-full mt-1.5 w-44 rounded-lg border border-slate-200 bg-white p-1 shadow-xl z-50 animate-in fade-in zoom-in-95 duration-100">
                        {[
                          { mode: 'all', label: 'All Scores' },
                          { mode: 'min', label: `>= ${hodScoreSliderValue}` },
                          { mode: 'exact', label: `Exact ${hodScoreSliderValue}` },
                        ].map((opt) => {
                          const isSelected =
                            opt.mode === 'all'
                              ? (hodScoreFilterMode === 'all' || (hodScoreFilterMode === 'default' && hodScoreSliderValue >= 200))
                              : hodScoreFilterMode === opt.mode;
                          return (
                            <button
                              key={opt.mode}
                              type="button"
                              onClick={() => {
                                setHodScoreFilterMode(opt.mode);
                                setIsScorePopoverOpen(false);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs font-semibold transition flex items-center justify-between cursor-pointer ${
                                isSelected
                                  ? 'bg-[#4A1519] text-white shadow-xs'
                                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                              }`}
                            >
                              <span>{opt.label}</span>
                              {isSelected && <span className="font-bold">✓</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    </div>
                  </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleExportRosterCSV}
                  className="h-7 px-2.5 text-xs font-semibold text-[#4A1519] bg-white border border-[#4A1519]/30 rounded-md shadow-2xs hover:bg-[#4A1519]/5 transition flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
                  title="Export current table rows to CSV"
                >
                  <span>📥</span> Export CSV
                </button>
              </div>
            </div>

            <div className={(isIQAC || isPrincipal) ? "overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs" : "overflow-x-auto"}>
              <table className="min-w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50">
                  {isBulkSelectAllowed && isIqacSelectMode && (
                    <th className="py-2.5 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={
                          selectableInboxRows.length > 0 &&
                          selectableInboxRows.every((r) => selectedIqacRowIds.includes(String(r._id || r.id)))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedIqacRowIds(selectableInboxRows.map((r) => String(r._id || r.id)));
                          } else {
                            setSelectedIqacRowIds([]);
                          }
                        }}
                        disabled={selectableInboxRows.length === 0}
                        className="h-4 w-4 rounded border-slate-300 text-[#4A1519] focus:ring-[#4A1519] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        title="Select / Deselect all selectable records"
                      />
                    </th>
                  )}
                  <th className="py-2.5 px-3">Faculty Name</th>
                  <th className="py-2.5 px-3">Designation</th>
                  <th className="py-2.5 px-3">Faculty Email</th>
                  <th className="py-2.5 px-3">Dept</th>
                  <th className="py-2.5 px-3">Academic Year</th>
                  <th className="py-2.5 px-3">Date Submitted</th>
                  <th className="py-2.5 px-3">{(isIQAC || isPrincipal) ? 'Final Score' : 'Evaluated Score'}</th>
                  <th className="py-2.5 px-3">{(isHod || isIQAC || isPrincipal) ? 'Status' : 'Validation State'}</th>
                  <th className="py-2.5 px-3 text-right">
                    {isBulkSelectAllowed ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsIqacSelectMode((prev) => {
                            if (prev) setSelectedIqacRowIds([]);
                            return !prev;
                          });
                        }}
                        className={`px-2.5 py-0.5 text-[10.5px] font-bold rounded transition cursor-pointer border ${
                          isIqacSelectMode
                            ? 'bg-slate-200 text-slate-700 border-slate-300 hover:bg-slate-300'
                            : 'bg-[#4A1519] text-white border-[#4A1519] hover:bg-[#3B1013]'
                        }`}
                        title={isIqacSelectMode ? 'Cancel selection' : 'Select records for bulk action'}
                      >
                        {isIqacSelectMode ? 'Cancel' : 'Select'}
                      </button>
                    ) : (
                      'Action'
                    )}
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayInboxRows.length === 0 ? (
                  <tr>
                    <td colSpan={isBulkSelectAllowed && isIqacSelectMode ? 10 : 9} className="py-6 px-3 text-center text-xs text-slate-500 italic">
                      {(isIQAC || isPrincipal)
                        ? (() => {
                            if (leadershipTopBox === 'AIDED_SUBMISSIONS') {
                              return `No Grant-in-Aid (Aided) submissions found in this view for ${selectedTimeline === 'All' ? 'all academic years' : selectedTimeline}.`;
                            }
                            const sFrom = iqacScoreFrom === '' ? 0 : Number(iqacScoreFrom);
                            const sTo = iqacScoreTo === '' ? 200 : Number(iqacScoreTo);
                            const hasScoreFilter = (!isNaN(sFrom) && sFrom > 0) || (!isNaN(sTo) && sTo < 200);
                            return hasScoreFilter
                              ? `No submissions found matching Score Range ${Math.min(sFrom || 0, sTo || 200)} – ${Math.max(sFrom || 0, sTo || 200)}.`
                              : `No submissions found in this view for ${selectedTimeline === 'All' ? 'all academic years' : selectedTimeline}.`;
                          })()
                        : `No faculty submissions available ${selectedTimeline === 'All' ? 'in the database' : `for ${selectedTimeline}`}.`}
                    </td>
                  </tr>
                ) : (
                  displayInboxRows.map((row) => {
                    const rowId = String(row._id || row.id);
                    const isRowSelected = selectedIqacRowIds.includes(rowId);
                    const totalScore = row.totalScore || 0;
                    const formattedDate = row.submittedAt || row.createdAt
                      ? new Date(row.submittedAt || row.createdAt).toLocaleDateString('en-GB')
                      : '—';
                    const iqSt = (row.iqacStatus || '').toUpperCase();
                    const apSt = (row.appraisalStatus || '').toUpperCase();
                    const isIqacApproved = isIqacApprovedRecord(row);
                    const activeStatus = (row.appraisalStatus || 'Pending').toUpperCase().trim();

                    return (
                      <tr
                        key={row.id || row._id}
                        className={`border-b border-slate-100/80 text-xs text-slate-700 hover:bg-[#4A1519]/5 hover:backdrop-blur-xs transition-all duration-200 ${
                          isRowSelected ? 'bg-blue-50/70' : row.iqacExcluded ? 'bg-rose-50/40' : ''
                        }`}
                      >
                        {isBulkSelectAllowed && isIqacSelectMode && (
                          <td className="py-2.5 px-3 w-10 text-center">
                            {isRowSelectable(row) ? (
                              <input
                                type="checkbox"
                                checked={isRowSelected}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  if (e.target.checked) {
                                    setSelectedIqacRowIds((prev) => [...prev, rowId]);
                                  } else {
                                    setSelectedIqacRowIds((prev) => prev.filter((id) => id !== rowId));
                                  }
                                }}
                                className="h-4 w-4 rounded border-slate-300 text-[#4A1519] focus:ring-[#4A1519] cursor-pointer"
                              />
                            ) : (
                              <span className="text-slate-300 font-bold select-none" title="Already decided (view-only in this tab)">—</span>
                            )}
                          </td>
                        )}
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{row.facultyName}</span>
                            {isAidedRow(row) && (
                              <span className="px-1.5 py-0.2 rounded text-[9.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200 uppercase tracking-wide">
                                Aided
                              </span>
                            )}
                          </div>
                          {(isPrincipal || isRegistrar || isIQAC || isHod) && row.iqacAuditRemarks && (
                            <div className="text-[10px] text-blue-900 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 mt-1 max-w-xs font-normal">
                              💬 {row.iqacEvaluatedBy ? `${row.iqacEvaluatedBy} Note:` : 'Audit Note:'} "{row.iqacAuditRemarks}"
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-200">
                            {row.designation || 'Assistant Professor'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 text-[11px]">{row.facultyEmail}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-[#4A1519] border border-slate-200">
                            {row.department || 'CSE'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-800">{row.timeline || selectedTimeline}</td>
                        <td className="py-2.5 px-3 text-slate-500">{formattedDate}</td>
                        <td className="py-2.5 px-3 font-bold text-[#4A1519]">
                          {isAidedRow(row) ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
                              Aided (Non-Marking)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-xs font-black text-[#4A1519]">
                              {totalScore} / 200
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {(() => {
                            const statusBadge = (() => {
                              if (isIQAC || isPrincipal) {
                                if (activeStatus === 'DRAFT') {
                                  return (
                                    <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-slate-100 text-slate-700 border border-slate-300 shadow-sm flex items-center gap-1 w-fit">
                                      <span>📝</span> Draft
                                    </span>
                                  );
                                }
                                if (isRegistrarSubmissionRow(row)) {
                                  const prDone = isRegistrarPrincipalApproved(row);
                                  if (prDone) {
                                    return (
                                      <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm flex items-center gap-1 w-fit">
                                        <span>✔</span> Approved by Principal
                                      </span>
                                    );
                                  }
                                  return (
                                    <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-300 shadow-sm animate-pulse flex items-center gap-1 w-fit">
                                      <span>⏳</span> Pending Principal Review
                                    </span>
                                  );
                                }
                                if (!isHodApprovedOrLater(row) && !isHodSubmissionRow(row) && !isDeanSubmissionRow(row) && !isRegistrarSubmissionRow(row)) {
                                  return (
                                    <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-300 shadow-sm flex items-center gap-1 w-fit">
                                      <span>⏳</span> Pending HoD Review
                                    </span>
                                  );
                                }
                                if (isIqacApprovedRecord(row)) {
                                  return (
                                    <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm flex items-center gap-1 w-fit">
                                      <span>✔</span> Approved
                                    </span>
                                  );
                                }
                                return (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-300 shadow-sm animate-pulse flex items-center gap-1 w-fit">
                                    <span>⏳</span> Pending Review
                                  </span>
                                );
                              }

                              const isRatified = activeStatus === 'RATIFIED' || (row.principalApprovalStatus || '').toUpperCase() === 'RATIFIED';

                              if (isRegistrarSubmissionRecord(row) && activeStatus !== 'DRAFT' && !isRatified) {
                                const prDone = isRegistrarPrincipalApproved(row);
                                if (prDone) {
                                  return (
                                    <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm flex items-center gap-1 w-fit">
                                      <span>✔</span> Approved by Principal
                                    </span>
                                  );
                                }
                                return (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-300 shadow-sm animate-pulse flex items-center gap-1 w-fit">
                                    <span>⏳</span> Pending Principal Review
                                  </span>
                                );
                              }

                              if (isRatified && isIqacApproved) {
                                return (
                                  <div className="flex flex-col gap-1 items-start">
                                    <span className="px-2.5 py-0.5 rounded-full text-[9.5px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm flex items-center gap-1 w-fit">
                                      <span>🔒</span> Ratified
                                    </span>
                                    <span className="px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase bg-blue-100 text-blue-900 border border-blue-300 shadow-sm flex items-center gap-1 w-fit">
                                      <span>📊</span> Approved by Principal / IQAC
                                    </span>
                                  </div>
                                );
                              } else if (isIqacApproved) {
                                return (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-blue-100 text-blue-900 border border-blue-300 shadow-sm flex items-center gap-1 w-fit">
                                    <span>📊</span> Approved by Principal / IQAC
                                  </span>
                                );
                              } else if (isRatified) {
                                return (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm flex items-center gap-1 w-fit">
                                    <span>🔒</span> Ratified
                                  </span>
                                );
                              } else if (activeStatus === 'APPROVED') {
                                return (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-green-50 text-green-700 border border-green-200 shadow-sm flex items-center gap-1 w-fit">
                                    <span>✔</span> {isHod ? 'Approved' : 'Approved by HoD'}
                                  </span>
                                );
                              } else if (activeStatus === 'DRAFT') {
                                return (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-slate-100 text-slate-700 border border-slate-300 shadow-sm flex items-center gap-1 w-fit">
                                    <span>📝</span> Draft
                                  </span>
                                );
                              }
                              return (
                                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-300 shadow-sm animate-pulse flex items-center gap-1 w-fit">
                                  <span>⏳</span> {(isHodSubmissionRecord(row) || isDeanSubmissionRecord(row)) ? 'Pending IQAC Review' : (isRegistrarSubmissionRecord(row) ? 'Pending Principal Review' : (isHod ? 'Pending Review' : 'Pending HoD Review'))}
                                </span>
                              );
                            })();

                            if (isAidedRow(row) && activeStatus !== 'DRAFT' && (isIQAC || isPrincipal || isRegistrar)) {
                              return (
                                <div className="flex flex-col gap-1 items-start">
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase bg-teal-100 text-teal-900 border border-teal-300 shadow-xs inline-flex items-center gap-1 w-fit">
                                      <span>📨</span> Submitted
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase bg-teal-50 text-teal-800 border border-teal-300 shadow-xs inline-flex items-center gap-1 w-fit">
                                      <span>🏛️</span> Aided
                                    </span>
                                  </div>
                                  {statusBadge}
                                </div>
                              );
                            }
                            return statusBadge;
                          })()}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="flex items-center justify-end space-x-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                try {
                                  const flattened = flattenAppraisalRecord(row);
                                  openInboxRecord(row);
                                  setSelectedAppraisal({ ...row, ...flattened });
                                  setSelectedReviewAppraisal(row);
                                  setHodRemarksInput(row.hodRemarks || '');
                                  setHodSubsectionRemarks(row.subsectionRemarks || {});
                                  setHodSubsectionScores(row.hodSubsectionScores || {});
                                  setIqacRemarksInput((isPrincipal && isRegistrarSubmissionRecord(row)) ? (row.principalRemarks || '') : (row.iqacAuditRemarks || ''));
                                } catch (err) {
                                  console.error("Error opening appraisal record:", err);
                                }
                              }}
                              className="text-[10.5px] bg-[#4A1519] hover:bg-[#3B1013] text-white px-2.5 py-1 rounded-md shadow-sm transition font-medium flex items-center gap-1 cursor-pointer"
                            >
                              {(isIQAC || isPrincipal) ? 'Audit Data' : 'Review Data'}
                            </button>

                            {!isIQAC && !isPrincipal && !isHod && (
                              <button
                                onClick={() => handleDeleteAppraisalRecord(row._id || row.id)}
                                className="text-xs text-gray-400 hover:text-red-600 transition p-1"
                                title="Purge Record"
                              >
                                🗑️
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
    )}
          
          {!isHod && activeReviewTab === 'analytics' && (
            <AnalyticsDashboard
              data={(isIQAC || isPrincipal) ? selectedInboxRows.filter((r) => !r.iqacExcluded) : selectedInboxRows}
              computeScores={computeSectionScores}
            />
          )}

          {activeReviewTab === 'section_audit' && (
            <div className="space-y-4">
              {/* Controls bar */}
              <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
                  <label className="text-xs font-bold text-slate-700 whitespace-nowrap flex items-center gap-1.5">
                    <span>📌</span> {isHod || isIQAC ? 'Select Section:' : 'Select Section / Criteria:'}
                  </label>
                  <select
                    value={sectionAuditKey}
                    onChange={(e) => setSectionAuditKey(e.target.value)}
                    className="h-9 px-3 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-[#4A1519]/30 flex-1 max-w-md"
                  >
                    {CRITERIA_SECTION_MAP.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="🔍 Filter by faculty name or keyword..."
                    value={sectionAuditSearch}
                    onChange={(e) => setSectionAuditSearch(e.target.value)}
                    className="h-9 px-3 text-xs text-slate-800 bg-white border border-slate-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-[#4A1519]/30 w-full sm:w-64"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const activeMeta = CRITERIA_SECTION_MAP.find(m => m.key === sectionAuditKey) || CRITERIA_SECTION_MAP[0];
                      let csvRows = [['Faculty Name', 'Designation', 'Department', 'Academic Year', 'Section Entry Details', 'Evidence Link', 'Score']];
                      
                      displayInboxRows.forEach((row) => {
                        const flattened = flattenAppraisalRecord(row);
                        const rawData = flattened[activeMeta.dataKey];
                        const entries = Array.isArray(rawData) ? rawData : (rawData && typeof rawData === 'object' ? [rawData] : []);
                        
                        entries.forEach((entry) => {
                          if (!entry) return;
                          const detailsStr = activeMeta.fields
                            .filter(f => f !== 'evidenceLink' && entry[f])
                            .map(f => `${f}: ${entry[f]}`)
                            .join(' | ');
                          if (!detailsStr && !entry.evidenceLink) return;
                          
                          csvRows.push([
                            `"${row.facultyName || ''}"`,
                            `"${row.designation || ''}"`,
                            `"${row.department || ''}"`,
                            `"${row.timeline || selectedTimeline}"`,
                            `"${detailsStr.replace(/"/g, '""')}"`,
                            `"${entry.evidenceLink || ''}"`,
                            `"${isAidedRow(row) ? 'Aided (Non-Marking)' : `${row.convertedScore || 0} / 200`}"`
                          ]);
                        });
                      });

                      const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.map(e => e.join(',')).join('\n');
                      const encodedUri = encodeURI(csvContent);
                      const link = document.createElement('a');
                      link.setAttribute('href', encodedUri);
                      link.setAttribute('download', `Section_${sectionAuditKey}_Audit_${selectedTimeline}.csv`);
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                    }}
                    className="h-9 px-3 text-xs font-semibold text-[#4A1519] bg-white border border-[#4A1519]/30 rounded-md shadow-sm hover:bg-[#4A1519]/5 transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <span>📥</span> Export CSV
                  </button>
                </div>
              </div>

              {/* Section Consolidated Table */}
              {(() => {
                const activeMeta = CRITERIA_SECTION_MAP.find(m => m.key === sectionAuditKey) || CRITERIA_SECTION_MAP[3]; // Default 1.4
                
                // Aggregate all entries for this section across all faculty rows in displayInboxRows
                const compiledEntries = [];
                displayInboxRows.forEach((row) => {
                  const flattened = flattenAppraisalRecord(row);
                  const rawData = flattened[activeMeta.dataKey];
                  const entries = Array.isArray(rawData) ? rawData : (rawData && typeof rawData === 'object' ? [rawData] : []);
                  
                  entries.forEach((entry, index) => {
                    if (!entry) return;
                    
                    // Check if entry has content
                    const hasContent = activeMeta.fields.some(f => entry[f] && String(entry[f]).trim().length > 0);
                    if (!hasContent) return;

                    const matchSearch = !sectionAuditSearch || 
                      (row.facultyName || '').toLowerCase().includes(sectionAuditSearch.toLowerCase()) ||
                      (row.department || '').toLowerCase().includes(sectionAuditSearch.toLowerCase()) ||
                      JSON.stringify(entry).toLowerCase().includes(sectionAuditSearch.toLowerCase());

                    if (matchSearch) {
                      compiledEntries.push({
                        facultyRow: row,
                        entry: entry,
                        entryIndex: index + 1
                      });
                    }
                  });
                });

                return (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <div className="p-2.5 bg-slate-100 border-b border-slate-200 flex justify-between items-center text-xs font-bold text-slate-700">
                      <span>{activeMeta.label} — Consolidated Faculty Audit ({compiledEntries.length} total entry/entries across {displayInboxRows.length} faculty)</span>
                      <span className="text-slate-500 font-normal text-[11px]">Filtered for {selectedTimeline} ({selectedDeptFilter})</span>
                    </div>

                    <table className="min-w-full text-left bg-white">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50">
                          <th className="py-2.5 px-3">Faculty Member</th>
                          <th className="py-2.5 px-3">Dept</th>
                          <th className="py-2.5 px-3">Section {activeMeta.key} Entry Details</th>
                          <th className="py-2.5 px-3 text-center">Supporting Proof</th>
                          <th className="py-2.5 px-3 text-right">Report Score</th>
                        </tr>
                      </thead>
                      <tbody>
                        {compiledEntries.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 px-3 text-center text-xs text-slate-500 italic">
                              No entries found for {activeMeta.label} across faculty submissions in {selectedTimeline}.
                            </td>
                          </tr>
                        ) : (
                          compiledEntries.map(({ facultyRow, entry }, idx) => (
                            <tr key={`${facultyRow.id || facultyRow._id}-${idx}`} className="border-b border-slate-100 text-xs text-slate-700 hover:bg-[#4A1519]/5 transition">
                              <td className="py-2.5 px-3 font-semibold text-slate-900 align-top">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{facultyRow.facultyName}</span>
                                  {isAidedRow(facultyRow) && (
                                    <span className="px-1.5 py-0.2 rounded text-[9.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200 uppercase">
                                      Aided
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 font-normal">{facultyRow.designation || 'Assistant Professor'}</div>
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-[#4A1519] border border-slate-200">
                                  {facultyRow.department || 'CSE'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <div className="space-y-1">
                                  {activeMeta.fields.filter(f => f !== 'evidenceLink' && entry[f]).map((field) => (
                                    <div key={field} className="text-xs">
                                      <span className="font-semibold text-slate-600 capitalize">{field.replace(/([A-Z])/g, ' $1')}: </span>
                                      <span className="text-slate-800 font-medium">{String(entry[field])}</span>
                                    </div>
                                  ))}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top text-center">
                                {entry.evidenceLink ? (
                                  <a
                                    href={entry.evidenceLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded hover:bg-blue-100 transition"
                                  >
                                    <span>🔗</span> View Proof
                                  </a>
                                ) : (
                                  <span className="text-[11px] text-slate-400 italic">No link attached</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top text-right font-bold text-[#4A1519]">
                                {isAidedRow(facultyRow) ? (
                                  <span className="px-2 py-0.5 rounded text-[10.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
                                    Aided (Non-Marking)
                                  </span>
                                ) : (
                                  `${facultyRow.convertedScore || 0} / 200`
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
          )}

          {activeReviewTab === 'non_logged' && (
            <div className="mt-4 space-y-4 animate-in fade-in duration-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#4A1519] flex items-center gap-1.5">
                    <span>🚫</span>
                    <span>
                      {isHod && !isIQAC && !isPrincipal && !isRegistrar
                        ? `Non-Logged / Not Started Faculty — ${user?.department || 'Department'} (${nonLoggedFacultyRows.length})`
                        : `Non-Logged / Not Started Faculty Directory (${nonLoggedFacultyRows.length})`}
                    </span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Faculty members from the official directory who have not logged in or started an appraisal for {selectedTimeline}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAidedOnlyFilter((prev) => !prev)}
                    className={`h-9 px-3 rounded-md text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                      aidedOnlyFilter
                        ? 'bg-teal-700 text-white border-teal-800 shadow-xs'
                        : 'bg-white text-teal-900 border-teal-300 hover:bg-teal-50'
                    }`}
                    title="Filter Grant-in-Aid (Aided) Faculty Only"
                  >
                    <span>🏛️ Aided</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                      aidedOnlyFilter ? 'bg-white/20 text-white' : 'bg-teal-100 text-teal-800'
                    }`}>
                      {nonLoggedFacultyRows.filter((r) => isAidedFacultyRecord(r)).length}
                    </span>
                  </button>
                  <input
                    type="text"
                    placeholder="🔍 Search by faculty name, email, or dept..."
                    value={nonLoggedSearch}
                    onChange={(e) => setNonLoggedSearch(e.target.value)}
                    className="h-9 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-800 outline-none focus:border-[#4A1519] w-full sm:w-64 shadow-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const q = nonLoggedSearch.trim().toLowerCase();
                      const filteredRows = nonLoggedFacultyRows.filter((r) =>
                        (!aidedOnlyFilter || isAidedFacultyRecord(r)) && (
                          !q ||
                          (r.name || '').toLowerCase().includes(q) ||
                          (r.email || '').toLowerCase().includes(q) ||
                          (r.department || '').toLowerCase().includes(q) ||
                          (r.designation || '').toLowerCase().includes(q)
                        )
                      );
                      const headers = ['S.No', 'Department', 'Faculty Name', 'Designation', 'Email', 'Academic Year', 'Status'];
                      const csvRows = [headers.join(',')];
                      filteredRows.forEach((r, idx) => {
                        csvRows.push([
                          idx + 1,
                          `"${r.department || ''}"`,
                          `"${(r.name || '').replace(/"/g, '""')}"`,
                          `"${(r.designation || '').replace(/"/g, '""')}"`,
                          `"${r.email || ''}"`,
                          `"${selectedTimeline}"`,
                          '"Not Logged In / Not Started"'
                        ].join(','));
                      });
                      const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.join('\n');
                      const encodedUri = encodeURI(csvContent);
                      const link = document.createElement('a');
                      link.setAttribute('href', encodedUri);
                      link.setAttribute('download', `Non_Logged_Faculty_${isHod ? (user?.department || 'Dept') : selectedDeptFilter}_${selectedTimeline}.csv`);
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                    }}
                    className="h-9 px-3 text-xs font-semibold text-[#4A1519] bg-white border border-[#4A1519]/30 rounded-md shadow-sm hover:bg-[#4A1519]/5 transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <span>📥</span> Export CSV
                  </button>
                </div>
              </div>

              {/* Department-wise Summary Chips for IQAC / Principal / Registrar */}
              {(isIQAC || isPrincipal || isRegistrar || isMasterUser) && Object.keys(nonLoggedDeptCounts).length > 0 && (
                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                      Department Breakdown:
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDeptFilter('ALL')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer flex items-center gap-1 ${
                        selectedDeptFilter === 'ALL'
                          ? 'bg-[#4A1519] text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <span>All Depts</span>
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${selectedDeptFilter === 'ALL' ? 'bg-white/20 text-white' : 'bg-white text-slate-700'}`}>
                        {nonLoggedAllDeptsList.length}
                      </span>
                    </button>
                    {Object.entries(nonLoggedDeptCounts)
                      .sort((a, b) => a[0].localeCompare(b[0]))
                      .map(([deptCode, count]) => (
                        <button
                          key={deptCode}
                          type="button"
                          onClick={() => setSelectedDeptFilter(deptCode)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer flex items-center gap-1 ${
                            selectedDeptFilter === deptCode
                              ? 'bg-[#4A1519] text-white shadow-xs'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <span>{deptCode}</span>
                          <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${selectedDeptFilter === deptCode ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-800'}`}>
                            {count}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {/* Non-Logged Faculty Table */}
              {(() => {
                const q = nonLoggedSearch.trim().toLowerCase();
                const filteredNonLogged = nonLoggedFacultyRows.filter((r) =>
                  (!aidedOnlyFilter || isAidedFacultyRecord(r)) && (
                    !q ||
                    (r.name || '').toLowerCase().includes(q) ||
                    (r.email || '').toLowerCase().includes(q) ||
                    (r.department || '').toLowerCase().includes(q) ||
                    (r.designation || '').toLowerCase().includes(q)
                  )
                );

                return (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white shadow-xs">
                    <div className="p-2.5 bg-slate-100 border-b border-slate-200 flex justify-between items-center text-xs font-bold text-slate-700">
                      <span>
                        Showing {filteredNonLogged.length} Non-Logged / Not Started Faculty Member(s)
                      </span>
                      <span className="text-slate-500 font-normal text-[11px]">
                        Academic Period: {selectedTimeline} ({isHod && !isIQAC && !isPrincipal && !isRegistrar ? (user?.department || 'Dept') : selectedDeptFilter})
                      </span>
                    </div>
                    <table className="min-w-full text-left bg-white">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50">
                          <th className="py-2.5 px-3 w-14">S.No</th>
                          <th className="py-2.5 px-3">Faculty Name</th>
                          <th className="py-2.5 px-3">Designation</th>
                          <th className="py-2.5 px-3">Faculty Email</th>
                          <th className="py-2.5 px-3">Dept</th>
                          <th className="py-2.5 px-3">Academic Year</th>
                          <th className="py-2.5 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredNonLogged.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 px-3 text-center text-xs text-slate-500 italic">
                              All faculty members in this selection have logged in and started or submitted their appraisal for {selectedTimeline}.
                            </td>
                          </tr>
                        ) : (
                          filteredNonLogged.map((row, idx) => (
                            <tr key={row.id || idx} className="border-b border-slate-100 text-xs text-slate-700 hover:bg-[#4A1519]/5 transition">
                              <td className="py-2.5 px-3 font-medium text-slate-500">{idx + 1}</td>
                              <td className="py-2.5 px-3 font-semibold text-slate-900">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{row.name}</span>
                                  {isAidedFacultyRecord(row) && (
                                    <span className="px-1.5 py-0.2 rounded text-[9.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200 uppercase">
                                      Aided
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-200">
                                  {row.designation}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-slate-600 text-[11px]">{row.email}</td>
                              <td className="py-2.5 px-3">
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-[#4A1519] border border-slate-200">
                                  {row.department}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-medium text-slate-800">{selectedTimeline}</td>
                              <td className="py-2.5 px-3">
                                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-rose-50 text-rose-700 border border-rose-200 shadow-xs inline-flex items-center gap-1">
                                  <span>🚫</span> Not Logged In
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm shadow-black/5">
          <h3 className="text-sm font-bold uppercase tracking-wide text-gray-700">
            My Report Submission History
          </h3>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 px-2">Academic Year</th>
                  <th className="py-2 px-2">Submission Date</th>
                  <th className="py-2 px-2">
                    {(isMasterUser ? masterAppraisalMode === 'AIDED' : (mySubmissions.length > 0 && mySubmissions.every((r) => isNonMarkableAppraisal(r, user)))) ? 'Report Category' : 'Converted Score'}
                  </th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Remarks / Feedback</th>
                  <th className="py-2 px-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs font-medium text-gray-700">
                {mySubmissions.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="text-center py-6 text-xs text-gray-400 italic">
                      {`No Annual Faculty Report submissions found for your account (${user?.email}) on the cloud database.`}
                    </td>
                  </tr>
                ) : (
                  mySubmissions.map((row) => {
                    const rawDate = row.submittedAt || row.createdAt;
                    const localSubmissionDate = rawDate && !isNaN(new Date(rawDate).getTime())
                      ? new Date(rawDate).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
                      : '—';
                    const isRowAided = isMasterUser ? (masterAppraisalMode === 'AIDED') : isNonMarkableAppraisal(row, user);
                    const iqStHist = (row.iqacStatus || '').toUpperCase();
                    const apStHist = (row.appraisalStatus || '').toUpperCase();
                    const isIqacVerifiedHistory = isIqacApprovedRecord(row);
                    const activeStatus = (row.appraisalStatus || 'Pending').toUpperCase().trim();

                    return (
                      <tr key={row._id || row.id} className="border-b border-gray-100 hover:bg-gray-50/50 transition text-xs">
                        <td className="py-3 px-3 font-semibold text-gray-700">{row.timeline}</td>
                        <td className="py-3 px-3 text-gray-500">{localSubmissionDate}</td>
                        <td className="py-3 px-3 font-medium text-gray-800">
                          {isRowAided ? (
                            <span className="px-2 py-0.5 rounded text-[10.5px] font-bold bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
                              Aided (Non-Marking)
                            </span>
                          ) : (
                            <>
                              <span className="font-bold text-[#4A1519]">{row.convertedScore || "0"} / 200</span>
                              {row.hodSubsectionScores && Object.keys(row.hodSubsectionScores).length > 0 && (
                                <span className="ml-2 text-[9px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.2 rounded-full inline-block">
                                  ⚡ HoD Evaluated
                                </span>
                              )}
                            </>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          {(() => {
                            const isRatified = activeStatus === 'RATIFIED' || (row.principalApprovalStatus || '').toUpperCase() === 'RATIFIED';
                            if (activeStatus === 'DRAFT') {
                              return (
                                <span className="inline-block px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-slate-100 text-slate-700 border border-slate-300 shadow-sm">
                                  📝 Draft
                                </span>
                              );
                            }
                            if (isRegistrarSubmissionRecord(row) && !isRatified) {
                              const prDone = isRegistrarPrincipalApproved(row);
                              if (prDone) {
                                return (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm">
                                    <span>✔</span> Approved by Principal
                                  </span>
                                );
                              }
                              return (
                                <span className="inline-block px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-200 shadow-sm">
                                  ⏳ Pending Principal Review
                                </span>
                              );
                            }
                            if (isRatified && isIqacVerifiedHistory) {
                              return (
                                <div className="flex flex-col gap-1 items-start">
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm">
                                    <span>🔒</span> Ratified
                                  </span>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[8.5px] font-black uppercase bg-blue-100 text-blue-900 border border-blue-300 shadow-sm">
                                    <span>📊</span> IQAC Verified
                                  </span>
                                </div>
                              );
                            } else if (isIqacVerifiedHistory) {
                              return (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-blue-100 text-blue-900 border border-blue-300 shadow-sm">
                                  <span>📊</span> IQAC Verified
                                </span>
                              );
                            } else if (isRatified) {
                              return (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-sm">
                                  <span>🔒</span> Ratified
                                </span>
                              );
                            } else if (activeStatus === 'APPROVED') {
                              if (isHodSubmissionRecord(row) || isDeanSubmissionRecord(row)) {
                                return (
                                  <span className="inline-block px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-200 shadow-sm">
                                    ⏳ Pending IQAC Review
                                  </span>
                                );
                              }
                              return (
                                <span className="inline-block px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-green-50 text-green-700 border border-green-200 shadow-sm">
                                  ✔ Approved
                                </span>
                              );
                            } else if (activeStatus === 'NOT APPROVED' || activeStatus === 'REJECTED') {
                              return (
                                <span className="inline-block px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-rose-50 text-rose-700 border border-rose-200 shadow-sm">
                                  ⚠ Fix Needed
                                </span>
                              );
                            } else {
                              return (
                                <span className="inline-block px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-50 text-amber-700 border border-amber-200 shadow-sm">
                                  {(isHodSubmissionRecord(row) || isDeanSubmissionRecord(row)) ? '⏳ Pending IQAC Review' : 'Pending'}
                                </span>
                              );
                            }
                          })()}
                        </td>
                        <td className="py-3 px-3 max-w-xs break-words whitespace-normal text-gray-600 font-normal leading-relaxed space-y-1">
                          {row.principalRemarks && (
                            <div className="bg-emerald-50/90 border border-emerald-200 rounded-lg p-2 text-[11px] text-emerald-900">
                              🎓 <span className="font-bold text-emerald-950">Principal Commendation:</span> "{row.principalRemarks}"
                            </div>
                          )}
                          {row.iqacAuditRemarks && (
                            <div className="bg-blue-50/90 border border-blue-200 rounded-lg p-2 text-[11px] text-blue-950">
                              📊 <span className="font-bold text-blue-900">IQAC Audit Note:</span> "{row.iqacAuditRemarks}"
                            </div>
                          )}
                          {row.hodRemarks && (
                            <div className="bg-gray-50/80 border border-gray-100 rounded-lg p-2 text-[11px]">
                              💬 <span className="font-semibold text-gray-700">HOD Remarks:</span> "{row.hodRemarks}"
                            </div>
                          )}
                          {row.subsectionRemarks && Object.keys(row.subsectionRemarks).some(k => row.subsectionRemarks[k] && String(row.subsectionRemarks[k]).trim()) && (
                            <div className="space-y-1 mt-1">
                              {Object.entries(row.subsectionRemarks).map(([subKey, remark]) => {
                                if (!remark || !String(remark).trim()) return null;
                                return (
                                  <div key={subKey} className="bg-amber-50/80 border border-amber-200/70 rounded-lg p-2 text-[11px] text-amber-950">
                                    💬 <span className="font-bold text-[#4A1519]">{getSectionAndSubsectionLabel(subKey)}:</span> "{remark}"
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {!row.hodRemarks && (!row.subsectionRemarks || !Object.keys(row.subsectionRemarks).some(k => row.subsectionRemarks[k] && String(row.subsectionRemarks[k]).trim())) && (!row.principalRemarks && !row.iqacAuditRemarks) ? (
                            <span className="text-gray-300 italic">—</span>
                          ) : null}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const flattened = flattenAppraisalRecord(row);
                                const effScores = computeEffectiveScores(flattened, row.hodSubsectionScores || {}, row.department);
                                exportAppraisalToPDF({
                                  user: {
                                    name: row.facultyName || row.name || user?.name || 'Faculty Member',
                                    email: row.facultyEmail || row.email || user?.email || '',
                                    role: row.role || 'Faculty',
                                  },
                                  timeline: row.timeline,
                                  sectionData: flattened,
                                  scores: effScores,
                                  record: row,
                                  isAided: isRowAided,
                                });
                              }}
                              className="text-[10.5px] py-1 px-2 bg-white border border-[#4A1519] text-[#4A1519] hover:bg-[#4A1519] hover:text-white font-medium rounded shadow-xs transition flex items-center gap-0.5"
                              title="Download PDF / Print Document"
                            >
                              <span>📄</span> PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const flattened = flattenAppraisalRecord(row);
                                exportAppraisalToExcel({
                                  user,
                                  timeline: row.timeline,
                                  sectionData: flattened,
                                  scores: computeEffectiveScores(flattened, row.hodSubsectionScores || {}, row.department),
                                  record: row,
                                  isAided: isRowAided,
                                });
                              }}
                              className="text-[10.5px] py-1 px-2 bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-600 hover:text-white font-medium rounded shadow-xs transition flex items-center gap-0.5"
                              title="Download Excel Workbook"
                            >
                              <span>📊</span> Excel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setWorkspaceByTimeline((prev) => ({
                                  ...prev,
                                  [row.timeline]: flattenAppraisalRecord(row),
                                }));
                                setSelectedTimeline(row.timeline);
                                setActiveView('section1');
                              }}
                              className="text-[10.5px] py-1 px-2.5 bg-[#4A1519] hover:bg-[#3B1013] text-white font-medium rounded shadow-xs transition-all"
                            >
                              {(['PENDING', 'APPROVED', 'RATIFIED', 'SUBMITTED', 'HOD APPROVED'].includes((row.appraisalStatus || '').toUpperCase().trim()) || isFormFrozenForFaculty) ? '👁️ View Submission' : '✏️ Edit Draft'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Drill-down detail panel â€” shown when any View button is clicked */}
      {selectedAppraisal && (
        <DetailedReviewView
          appraisal={selectedAppraisal}
          isHodView={isHod}
          isIqacView={isIQAC || isPrincipal}
          canViewAidedMarks={Boolean(isIQAC && canViewAidedMarks)}
          onClose={() => {
            setSelectedAppraisal(null);
            setSelectedReviewAppraisal(null);
            setHodRemarksInput('');
            setHodSubsectionRemarks({});
            setHodSubsectionScores({});
            setIqacRemarksInput('');
          }}
          onExportPDF={handlePrintDocument}
          hodControls={isHod && selectedReviewAppraisal && selectedAppraisal.principalApprovalStatus !== 'Ratified' && selectedAppraisal.appraisalStatus !== 'Ratified' && String(selectedAppraisal.appraisalStatus || '').toUpperCase().trim() !== 'DRAFT' ? {
            remarksValue: hodRemarksInput,
            onRemarksChange: setHodRemarksInput,
            subsectionRemarks: hodSubsectionRemarks,
            onSubsectionRemarkChange: (key, val) => setHodSubsectionRemarks(prev => ({ ...prev, [key]: val })),
            subsectionScores: hodSubsectionScores,
            onSubsectionScoreChange: (key, val) => setHodSubsectionScores(prev => ({ ...prev, [key]: val })),
            onAction: processHodReviewAction,
          } : null}
          principalControls={null}
          iqacControls={(isIQAC || isPrincipal) && selectedAppraisal ? {
            remarksValue: iqacRemarksInput,
            onRemarksChange: setIqacRemarksInput,
            onVerify: (targetStatus) => handleIqacVerifySubmission(selectedAppraisal._id || selectedAppraisal.id, selectedAppraisal.facultyEmail || selectedAppraisal.email, selectedAppraisal.timeline, iqacRemarksInput, targetStatus),
            onToggleExclusion: () => handleIqacToggleExclusion(selectedAppraisal._id || selectedAppraisal.id, Boolean(selectedAppraisal.iqacExcluded), selectedAppraisal.facultyEmail || selectedAppraisal.email, selectedAppraisal.timeline),
            isVerified: isApprovedByActiveAuthority(selectedAppraisal),
            isExcluded: Boolean(selectedAppraisal.iqacExcluded),
            isViewOnly: Boolean(
              (isIQAC || isPrincipal) && (
                leadershipTopBox === 'HOD_APPROVALS' ||
                String(selectedAppraisal.appraisalStatus || '').toUpperCase().trim() === 'DRAFT' ||
                Boolean(selectedAppraisal.isDraft) ||
                (isNonMarkableAppraisal(selectedAppraisal) &&
                  !isHodSubmissionRecord(selectedAppraisal) &&
                  !isDeanSubmissionRecord(selectedAppraisal) &&
                  !isRegistrarSubmissionRecord(selectedAppraisal) &&
                  !isHodApprovedOrLater(selectedAppraisal))
              )
            ),
            viewerRole: isPrincipal ? 'Principal' : 'IQAC'
          } : null}
        />
      )}
    </div>
    );
  };

  const renderSectionOne = () => (
    <AppraisalFormContext.Provider
      value={{
        selectedTimeline,
        activeSubsection,
        setActiveSubsection,
        hackathonPrizes: currentSectionData.hackathonPrizes || [],
        hackathonMentoring: currentSectionData.hackathonMentoring || [],
        hideMarkingScheme: isCurrentUserAided,
        skipValidation: isCurrentUserAided,
        isArch,
      }}
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px] 2xl:grid-cols-[minmax(0,1fr)_300px] xl:items-start">
      <div className="space-y-3 min-w-0 pb-36 sm:pb-32">
        {isFormFrozenForFaculty && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 flex items-center gap-2.5 shadow-xs print-hidden">
            <span className="px-2 py-0.5 rounded bg-rose-700 text-white text-[10px] font-black uppercase tracking-wider shrink-0">
              Locked
            </span>
            <span>
              The appraisal form is locked by the administration. You can view your entries and download PDF, but cannot edit or submit.
            </span>
          </div>
        )}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-black/5">
          {/* Title row + export buttons */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold uppercase tracking-wide text-gray-700">
                  Annual Faculty Report
                </p>
                <span className="px-2 py-0.5 rounded-full text-xs font-black bg-[#4A1519] text-white shadow-xs">
                  Academic Year: {selectedTimeline}
                </span>
                {isCurrentUserAided && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                    🏛️ Grant-in-Aid (Aided • Non-Marking)
                  </span>
                )}
              </div>
              <h2 className="mt-1 text-lg font-semibold text-slate-900">
                Teaching &amp; Learning
              </h2>
            </div>

            {/* Top Form Controls: Exports */}
            <div className="flex flex-wrap items-center gap-2 print-hidden">
              <button
                type="button"
                onClick={exportToPDF}
                className="py-1.5 px-3 text-xs rounded-lg font-medium border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition flex items-center gap-1 shadow-xs"
              >
                <span>📄</span> PDF
              </button>
              <button
                type="button"
                onClick={exportToExcel}
                className="py-1.5 px-3 text-xs rounded-lg font-medium border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition flex items-center gap-1 shadow-xs"
              >
                <span>📊</span> Excel
              </button>
            </div>
          </div>
        </div>

        {/* Cross-Section Dynamic Auto-Suggest Datalists */}
        <datalist id="autofill-course-codes">
          {(autoFillLists.courseCodes || []).map((val) => (
            <option key={val} value={val} />
          ))}
        </datalist>
        <datalist id="autofill-course-names">
          {(autoFillLists.courseNames || []).map((val) => (
            <option key={val} value={val} />
          ))}
        </datalist>
        <datalist id="autofill-institutions">
          {(autoFillLists.institutions || []).map((val) => (
            <option key={val} value={val} />
          ))}
        </datalist>
        <datalist id="autofill-journals">
          {(autoFillLists.journals || []).map((val) => (
            <option key={val} value={val} />
          ))}
        </datalist>

        {/* Section I Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === 'I' ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle('I', e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === 'I' ? 'bg-orange-50/50 border-b border-orange-100' : 'hover:bg-gray-50'}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION I: Teaching & Learning</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.I : 'Scores update instantly • Max Section mark: 50'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === 'I' ? '▲ Collapse' : '▼ Expand'}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === 'I' ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
        <DynamicArraySection
          title="1.1 Courses Handled"
          subtitle="(Calculation Rubric: 1 course = 3 marks | 2 courses = 6 marks | 3+ courses = 8 marks max)"
          subScore={scores.sub1_1 || 0}
          maxScore={8}
          rows={currentSectionData.coursesHandled || []}
          rowErrors={sectionValidation.rowErrors.coursesHandled}
          canAdd={canAddCoursesHandled(currentSectionData.coursesHandled || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('coursesHandled', {
              courseCode: '',
              section: '',
              courseName: '',
              type: '',
              semester: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('coursesHandled', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('coursesHandled', rowId)}
          columns={coursesHandledColumns}
        />

        <DynamicArraySection
          title="1.2 Course File"
          subtitle="(Calculation Rubric: Full compliance = 5 marks | Partial compliance = 3 marks | Max 5 marks)"
          subScore={scores.sub1_2 || 0}
          maxScore={5}
          rows={currentSectionData.courseFiles || []}
          rowErrors={sectionValidation.rowErrors.courseFiles}
          canAdd={canAddCourseFiles(currentSectionData.courseFiles || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('courseFiles', {
              courseCode: '',
              section: '',
              courseName: '',
              compliance: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('courseFiles', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('courseFiles', rowId)}
          columns={courseFilesColumns}
        />

        <DynamicArraySection
          title="1.3 Course Design"
          subtitle="(Calculation Rubric: 2 marks per entry | Max 5 marks)"
          subScore={scores.sub1_3 || 0}
          maxScore={5}
          rows={currentSectionData.coursesDesigned || []}
          rowErrors={sectionValidation.rowErrors.coursesDesigned}
          canAdd={canAddCoursesDesigned(currentSectionData.coursesDesigned || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('coursesDesigned', {
              courseCode: '',
              courseName: '',
              remarks: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('coursesDesigned', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('coursesDesigned', rowId)}
          columns={coursesDesignedColumns}
        />

        <DynamicArraySection
          title="1.4 Value-Added"
          subtitle="(Calculation Rubric: 2 marks per entry | Max 4 marks)"
          subScore={scores.sub1_4 || 0}
          maxScore={4}
          rows={currentSectionData.valueAdded || []}
          rowErrors={sectionValidation.rowErrors.valueAdded}
          canAdd={canAddValueAdded(currentSectionData.valueAdded || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('valueAdded', {
              courseName: '',
              particulars: '',
              studentCount: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('valueAdded', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('valueAdded', rowId)}
          columns={valueAddedColumns}
        />

        {isArch ? (
          <>
            <DynamicArraySection
              title="1.5.1 Innovative Teaching Methods (Pedagogy & Fieldwork)"
              subtitle="(Calculation Rubric: ≥3 methods = 5 marks | 2 methods = 4 marks | 1 method = 2 marks | Max 5 marks)"
              subScore={scores.sub1_5 || 0}
              maxScore={5}
              rows={currentSectionData.innovativeMethods || []}
              rowErrors={sectionValidation.rowErrors.innovativeMethods}
              canAdd={canAddInnovativeMethods(currentSectionData.innovativeMethods || [])}
              disabled={!isEditable}
              onAdd={() =>
                addArrayRow('innovativeMethods', {
                  courseCode: '',
                  section: '',
                  method: '',
                  semesterType: '',
                  evidenceLink: '',
                })
              }
              onChange={(rowId, field, value) =>
                updateArrayRow('innovativeMethods', rowId, field, value)
              }
              onRemove={(rowId) => removeArrayRow('innovativeMethods', rowId)}
              columns={innovativeMethodsColumns}
            />

            <DynamicArraySection
              title="1.5.2 Studio Based Teaching and Design Education"
              subtitle="(Calculation Rubric: 2 marks per studio activity | Max 3 marks)"
              subScore={scores.sub1_5_2 || 0}
              maxScore={3}
              rows={currentSectionData.studioPedagogy || []}
              rowErrors={sectionValidation.rowErrors.studioPedagogy}
              canAdd={canAddStudioPedagogy(currentSectionData.studioPedagogy || [])}
              disabled={!isEditable}
              onAdd={() =>
                addArrayRow('studioPedagogy', {
                  activityName: '',
                  batchOrSem: '',
                  outcomes: '',
                  evidenceLink: '',
                })
              }
              onChange={(rowId, field, value) =>
                updateArrayRow('studioPedagogy', rowId, field, value)
              }
              onRemove={(rowId) => removeArrayRow('studioPedagogy', rowId)}
              columns={studioPedagogyColumns}
            />

            <DynamicArraySection
              title="1.6 Educational Tours & Case Study Visits"
              subtitle="(Calculation Rubric: Educational Tour = 4 marks | Case Study Visit = 2 marks | Max 4 marks)"
              subScore={scores.sub1_6 || 0}
              maxScore={4}
              rows={currentSectionData.educationalTours || []}
              rowErrors={sectionValidation.rowErrors.educationalTours}
              canAdd={canAddEducationalTours(currentSectionData.educationalTours || [])}
              disabled={!isEditable}
              onAdd={() =>
                addArrayRow('educationalTours', {
                  tourType: '',
                  place: '',
                  batch: '',
                  evidenceLink: '',
                })
              }
              onChange={(rowId, field, value) =>
                updateArrayRow('educationalTours', rowId, field, value)
              }
              onRemove={(rowId) => removeArrayRow('educationalTours', rowId)}
              columns={educationalToursColumns}
            />
          </>
        ) : (
          <>
            <DynamicArraySection
              title="1.5 Innovative Methods"
              subtitle="(Calculation Rubric: ≥3 methods = 5 marks | 2 methods = 4 marks | 1 method = 2 marks | Max 5 marks)"
              subScore={scores.sub1_5 || 0}
              maxScore={5}
              rows={currentSectionData.innovativeMethods || []}
              rowErrors={sectionValidation.rowErrors.innovativeMethods}
              canAdd={canAddInnovativeMethods(currentSectionData.innovativeMethods || [])}
              disabled={!isEditable}
              onAdd={() =>
                addArrayRow('innovativeMethods', {
                  courseCode: '',
                  section: '',
                  method: '',
                  semesterType: '',
                  evidenceLink: '',
                })
              }
              onChange={(rowId, field, value) =>
                updateArrayRow('innovativeMethods', rowId, field, value)
              }
              onRemove={(rowId) => removeArrayRow('innovativeMethods', rowId)}
              columns={innovativeMethodsColumns}
            />

            <DynamicArraySection
              title="1.6 Academic Collaborations"
              subtitle="(Calculation Rubric: 4 marks per entry | Max 4 marks)"
              subScore={scores.sub1_6 || 0}
              maxScore={4}
              rows={currentSectionData.academicCollaborations || []}
              rowErrors={sectionValidation.rowErrors.academicCollaborations}
              canAdd={canAddAcademicCollaborations(currentSectionData.academicCollaborations || [])}
              disabled={!isEditable}
              onAdd={() =>
                addArrayRow('academicCollaborations', {
                  organization: '',
                  collaborationType: '',
                  semesterType: '',
                  evidenceLink: '',
                })
              }
              onChange={(rowId, field, value) =>
                updateArrayRow('academicCollaborations', rowId, field, value)
              }
              onRemove={(rowId) => removeArrayRow('academicCollaborations', rowId)}
              columns={academicCollaborationsColumns}
            />
          </>
        )}

        <DynamicArraySection
          title="1.7 Mentoring System"
          subtitle="(Calculation Rubric: Mentee Count > 0 with complete mentoring details = 2 marks | Else = 0 marks)"
          subScore={scores.sub1_7 || 0}
          maxScore={2}
          rows={
            (Array.isArray(currentSectionData.mentoring) && currentSectionData.mentoring.length > 0)
              ? currentSectionData.mentoring
              : (currentSectionData.mentoring && typeof currentSectionData.mentoring === 'object' && Object.keys(currentSectionData.mentoring).length > 0 && !Array.isArray(currentSectionData.mentoring))
                ? [currentSectionData.mentoring]
                : [{ id: 'mentoring-1', menteeCount: '', batch: '', description: '', evidenceLink: '' }]
          }
          rowErrors={sectionValidation.rowErrors?.mentoring}
          canAdd={false}
          showAdd={false}
          showRemove={false}
          disabled={!isEditable}
          onChange={(rowId, field, value) =>
            updateArrayRow('mentoring', rowId, field, value)
          }
          columns={mentoringColumns}
        />

        <DynamicArraySection
          title="1.8 NPTEL Certifications"
          subtitle="(Calculation Rubric: 2 marks per NPTEL/SWAYAM certification completed | Max 4 marks)"
          subScore={scores.sub1_8 || 0}
          maxScore={4}
          rows={currentSectionData.certifications || []}
          rowErrors={sectionValidation.rowErrors.certifications}
          canAdd={canAddCertifications(currentSectionData.certifications || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('certifications', {
              courseName: '',
              platform: '',
              certType: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('certifications', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('certifications', rowId)}
          columns={certificationsColumns}
        />

        <DynamicArraySection
          title="1.9 Student Feedback"
          subtitle="(Calculation Rubric: >90% = 4 marks | 80-90% = 3 marks | 75-80% = 1 mark | Max 4 marks)"
          subScore={scores.sub1_9 || 0}
          maxScore={4}
          rows={currentSectionData.studentFeedback || []}
          rowErrors={sectionValidation.rowErrors.studentFeedback}
          canAdd={canAddStudentFeedback(currentSectionData.studentFeedback || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('studentFeedback', {
              courseName: '',
              feedbackPct: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('studentFeedback', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('studentFeedback', rowId)}
          columns={studentFeedbackColumns}
        />

        <DynamicArraySection
          title="1.10 Result Analysis — Student Pass % (End-Sem Results)"
          subtitle={isArch ? "(Calculation Rubric: Average Pass % ≥90% = 3 marks | 70-89% = 2 marks | 60-69% = 1 mark | Max 3 marks)" : "(Calculation Rubric: Average Pass % ≥90% = 5 marks | 80-89% = 4 marks | 70-79% = 3 marks | 60-69% = 2 marks | <60% = 1 mark | Max 5 marks)"}
          subScore={scores.sub1_10 || 0}
          maxScore={isArch ? 3 : 5}
          rows={currentSectionData.resultAnalysis || []}
          rowErrors={sectionValidation.rowErrors.resultAnalysis}
          canAdd={canAddResultAnalysis(currentSectionData.resultAnalysis || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('resultAnalysis', {
              courseCode: '',
              section: '',
              courseName: '',
              passPercentage: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('resultAnalysis', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('resultAnalysis', rowId)}
          columns={resultAnalysisColumns}
        />

        <DynamicArraySection
          title="1.11 Course Outcome (CO) Attainment — Direct OBE Assessment"
          subtitle={isArch ? "(Calculation Rubric: Average Attainment ≥70% = 3 marks | 60-69% = 2 marks | 50-59% = 1 mark | Max 3 marks)" : "(Calculation Rubric: Average Attainment ≥70% = 4 marks | 60-69% = 3 marks | 50-59% = 2 marks | Max 4 marks)"}
          subScore={scores.sub1_11 || 0}
          maxScore={isArch ? 3 : 4}
          rows={currentSectionData.coAttainment || []}
          rowErrors={sectionValidation.rowErrors.coAttainment}
          canAdd={canAddCoAttainment(currentSectionData.coAttainment || [])}
          disabled={!isEditable}
          onAdd={() =>
            addArrayRow('coAttainment', {
              courseCode: '',
              section: '',
              courseName: '',
              attainmentPct: '',
              evidenceLink: '',
            })
          }
          onChange={(rowId, field, value) =>
            updateArrayRow('coAttainment', rowId, field, value)
          }
          onRemove={(rowId) => removeArrayRow('coAttainment', rowId)}
          columns={coAttainmentColumns}
        />


            </div>
        </div>

        {/* Section II Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === 'II' ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle('II', e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === 'II' ? 'bg-orange-50/50 border-b border-orange-100' : 'hover:bg-gray-50'}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION II: Research Publications</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.II : 'Jan-Dec Calendar Year • Max Section mark: 55'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === 'II' ? '▲ Collapse' : '▼ Expand'}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === 'II' ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              {/* 2.1 Journal Papers */}
              <DynamicArraySection
                title="2.1 Journal Publications (SCI / Scopus Indexed)"
                subtitle="(Calculation Rubric: Q1 = 6 marks | Q2 = 4 marks | Q3 = 2 marks | Max 15 marks | Note: Give the first page as proof)"
                subScore={scores.sub2_1 || 0}
                maxScore={15}
                rows={currentSectionData.journalPapers || []}
                canAdd={canAddJournalPapers(currentSectionData.journalPapers || [])}
                disabled={!isEditable}
                onAdd={() =>
                  addArrayRow('journalPapers', {
                    paperTitle: '',
                    journalName: '',
                    tier: '',
                    evidenceLink: '',
                  })
                }
                onChange={(rowId, field, value) =>
                  updateArrayRow('journalPapers', rowId, field, value)
                }
                onRemove={(rowId) => removeArrayRow('journalPapers', rowId)}
                columns={journalPapersColumns}
              />

              {/* 2.2 Citations Received (Last 3 Years) */}
              <div onClick={() => setActiveSubsection('2.2')} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-black/5">
                <div className="mb-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4">
                  <div className="flex-1 min-w-0 pr-1 sm:pr-2">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <p className="text-sm font-bold uppercase tracking-wide text-gray-700">
                        2.2 Citations Received (Last 3 Years)
                      </p>
                      {!isCurrentUserAided && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-extrabold bg-[#4A1519]/10 text-[#4A1519] border border-[#4A1519]/20 shadow-xs whitespace-nowrap">
                          Subtotal: {scores.sub2_2 || 0} / 8
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-gray-500 font-medium mt-0.5 block tracking-wide italic normal-case break-words">
                      {isCurrentUserAided
                        ? getAidedSubsectionDescription('2.2', isArch)
                        : '(Calculation Rubric: ≥50 = 8 marks | 25–49 = 5 marks | 15–24 = 4 marks | 5–14 = 3 marks | 1–4 = 1 mark | Max 8 marks)'}
                    </span>
                  </div>
                </div>
                <div className="mt-3 space-y-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 sm:p-2.5">
                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start gap-2.5 sm:gap-3 w-full">
                      <div className="w-full sm:max-w-xs flex flex-col">
                        <span className="text-xs font-medium text-slate-700 mb-1 block">
                          Total Citations Count
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          placeholder="Total Citations Count"
                          title="Total Citations Count"
                          aria-label="Total Citations Count"
                          value={currentSectionData.citationsReceived?.totalCount || ''}
                          onFocus={() => setActiveSubsection('2.2')}
                          onKeyDown={handleWholeNumberKeyDown}
                          onPaste={(e) => {
                            e.preventDefault();
                            const val = sanitizeWholeNumberInput(e.clipboardData.getData('text'));
                            updateCurrentTimeline((prev) => ({
                              ...prev,
                              citationsReceived: typeof prev.citationsReceived === 'object' && prev.citationsReceived !== null && !Array.isArray(prev.citationsReceived)
                                ? { ...prev.citationsReceived, totalCount: val }
                                : { totalCount: val, evidenceLink: '' }
                            }));
                          }}
                          onChange={(e) => {
                            const val = sanitizeWholeNumberInput(e.target.value);
                            updateCurrentTimeline((prev) => ({
                              ...prev,
                              citationsReceived: typeof prev.citationsReceived === 'object' && prev.citationsReceived !== null && !Array.isArray(prev.citationsReceived)
                                ? { ...prev.citationsReceived, totalCount: val }
                                : { totalCount: val, evidenceLink: '' }
                            }));
                          }}
                          disabled={!isEditable}
                          className="w-full rounded-md border border-slate-200 bg-white h-[38px] sm:h-8 py-1 px-2.5 text-xs text-slate-800 outline-none transition focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 disabled:bg-slate-100 disabled:cursor-not-allowed truncate whitespace-nowrap"
                        />
                      </div>
                      <div className="w-full sm:flex-1 sm:min-w-[240px] flex flex-col">
                        <span className="text-xs font-medium text-slate-700 mb-1 block">
                          Supporting Document Link
                        </span>
                        <AppLinkInput
                          value={currentSectionData.citationsReceived?.evidenceLink || ''}
                          onFocus={() => setActiveSubsection('2.2')}
                          onChange={(val) => {
                            updateCurrentTimeline((prev) => ({
                              ...prev,
                              citationsReceived: typeof prev.citationsReceived === 'object' && prev.citationsReceived !== null && !Array.isArray(prev.citationsReceived)
                                ? { ...prev.citationsReceived, evidenceLink: val }
                                : { totalCount: '', evidenceLink: val }
                            }));
                          }}
                          disabled={!isEditable}
                          placeholder="Supporting Document Link"
                          title="Supporting Document Link for Citations Received"
                          ariaLabel="Supporting Document Link for Citations Received"
                          skipValidation={isCurrentUserAided}
                          hasError={!isCurrentUserAided && (
                            (Number(currentSectionData.citationsReceived?.totalCount || 0) > 0 && !String(currentSectionData.citationsReceived?.evidenceLink || '').trim()) ||
                            (Boolean(String(currentSectionData.citationsReceived?.evidenceLink || '').trim()) && !parseLink(currentSectionData.citationsReceived?.evidenceLink).valid)
                          )}
                          errorText={
                            !isCurrentUserAided && Number(currentSectionData.citationsReceived?.totalCount || 0) > 0 && !String(currentSectionData.citationsReceived?.evidenceLink || '').trim()
                              ? 'Supporting link required (e.g. Google Drive link).'
                              : ''
                          }
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 2.3 Total Q1 Citations */}
              <div onClick={() => setActiveSubsection('2.3')} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-black/5">
                <div className="mb-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4">
                  <div className="flex-1 min-w-0 pr-1 sm:pr-2">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <p className="text-sm font-bold uppercase tracking-wide text-gray-700">
                        2.3 Total Q1 Citations
                      </p>
                      {!isCurrentUserAided && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-extrabold bg-[#4A1519]/10 text-[#4A1519] border border-[#4A1519]/20 shadow-xs whitespace-nowrap">
                          Subtotal: {scores.sub2_3 || 0} / 7
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-gray-500 font-medium mt-0.5 block tracking-wide italic normal-case break-words">
                      {isCurrentUserAided
                        ? getAidedSubsectionDescription('2.3', isArch)
                        : '(Calculation Rubric: ≥25 = 7 marks | 15–24 = 5 marks | 6–14 = 3 marks | 1–5 = 1 mark | Max 7 marks)'}
                    </span>
                  </div>
                </div>
                <div className="mt-3 space-y-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 sm:p-2.5">
                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start gap-2.5 sm:gap-3 w-full">
                      <div className="w-full sm:max-w-xs flex flex-col">
                        <span className="text-xs font-medium text-slate-700 mb-1 block">
                          Q1 Citations Count
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          placeholder="Q1 Citations Count"
                          title="Q1 Citations Count"
                          aria-label="Q1 Citations Count"
                          value={currentSectionData.q1Citations?.totalCount || ''}
                          onFocus={() => setActiveSubsection('2.3')}
                          onKeyDown={handleCountKeyDown}
                          onPaste={(e) => {
                            e.preventDefault();
                            const val = sanitizeCountInput(e.clipboardData.getData('text'));
                            updateCurrentTimeline((prev) => ({
                              ...prev,
                              q1Citations: typeof prev.q1Citations === 'object' && prev.q1Citations !== null && !Array.isArray(prev.q1Citations)
                                ? { ...prev.q1Citations, totalCount: val }
                                : { totalCount: val, evidenceLink: '' }
                            }));
                          }}
                          onChange={(e) => {
                            const val = sanitizeCountInput(e.target.value);
                            updateCurrentTimeline((prev) => ({
                              ...prev,
                              q1Citations: typeof prev.q1Citations === 'object' && prev.q1Citations !== null && !Array.isArray(prev.q1Citations)
                                ? { ...prev.q1Citations, totalCount: val }
                                : { totalCount: val, evidenceLink: '' }
                            }));
                          }}
                          disabled={!isEditable}
                          className="w-full rounded-md border border-slate-200 bg-white h-[38px] sm:h-8 py-1 px-2.5 text-xs text-slate-800 outline-none transition focus:border-[#4A1519] focus:ring-2 focus:ring-[#4A1519]/20 disabled:bg-slate-100 disabled:cursor-not-allowed truncate whitespace-nowrap"
                        />
                      </div>
                      <div className="w-full sm:flex-1 sm:min-w-[240px] flex flex-col">
                        <span className="text-xs font-medium text-slate-700 mb-1 block">
                          Supporting Document Link
                        </span>
                        <AppLinkInput
                          value={currentSectionData.q1Citations?.evidenceLink || ''}
                          onFocus={() => setActiveSubsection('2.3')}
                          onChange={(val) => {
                            updateCurrentTimeline((prev) => ({
                              ...prev,
                              q1Citations: typeof prev.q1Citations === 'object' && prev.q1Citations !== null && !Array.isArray(prev.q1Citations)
                                ? { ...prev.q1Citations, evidenceLink: val }
                                : { totalCount: '', evidenceLink: val }
                            }));
                          }}
                          disabled={!isEditable}
                          placeholder="Supporting Document Link"
                          title="Supporting Document Link for Q1 Citations"
                          ariaLabel="Supporting Document Link for Q1 Citations"
                          skipValidation={isCurrentUserAided}
                          hasError={!isCurrentUserAided && (
                            (Number(currentSectionData.q1Citations?.totalCount || 0) > 0 && !String(currentSectionData.q1Citations?.evidenceLink || '').trim()) ||
                            (Boolean(String(currentSectionData.q1Citations?.evidenceLink || '').trim()) && !parseLink(currentSectionData.q1Citations?.evidenceLink).valid)
                          )}
                          errorText={
                            !isCurrentUserAided && Number(currentSectionData.q1Citations?.totalCount || 0) > 0 && !String(currentSectionData.q1Citations?.evidenceLink || '').trim()
                              ? 'Supporting link required (e.g. Google Drive link).'
                              : ''
                          }
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 2.4 Books / Chapters */}
              <DynamicArraySection
                title="2.4 Books / Book Chapters Published"
                subtitle="(Calculation Rubric: Book (Author) = 5 marks | Chapter/Editor = 2 marks | Max 5 marks)"
                subScore={scores.sub2_4 || 0}
                maxScore={5}
                rows={currentSectionData.bookPublications || []}
                canAdd={canAddBookPublications(currentSectionData.bookPublications || [])}
                disabled={!isEditable}
                onAdd={() =>
                  addArrayRow('bookPublications', {
                    title: '',
                    type: '',
                    evidenceLink: '',
                  })
                }
                onChange={(rowId, field, value) =>
                  updateArrayRow('bookPublications', rowId, field, value)
                }
                onRemove={(rowId) => removeArrayRow('bookPublications', rowId)}
                columns={bookPublicationsColumns}
              />

              {/* 2.5 Conference Papers */}
              <DynamicArraySection
                title="2.5 Conference Publications (Scopus / Web of Science)"
                subtitle="(Calculation Rubric: 1 mark per paper entry | Max 4 marks)"
                subScore={scores.sub2_5 || 0}
                maxScore={4}
                rows={currentSectionData.conferencePapers || []}
                canAdd={canAddConferencePapers(currentSectionData.conferencePapers || [])}
                disabled={!isEditable}
                onAdd={() =>
                  addArrayRow('conferencePapers', {
                    paperTitle: '',
                    proceedingName: '',
                    evidenceLink: '',
                  })
                }
                onChange={(rowId, field, value) =>
                  updateArrayRow('conferencePapers', rowId, field, value)
                }
                onRemove={(rowId) => removeArrayRow('conferencePapers', rowId)}
                columns={conferencePapersColumns}
              />

              {/* 2.6 Research Collaborations / Creative Scholarship */}
              <DynamicArraySection
                title={isArch ? "2.6 Creative Scholarship and Professional Writing" : "2.6 Research Collaborations & Projects"}
                subtitle={isArch ? "(Calculation Rubric: Published Design Works / Creative Writings | Max 6 marks)" : "(Calculation Rubric: International = 3 marks | National/Industry = 2 marks | Max 5 marks)"}
                subScore={scores.sub2_6 || 0}
                maxScore={isArch ? 6 : 5}
                rows={currentSectionData.researchCollaborations || []}
                canAdd={canAddResearchCollaborations(currentSectionData.researchCollaborations || [])}
                disabled={!isEditable}
                onAdd={() =>
                  addArrayRow('researchCollaborations', {
                    title: '',
                    partner: '',
                    type: '',
                    nirfRanking: '',
                    qsRanking: '',
                    evidenceLink: '',
                  })
                }
                onChange={(rowId, field, value) =>
                  updateArrayRow('researchCollaborations', rowId, field, value)
                }
                onRemove={(rowId) => removeArrayRow('researchCollaborations', rowId)}
                columns={researchCollaborationsColumns}
              />

              {/* 2.7 PhD Registered */}
              <DynamicArraySection
                title="2.7 PhD Scholars Guided (Registered)"
                subtitle="(Calculation Rubric: 1 mark per active registered scholar entry | Max 5 marks)"
                subScore={scores.sub2_7 || 0}
                maxScore={5}
                rows={currentSectionData.phdRegistered || []}
                canAdd={canAddPhdRegistered(currentSectionData.phdRegistered || [])}
                disabled={!isEditable}
                onAdd={() =>
                  addArrayRow('phdRegistered', {
                    scholarName: '',
                    researchArea: '',
                    semesterType: '',
                    evidenceLink: '',
                  })
                }
                onChange={(rowId, field, value) =>
                  updateArrayRow('phdRegistered', rowId, field, value)
                }
                onRemove={(rowId) => removeArrayRow('phdRegistered', rowId)}
                columns={phdRegisteredColumns}
              />

              {/* 2.8 PhD Awarded */}
              <DynamicArraySection
                title="2.8 PhD Scholars Guided (Degree Awarded)"
                subtitle="(Calculation Rubric: 3 marks per awarded scholar entry | Max 6 marks)"
                subScore={scores.sub2_8 || 0}
                maxScore={6}
                rows={currentSectionData.phdAwarded || []}
                canAdd={canAddPhdAwarded(currentSectionData.phdAwarded || [])}
                disabled={!isEditable}
                onAdd={() =>
                  addArrayRow('phdAwarded', {
                    scholarName: '',
                    researchArea: '',
                    evidenceLink: '',
                  })
                }
                onChange={(rowId, field, value) =>
                  updateArrayRow('phdAwarded', rowId, field, value)
                }
                onRemove={(rowId) => removeArrayRow('phdAwarded', rowId)}
                columns={phdAwardedColumns}
              />
            </div>
        </div>
        {/* Section III Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === "III" ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle("III", e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === "III" ? "bg-orange-50/50 border-b border-orange-100" : "hover:bg-gray-50"}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION III: Patents and Innovation</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.III : 'Max Section mark: 15'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === "III" ? "\u25B2 Collapse" : "\u25BC Expand"}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === "III" ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              <DynamicArraySection
                title="3.1 Number of Patents Published"
                subtitle={isArch ? "(Calculation Rubric: 1 mark per patent | Max 1 mark)" : "(Calculation Rubric: 1 mark per patent | Max 2 marks)"}
                headingNote="Only Utility Patent"
                subScore={scores.sub3_1 || 0}
                maxScore={isArch ? 1 : 2}
                rows={currentSectionData.patentsPublished || []}
                canAdd={canAddPatentsPublished(currentSectionData.patentsPublished || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("patentsPublished", { refNumber: "", title: "", inventors: "", datePublished: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("patentsPublished", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("patentsPublished", rowId)}
                columns={patentsPublishedColumns}
              />
              <DynamicArraySection
                title="3.2 Number of Patents Granted"
                subtitle={isArch ? "(Calculation Rubric: 3 marks per patent | Max 3 marks)" : "(Calculation Rubric: 3 marks per patent (up to 2 patents) | Max 6 marks)"}
                headingNote="Only Utility Patent"
                subScore={scores.sub3_2 || 0}
                maxScore={isArch ? 3 : 6}
                rows={currentSectionData.patentsGranted || []}
                canAdd={canAddPatentsGranted(currentSectionData.patentsGranted || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("patentsGranted", { refNumber: "", title: "", inventors: "", dateGranted: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("patentsGranted", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("patentsGranted", rowId)}
                columns={patentsGrantedColumns}
              />
              <DynamicArraySection
                title="3.3 Number of Transfer of Technology"
                subtitle={isArch ? "(Calculation Rubric: 2 marks per ToT | Max 2 marks)" : "(Calculation Rubric: 3 marks per ToT | Max 3 marks)"}
                subScore={scores.sub3_3 || 0}
                maxScore={isArch ? 2 : 3}
                rows={currentSectionData.transferOfTechnology || []}
                canAdd={canAddTransferOfTechnology(currentSectionData.transferOfTechnology || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("transferOfTechnology", { title: "", industryPartner: "", amount: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("transferOfTechnology", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("transferOfTechnology", rowId)}
                columns={transferOfTechnologyColumns}
              />
              <DynamicArraySection
                title="3.4 Number of Prototype / Product Developed (with Students)"
                subtitle={isArch ? "(Calculation Rubric: 1 mark per product | Max 3 marks)" : "(Calculation Rubric: 1 mark per product | Max 2 marks)"}
                subScore={scores.sub3_4 || 0}
                maxScore={isArch ? 3 : 2}
                rows={currentSectionData.prototypesDeveloped || []}
                canAdd={canAddPrototypesDeveloped(currentSectionData.prototypesDeveloped || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("prototypesDeveloped", { title: "", studentsInvolved: "", date: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("prototypesDeveloped", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("prototypesDeveloped", rowId)}
                columns={prototypesDevelopedColumns}
              />
              <DynamicArraySection
                title="3.5 Hackathon Mentoring & Prizes (with Students)"
                subtitle="(Calculation Rubric: 1 mark per prize | Max 2 marks | Prize Winning Only)"
                subScore={scores.sub3_5 || 0}
                maxScore={2}
                rows={currentSectionData.hackathonPrizes || []}
                canAdd={canAddHackathonPrizes(currentSectionData.hackathonPrizes || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("hackathonPrizes", { eventName: "", studentsMentored: "", prize: "", date: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("hackathonPrizes", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("hackathonPrizes", rowId)}
                columns={hackathonPrizesColumns}
              />
              {isArch && (
                <DynamicArraySection
                  title="3.6 Design Patents"
                  subtitle="(Calculation Rubric: 2 marks per registered design / patent | Max 4 marks)"
                  subScore={scores.sub3_6 || 0}
                  maxScore={4}
                  rows={currentSectionData.designPatents || []}
                  canAdd={canAddDesignPatents(currentSectionData.designPatents || [])}
                  disabled={!isEditable}
                  onAdd={() => addArrayRow("designPatents", { title: "", registrationNo: "", date: "", status: "", evidenceLink: "" })}
                  onChange={(rowId, field, value) => updateArrayRow("designPatents", rowId, field, value)}
                  onRemove={(rowId) => removeArrayRow("designPatents", rowId)}
                  columns={designPatentsColumns}
                />
              )}
            </div>
        </div>

        {/* Section IV Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === "IV" ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle("IV", e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === "IV" ? "bg-orange-50/50 border-b border-orange-100" : "hover:bg-gray-50"}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION IV: Sponsored Research and Consultancy</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.IV : 'Max Section mark: 15'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === "IV" ? "\u25B2 Collapse" : "\u25BC Expand"}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === "IV" ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              <DynamicArraySection
                title="4.1 Sponsored Research Project - PI / Co-PI"
                subtitle="(Calculation Rubric: ≥₹20L = 8 | ₹15–20L = 5 | ₹10L–15L = 3 | ₹5L-10L = 2 | ₹1L-5L = 1 | Max 8 marks | Note: Sanction letter to be uploaded)"
                subScore={scores.sub4_1 || 0}
                maxScore={8}
                rows={currentSectionData.researchProjects || []}
                canAdd={canAddResearchProjects(currentSectionData.researchProjects || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("researchProjects", { projectName: "", fundingAgency: "", period: "", amount: "", role: "", status: "", completedDate: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("researchProjects", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("researchProjects", rowId)}
                columns={researchProjectsColumns}
              />
              <DynamicArraySection
                title="4.2 Consultancy Work"
                subtitle="(Calculation Rubric: ≥₹5L = 7 | ₹3L–5L = 5 | 1L-3L = 3 | <₹1L = 1 | Max 7 marks)"
                subScore={scores.sub4_2 || 0}
                maxScore={7}
                rows={currentSectionData.consultancyProjects || []}
                canAdd={canAddConsultancyProjects(currentSectionData.consultancyProjects || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("consultancyProjects", { title: "", clientDetails: "", period: "", amount: "", facultyInvolved: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("consultancyProjects", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("consultancyProjects", rowId)}
                columns={consultancyProjectsColumns}
              />
            </div>
        </div>

        {/* Section V Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === "V" ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle("V", e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === "V" ? "bg-orange-50/50 border-b border-orange-100" : "hover:bg-gray-50"}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION V: International Engagement & Rankings Contribution</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.V : 'Max Section mark: 10'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === "V" ? "\u25B2 Collapse" : "\u25BC Expand"}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === "V" ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              <DynamicArraySection
                title="5.1 International Engagement / MoU"
                subtitle={isArch ? "(Calculation Rubric: 1 mark per engagement | Max 1 mark)" : "(Calculation Rubric: 1 mark per engagement | Max 2 marks)"}
                subScore={scores.sub5_1 || 0}
                maxScore={isArch ? 1 : 2}
                rows={currentSectionData.internationalEngagement || []}
                canAdd={canAddInternationalEngagement(currentSectionData.internationalEngagement || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("internationalEngagement", { institution: "", country: "", nature: "", status: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("internationalEngagement", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("internationalEngagement", rowId)}
                columns={internationalEngagementColumns}
              />
              <DynamicArraySection
                title="5.2 Visiting / Adjunct Position Abroad"
                subtitle="Rubric: >=30 days = 4 | 15-30 days = 3 | 7-15 days = 2 | Max 4"
                subScore={scores.sub5_2 || 0}
                maxScore={4}
                rows={currentSectionData.visitingPositions || []}
                canAdd={canAddVisitingPositions(currentSectionData.visitingPositions || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("visitingPositions", { institution: "", country: "", fromDate: "", toDate: "", duration: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("visitingPositions", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("visitingPositions", rowId)}
                columns={visitingPositionsColumns}
              />
              <DynamicArraySection
                title="5.3 Foreign Faculty / Student Hosted or Engaged"
                subtitle={isArch ? "(Calculation Rubric: 1 mark per engagement | Max 1 mark)" : "(Calculation Rubric: 1 mark per engagement | Max 2 marks)"}
                subScore={scores.sub5_3 || 0}
                maxScore={isArch ? 1 : 2}
                rows={currentSectionData.foreignFaculty || []}
                canAdd={canAddForeignFaculty(currentSectionData.foreignFaculty || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("foreignFaculty", { name: "", institution: "", engagementType: "", period: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("foreignFaculty", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("foreignFaculty", rowId)}
                columns={foreignFacultyColumns}
              />
              <DynamicArraySection
                title="5.4 QS / THE Reputation Survey Nominations Contribution"
                subtitle="(Calculation Rubric: 1 mark if submitted | Max 1 mark)"
                subScore={scores.sub5_4 || 0}
                maxScore={1}
                rows={currentSectionData.reputationSurvey || []}
                canAdd={canAddReputationSurvey(currentSectionData.reputationSurvey || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("reputationSurvey", { surveyName: "", contributionDetails: "", date: "", evidenceSubmitted: "Yes", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("reputationSurvey", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("reputationSurvey", rowId)}
                columns={reputationSurveyColumns}
              />
              <DynamicArraySection
                title="5.5 NIRF Survey Nomination"
                subtitle="(Calculation Rubric: 1 mark if submitted | Max 1 mark)"
                subScore={scores.sub5_5 || 0}
                maxScore={1}
                rows={currentSectionData.nirfSurvey || []}
                canAdd={canAddNirfSurvey(currentSectionData.nirfSurvey || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("nirfSurvey", { nominationDetails: "", date: "", evidenceSubmitted: "Yes", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("nirfSurvey", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("nirfSurvey", rowId)}
                columns={nirfSurveyColumns}
              />
              {isArch && (
                <DynamicArraySection
                  title="5.6 International Design Studio or other Collaborations"
                  subtitle="(Calculation Rubric: 2 marks per international design studio/workshop | Max 4 marks)"
                  subScore={scores.sub5_6 || 0}
                  maxScore={4}
                  rows={currentSectionData.internationalDesignStudio || []}
                  canAdd={canAddInternationalDesignStudio(currentSectionData.internationalDesignStudio || [])}
                  disabled={!isEditable}
                  onAdd={() => addArrayRow("internationalDesignStudio", { institution: "", nature: "", country: "", period: "", evidenceLink: "" })}
                  onChange={(rowId, field, value) => updateArrayRow("internationalDesignStudio", rowId, field, value)}
                  onRemove={(rowId) => removeArrayRow("internationalDesignStudio", rowId)}
                  columns={internationalDesignStudioColumns}
                />
              )}
            </div>
        </div>

      
        {/* Section VI Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === "VI" ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle("VI", e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === "VI" ? "bg-orange-50/50 border-b border-orange-100" : "hover:bg-gray-50"}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION VI: Faculty Development & Professional Activities</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.VI : 'Max Section mark: 20'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === "VI" ? "\u25B2 Collapse" : "\u25BC Expand"}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === "VI" ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              {(() => {
                const fdpList = currentSectionData.fdpAttended || [];
                const hasFdp = fdpList.some((r) => isMeaningfullyFilledRow(r));
                const totDur = fdpList.reduce((acc, r) => acc + (Number(r.duration) || 0), 0);
                const fdpError = (!isCurrentUserAided && hasFdp && totDur < 5) ? `Total duration must be at least 5 days (currently ${totDur})` : null;
                return (
                  <DynamicArraySection
                    title="6.1 FDP / STTP Attended (5 days and above)"
                    subtitle="(Calculation Rubric: 2 marks per 5-day FDP | Max 3 marks)"
                    subScore={scores.sub6_1 || 0}
                    maxScore={3}
                    rows={fdpList}
                    canAdd={canAddFdpAttended(fdpList)}
                    disabled={!isEditable}
                    onAdd={() => addArrayRow("fdpAttended", { programName: "", organizer: "", duration: "", dateRange: "", endDate: "", evidenceLink: "" })}
                    onChange={(rowId, field, value) => updateArrayRow("fdpAttended", rowId, field, value)}
                    onRemove={(rowId) => removeArrayRow("fdpAttended", rowId)}
                    columns={fdpAttendedColumns}
                    sectionError={fdpError}
                  />
                );
              })()}
              <DynamicArraySection
                title="6.2 Programs (FDP/STTP/Workshops/others) Organized"
                subtitle="(Calculation Rubric: Per program (>= 5 days) = 2; (2-4 days) = 1 | Max 4 marks)"
                subScore={scores.sub6_2 || 0}
                maxScore={4}
                rows={currentSectionData.programsOrganized || []}
                canAdd={canAddProgramsOrganized(currentSectionData.programsOrganized || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("programsOrganized", { programName: "", days: "", dateRange: "", endDate: "", role: "", participants: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("programsOrganized", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("programsOrganized", rowId)}
                columns={programsOrganizedColumns}
              />
              <DynamicArraySection
                title="6.3 Resource Person / Keynote Speaker"
                subtitle="(Calculation Rubric: International = 2; National = 1 | Max 4 marks)"
                subScore={scores.sub6_3 || 0}
                maxScore={4}
                rows={currentSectionData.resourcePerson || []}
                canAdd={canAddResourcePerson(currentSectionData.resourcePerson || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("resourcePerson", { eventName: "", level: "", topic: "", date: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("resourcePerson", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("resourcePerson", rowId)}
                columns={resourcePersonColumns}
              />
              <DynamicArraySection
                title="6.4 Professional Society Membership"
                subtitle="(Calculation Rubric: Active member = 1 | Max 1 mark)"
                subScore={scores.sub6_4 || 0}
                maxScore={1}
                rows={currentSectionData.professionalMembership || []}
                canAdd={canAddProfessionalMembership(currentSectionData.professionalMembership || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("professionalMembership", { societyName: "", membershipType: "", fromDate: "", toDate: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("professionalMembership", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("professionalMembership", rowId)}
                columns={professionalMembershipColumns}
              />
              <DynamicArraySection
                title="6.5 Designation in Professional Body / Editorial Board"
                subtitle="(Calculation Rubric: Holds position = 2 | Max 2 marks)"
                subScore={scores.sub6_5 || 0}
                maxScore={2}
                rows={currentSectionData.editorialBoard || []}
                canAdd={canAddEditorialBoard(currentSectionData.editorialBoard || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("editorialBoard", { bodyName: "", position: "", fromDate: "", toDate: "", isTillDate: false, evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("editorialBoard", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("editorialBoard", rowId)}
                columns={editorialBoardColumns}
              />
              <DynamicArraySection
                title="6.6 MOOCs Content Developed (TCE MOOC)"
                subtitle="(Calculation Rubric: Per course = 3 | Max 6 marks)"
                subScore={scores.sub6_6 || 0}
                maxScore={6}
                rows={currentSectionData.moocDeveloped || []}
                canAdd={canAddMoocDeveloped(currentSectionData.moocDeveloped || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("moocDeveloped", { courseName: "", weeks: "", coFacultyCount: "", internalStudents: "", externalStudents: "", totalStudents: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("moocDeveloped", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("moocDeveloped", rowId)}
                columns={moocDevelopedColumns}
              />
            </div>
        </div>

        {/* Section VII Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === "VII" ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle("VII", e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === "VII" ? "bg-orange-50/50 border-b border-orange-100" : "hover:bg-gray-50"}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION VII: Industry Interaction & Internship</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.VII : 'Max Section mark: 10'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === "VII" ? "\u25B2 Collapse" : "\u25BC Expand"}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === "VII" ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              <DynamicArraySection
                title="7.1 Partial delivery of regular courses by industry experts"
                subtitle="(Calculation Rubric: >=6 hrs = 4; 3 hrs = 2; 1-2 hrs = 1 | Max 4 marks)"
                subScore={scores.sub7_1 || 0}
                maxScore={4}
                rows={currentSectionData.partialDelivery || []}
                canAdd={canAddPartialDelivery(currentSectionData.partialDelivery || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("partialDelivery", { courseDetails: "", mode: "", industryName: "", expertDetails: "", duration: "", date: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("partialDelivery", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("partialDelivery", rowId)}
                columns={partialDeliveryColumns}
              />
              <DynamicArraySection
                title="7.2 Accompanying Industrial Visit"
                subtitle="(Calculation Rubric: Per visit = 1 | Max 2 marks)"
                subScore={scores.sub7_2 || 0}
                maxScore={2}
                rows={currentSectionData.industrialVisits || []}
                canAdd={canAddIndustrialVisits(currentSectionData.industrialVisits || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("industrialVisits", { visitDetails: "", industry: "", studentsCount: "", date: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("industrialVisits", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("industrialVisits", rowId)}
                columns={industrialVisitsColumns}
              />
              <DynamicArraySection
                title="7.3 Faculty Internship in Industries"
                subtitle="(Calculation Rubric: >=10 days = 3; 5-7 days = 2; 2-4 days = 1 | Max 3 marks)"
                subScore={scores.sub7_3 || 0}
                maxScore={3}
                rows={currentSectionData.facultyInternships || []}
                canAdd={canAddFacultyInternships(currentSectionData.facultyInternships || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("facultyInternships", { industryName: "", duration: "", purpose: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("facultyInternships", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("facultyInternships", rowId)}
                columns={facultyInternshipsColumns}
              />
              <DynamicArraySection
                title="7.4 Employer / Alumni Engagement Activity"
                subtitle="(Calculation Rubric: Per activity = 1 | Max 1 mark)"
                subScore={scores.sub7_4 || 0}
                maxScore={1}
                rows={currentSectionData.employerEngagement || []}
                canAdd={canAddEmployerEngagement(currentSectionData.employerEngagement || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("employerEngagement", { activityName: "", involvedParty: "", date: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("employerEngagement", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("employerEngagement", rowId)}
                columns={employerEngagementColumns}
              />
            </div>
        </div>

        {/* Section VIII Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === "VIII" ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle("VIII", e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === "VIII" ? "bg-orange-50/50 border-b border-orange-100" : "hover:bg-gray-50"}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION VIII: Student Development Activities</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.VIII : 'Max Section mark: 5'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === "VIII" ? "\u25B2 Collapse" : "\u25BC Expand"}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === "VIII" ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              <DynamicArraySection
                title="8.1 UG/PG Student Project Publication- Journal/ Conference (Scopus indexed)"
                subtitle={isArch ? "(Calculation Rubric: Per publication = 1 mark | Max 1 mark)" : "(Calculation Rubric: Per publication = 2 marks | Max 2 marks)"}
                subScore={scores.sub8_1 || 0}
                maxScore={isArch ? 1 : 2}
                rows={currentSectionData.projectPublications || []}
                canAdd={canAddProjectPublications(currentSectionData.projectPublications || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("projectPublications", { title: "", students: "", journalDetails: "", date: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("projectPublications", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("projectPublications", rowId)}
                columns={projectPublicationsColumns}
              />
              <DynamicArraySection
                title="8.2 Hackathon / Competition Mentoring"
                subtitle="(Calculation Rubric: Per event = 1 | Max 2 marks)"
                subScore={scores.sub8_2 || 0}
                maxScore={2}
                rows={currentSectionData.hackathonMentoring || []}
                canAdd={canAddHackathonMentoring(currentSectionData.hackathonMentoring || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("hackathonMentoring", { eventName: "", students: "", outcome: "", dateRange: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("hackathonMentoring", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("hackathonMentoring", rowId)}
                columns={hackathonMentoringColumns}
              />
              <DynamicArraySection
                title="8.3 Startup / Incubation Support / Tech-Club"
                subtitle="(Calculation Rubric: Active mentoring = 1 | Max 1 mark)"
                subScore={scores.sub8_3 || 0}
                maxScore={1}
                rows={currentSectionData.startupSupport || []}
                canAdd={canAddStartupSupport(currentSectionData.startupSupport || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("startupSupport", { startupName: "", role: "", duration: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("startupSupport", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("startupSupport", rowId)}
                columns={startupSupportColumns}
              />
              {isArch && (
                <DynamicArraySection
                  title="8.4 Student Exhibitions"
                  subtitle="(Calculation Rubric: 1 mark per exhibition/competition mentored | Max 1 mark)"
                  subScore={scores.sub8_4 || 0}
                  maxScore={1}
                  rows={currentSectionData.studentExhibitions || []}
                  canAdd={canAddStudentExhibitions(currentSectionData.studentExhibitions || [])}
                  disabled={!isEditable}
                  onAdd={() => addArrayRow("studentExhibitions", { eventName: "", students: "", outcome: "", dateRange: "", evidenceLink: "" })}
                  onChange={(rowId, field, value) => updateArrayRow("studentExhibitions", rowId, field, value)}
                  onRemove={(rowId) => removeArrayRow("studentExhibitions", rowId)}
                  columns={studentExhibitionsColumns}
                />
              )}
            </div>
        </div>

        {/* Section IX Collapsible Card Container */}
        <div className={`bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:bg-white/95 border border-gray-200/80 ${activeSection === "IX" ? 'overflow-visible relative z-20' : 'overflow-hidden relative z-0'} mb-4 glass-card-float`}>
          <div 
            onClick={(e) => handleSectionToggle("IX", e)} 
            className={`p-3.5 sm:p-5 flex justify-between items-center cursor-pointer transition-all ${activeSection === "IX" ? "bg-orange-50/50 border-b border-orange-100" : "hover:bg-gray-50"}`}
          >
            <div>
              <h2 className="text-base font-black text-[#4A1519]">SECTION IX: Institutional Development</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {isCurrentUserAided ? AIDED_SECTION_SUBTITLES.IX : 'Max Section mark: 20'}
              </p>
            </div>
            <span className="text-xs font-bold text-[#4A1519]">{activeSection === "IX" ? "\u25B2 Collapse" : "\u25BC Expand"}</span>
          </div>
            <div className={`p-3 sm:p-5 md:p-6 space-y-4 sm:space-y-6 ${activeSection === "IX" ? 'block animate-in fade-in duration-200' : 'hidden print-section'}`}>
              <DynamicArraySection
                title="9.1 Department Level Activities"
                subtitle="(Calculation Rubric: DLCs and File Maintenance = 5; Dept. Activity & File Maintenance = 2 per Activity | Max 10 marks)"
                subScore={scores.sub9_1 || 0}
                maxScore={10}
                rows={currentSectionData.deptActivities || []}
                canAdd={canAddDeptActivities(currentSectionData.deptActivities || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("deptActivities", { description: "", type: "", role: "", approval: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("deptActivities", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("deptActivities", rowId)}
                columns={deptActivitiesColumns}
              />
              <DynamicArraySection
                title="9.2 College Level Activities"
                subtitle="(Calculation Rubric: Committee Members in College Level Activities = 3 per Activity; Members in Internal Review Committee = 5 per Committee; CLCs / Dy.Warden / Chief Coordinator (FDP / Branding / Alumni) / Women Chief Coordinator = 7; Associate Deans / Dy.Registrar / Dy.CoE / Warden = 10 | Max 10 marks)"
                subScore={scores.sub9_2 || 0}
                maxScore={10}
                rows={currentSectionData.collegeActivities || []}
                canAdd={canAddCollegeActivities(currentSectionData.collegeActivities || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("collegeActivities", { description: "", category: "", role: "", approval: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("collegeActivities", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("collegeActivities", rowId)}
                columns={collegeActivitiesColumns}
              />
              <DynamicArraySection
                title="9.3 Administrative Responsibilities"
                subtitle="(Calculation Rubric: Registrar / Deans / CoE / Head IQAC / HoDs / Warden = 20 | Max 20 marks)"
                subScore={scores.sub9_3 || 0}
                maxScore={20}
                rows={currentSectionData.adminResponsibilities || []}
                canAdd={canAddAdminResponsibilities(currentSectionData.adminResponsibilities || [])}
                disabled={!isEditable}
                onAdd={() => addArrayRow("adminResponsibilities", { role: "", evidenceLink: "" })}
                onChange={(rowId, field, value) => updateArrayRow("adminResponsibilities", rowId, field, value)}
                onRemove={(rowId) => removeArrayRow("adminResponsibilities", rowId)}
                columns={adminResponsibilitiesColumns}
              />
            </div>
        </div>

        {/* RELOCATED SUBMIT BUTTON BOX - FOR SECTIONS 1 TO 9 */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-black/5 mt-4 print-hidden">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-medium text-slate-700">
                {isCurrentUserRegistrarPersonal
                  ? 'Submit this Section I to IX Annual Faculty Report directly to the Principal when your added rows are complete.'
                  : isCurrentUserHodPersonal
                    ? 'Submit this Section I to IX HOD Annual Faculty Report directly to IQAC & Principal when your added rows are complete.'
                    : 'Submit this Section I to IX Annual Faculty Report to the HoD when your added rows are complete.'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Empty sections are allowed and will be ignored automatically.
              </p>
              {submitError ? (
                <p className="mt-1 text-xs font-medium text-rose-600">{submitError}</p>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleInitiateSubmit}
                disabled={isSubmitting || !isEditable}
                className="inline-flex h-8 items-center justify-center rounded-md bg-[#4A1519] px-3 text-xs font-semibold text-white transition hover:bg-[#5a1c22] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                {isSubmitting ? 'Submitting…' : !isEditable ? 'Submitted (Locked)' : (isCurrentUserRegistrarPersonal ? 'Submit to Principal' : (isCurrentUserHodPersonal ? 'Submit to IQAC' : 'Submit to HOD'))}
              </button>
            </div>
          </div>
        </div>

      </div>

      <aside
        style={{
          '--header-height': '65px',
          '--floating-bar-height': '72px',
          '--gap-top': '10px',
          '--gap-bottom': '12px',
        }}
        className="xl:sticky xl:top-[calc(var(--header-height)+var(--gap-top))] xl:self-start w-full min-w-0 z-20"
      >
        <div
          style={{
            maxHeight: 'calc(100vh - var(--header-height) - var(--floating-bar-height) - var(--gap-top) - var(--gap-bottom))',
          }}
          className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-black/5 xl:flex xl:flex-col"
        >
          <div className="flex flex-col gap-2 items-start justify-between sm:flex-row sm:items-center xl:shrink-0">
            <div>
              <p className="text-sm font-bold uppercase tracking-wide text-gray-700">
                {isCurrentUserAided ? 'Report Guide' : 'Scoreboard'}
              </p>
              <h3 className="mt-1 text-lg font-semibold text-slate-900">
                {isCurrentUserAided ? 'Section Outline' : 'Summary'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setActiveView('overview')}
              className="text-xs py-1 px-2.5 h-7 bg-white border border-slate-300 rounded-md font-medium text-slate-700 shadow-sm hover:bg-slate-50 transition"
            >
              Back
            </button>
          </div>

          {/* Active Section Scoreboard / Section Outline Block */}
          {(() => {
            const currentSec = activeSection || 'I';
            const currentCfg = getScoreboardSectionConfig(currentSec, isArch, scores);

            return (
              <div className="pt-2 pb-1 xl:flex xl:flex-col xl:flex-1 xl:min-h-0">
                <div className="flex justify-between items-center font-bold text-xs text-gray-800 uppercase tracking-wider mb-2 pb-1.5 border-b border-gray-100 xl:shrink-0">
                  <span title={currentCfg.fullTitle}>{currentCfg.title}</span>
                  {isCurrentUserAided ? (
                    <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                      Grant-in-Aid
                    </span>
                  ) : (
                    <span className="text-[#4A1519]">{currentCfg.score} / {currentCfg.max}</span>
                  )}
                </div>
                <div
                  ref={scoreboardListRef}
                  className="print-hidden space-y-1.5 text-[11px] font-medium xl:flex-1 xl:min-h-0 xl:overflow-y-auto pr-1 pb-1 xl:pb-[260px]"
                >
                  {currentCfg.items.map((item) => {
                    const isHighlighted = activeSubsection === item.key;
                    return (
                      <div
                        key={item.key}
                        data-scoreboard-key={item.key}
                        onClick={isCurrentUserAided ? () => setActiveSubsection(item.key) : undefined}
                        className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 transition-all ${
                          isCurrentUserAided ? 'cursor-pointer ' : ''
                        }${
                          isHighlighted
                            ? 'bg-amber-100/90 border-2 border-[#4A1519] text-[#4A1519] font-bold shadow-xs'
                            : 'bg-slate-50 border border-slate-200/60 text-slate-700'
                        }`}
                      >
                        <div className={isCurrentUserAided ? 'min-w-0 flex-1' : 'min-w-0 pr-2 flex-1'}>
                          <p
                            className={`text-xs truncate ${isHighlighted ? 'font-bold text-[#4A1519]' : 'font-medium text-gray-700'}`}
                            title={item.label}
                          >
                            {item.label}
                          </p>
                          {!isCurrentUserAided && (
                            <p className="text-[10px] uppercase tracking-wider text-gray-400">
                              Max {item.max}
                            </p>
                          )}
                        </div>
                        {!isCurrentUserAided && (
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wider shrink-0 ${
                              isHighlighted
                                ? 'bg-[#4A1519] text-white'
                                : getScoreBadgeClass(item.value, item.max)
                            }`}
                          >
                            {item.value} / {item.max}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {isCurrentUserAided ? (
            <div className="mt-2.5 rounded-lg bg-gradient-to-br from-teal-900 to-teal-950 px-3 py-2.5 text-white xl:shrink-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-200">
                Grant-in-Aid (Aided • Non-Marking)
              </p>
              <p className="mt-1 text-sm font-bold text-white">
                Annual Faculty Report
              </p>
              <p className="mt-1 text-[11px] leading-4 text-teal-100/85">
                Complete relevant fields across Sections I–IX and attach supporting proof links before submitting.
              </p>
            </div>
          ) : (
            <div className="mt-2.5 rounded-lg bg-gradient-to-br from-[#4A1519] to-[#3B1013] px-3 py-2.5 text-white xl:shrink-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/65">
                Total Score
              </p>
              <p className="mt-1.5 text-3xl font-semibold">
                {scores.grandTotal || 0}
                <span className="ml-1 text-sm font-medium text-white/65">/ 200</span>
              </p>
              <p className="mt-1 text-xs leading-4 text-white/75">
                Current / 200 Max
              </p>
            </div>
          )}
        </div>
      </aside>

      {/* Floating Quick-Save Dock (Always pinned to bottom-right of viewport while editing sections) */}
      <div className="fixed bottom-3 right-3 sm:bottom-6 sm:right-6 z-50 flex items-center gap-1.5 sm:gap-3 bg-white/95 backdrop-blur-md px-2.5 sm:px-4 py-1.5 sm:py-2.5 rounded-2xl border border-slate-300 shadow-2xl shadow-black/25 max-w-[calc(100vw-24px)] print-hidden">
        <button
          type="button"
          onClick={handleManualSaveDraft}
          disabled={!isEditable || isManualSaving || isSubmitting}
          className={`inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-xs font-black transition-all shadow-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0 ${
            justSavedDraft
              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
              : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 active:scale-95'
          }`}
          title={!isEditable ? 'Form is locked / read-only' : 'Immediately save current progress to cloud database'}
        >
          <span>{isManualSaving ? '⏳' : justSavedDraft ? '✓' : '💾'}</span>
          <span>{isManualSaving ? 'Saving...' : justSavedDraft ? 'Saved!' : 'Save Draft'}</span>
        </button>
        <button
          type="button"
          onClick={handleInitiateSubmit}
          disabled={!isEditable || isSubmitting}
          className="inline-flex items-center gap-1 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-xs font-black bg-[#4A1519] hover:bg-[#3B1013] text-white transition-all shadow-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed active:scale-95 shrink-0"
          title={!isEditable ? 'Form is locked / read-only' : (isCurrentUserRegistrarPersonal ? 'Formally submit completed report to Principal' : isCurrentUserHodPersonal ? 'Formally submit completed HOD report directly to IQAC & Principal' : 'Formally submit completed report to HOD')}
        >
          <span>📤</span>
          <span>{isCurrentUserRegistrarPersonal ? 'Submit to Principal' : isCurrentUserHodPersonal ? 'Submit to IQAC' : 'Submit to HOD'}</span>
        </button>
      </div>
    </div>
  </AppraisalFormContext.Provider>
);


  return (
    <>
      <div className="min-h-screen bg-[#F5F3F2] interactive-ui">
      <div className="w-full flex flex-col font-sans">
        {/* Top Banner Row: Full-width Glass Background */}
        <div className="sticky top-0 z-40 w-full bg-white/90 backdrop-blur-md px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 shadow-xs transition-all select-none">
          
          {/* Left Side: Responsive Logos */}
          <div className="flex items-center">
            <img
              src={tceBanner}
              alt="TCE Header"
              onClick={() => setActiveView('overview')}
              className="h-8 sm:h-11 md:h-12 w-auto max-w-[190px] sm:max-w-none object-contain object-left cursor-pointer transition-opacity hover:opacity-90 active:scale-[0.98]"
            />
          </div>
          
          {/* Right Side: Controls, Profile & Actions */}
          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2.5">

            {/* Master Role Switcher Bar (Super-Admin Privilege) */}
            {isSuperAdmin && (
              <div className="flex flex-wrap items-center bg-amber-50/90 p-1 rounded-xl border border-amber-300 shadow-sm gap-0.5">
                <span className="text-[10px] font-black uppercase text-amber-900 px-1.5 sm:px-2 flex items-center gap-1">
                  <span>👑</span> <span className="hidden sm:inline">Role:</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAdminActiveRole('Principal');
                    setActiveView('overview');
                    setSelectedAppraisal(null);
                    setSelectedReviewAppraisal(null);
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-bold text-[10px] sm:text-[11px] transition-all flex items-center gap-1 ${
                    effectiveRole === 'Principal'
                      ? 'bg-[#4A1519] text-white shadow-sm'
                      : 'text-amber-950 hover:bg-amber-100'
                  }`}
                >
                  <span>🎓</span>
                  <span>Principal</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdminActiveRole('Registrar');
                    if (leadershipTopBox === 'REGISTRAR_SUBMISSIONS') {
                      setLeadershipTopBox('HOD_APPROVALS');
                      setHodApprovalsTab('HOD_APPROVED');
                    }
                    setActiveView('overview');
                    setSelectedAppraisal(null);
                    setSelectedReviewAppraisal(null);
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-bold text-[10px] sm:text-[11px] transition-all flex items-center gap-1 ${
                    effectiveRole === 'Registrar'
                      ? 'bg-[#4A1519] text-white shadow-sm'
                      : 'text-amber-950 hover:bg-amber-100'
                  }`}
                >
                  <span>🏛️</span>
                  <span>Registrar</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdminActiveRole('IQAC');
                    setActiveView('overview');
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-bold text-[10px] sm:text-[11px] transition-all flex items-center gap-1 ${
                    effectiveRole === 'IQAC'
                      ? 'bg-[#4A1519] text-white shadow-sm'
                      : 'text-amber-950 hover:bg-amber-100'
                  }`}
                >
                  <span>📊</span>
                  <span>IQAC</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdminActiveRole('HOD');
                    setHodWorkspaceMode('hod_inbox');
                    setActiveView('overview');
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-bold text-[10px] sm:text-[11px] transition-all flex items-center gap-1 ${
                    effectiveRole === 'HOD'
                      ? 'bg-[#4A1519] text-white shadow-sm'
                      : 'text-amber-950 hover:bg-amber-100'
                  }`}
                >
                  <span>🏢</span>
                  <span>HoD</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdminActiveRole('Faculty');
                    setActiveView('overview');
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-bold text-[10px] sm:text-[11px] transition-all flex items-center gap-1 ${
                    effectiveRole === 'Faculty'
                      ? 'bg-[#4A1519] text-white shadow-sm'
                      : 'text-amber-950 hover:bg-amber-100'
                  }`}
                >
                  <span>📋</span>
                  <span>Faculty</span>
                </button>
              </div>
            )}

            {/* Master Appraisal Template Mode Dropdown (Exclusive to siddharthk@student.tce.edu) */}
            {isMasterUser && (
              <div className="flex items-center bg-amber-100/90 p-1 rounded-xl border border-amber-300 shadow-sm">
                <span className="text-[10px] font-black uppercase text-amber-950 px-1.5 sm:px-2 flex items-center gap-1">
                  <span>📐</span> <span className="hidden sm:inline">Template:</span>
                </span>
                <select
                  value={masterAppraisalMode}
                  onChange={(e) => {
                    const selectedMode = e.target.value;
                    setMasterAppraisalMode(selectedMode);
                    try {
                      localStorage.setItem('tce_masterAppraisalMode', selectedMode);
                    } catch (err) {}
                    if (selectedMode === 'ARCH') {
                      setSelectedDeptFilter('ARCH');
                    } else {
                      setSelectedDeptFilter('ALL');
                    }
                  }}
                  className="h-7 rounded-lg border border-amber-400 bg-white px-1.5 sm:px-2 text-[10px] sm:text-[11px] font-bold text-[#4A1519] outline-none cursor-pointer focus:ring-1 focus:ring-[#4A1519]"
                >
                  <option value="GENERAL">General (Engg)</option>
                  <option value="ARCH">Architecture (TSEDA)</option>
                  <option value="AIDED">Grant-in-Aid (Aided)</option>
                </select>
              </div>
            )}

            {/* Institutional Leadership & HoD Handover Button (Super Admin Only) */}
            {isSuperAdmin && (
              <button 
                type="button"
                onClick={() => setIsLeadershipModalOpen(true)}
                className="text-[10px] sm:text-[11px] font-bold text-[#4A1519] bg-amber-50 hover:bg-amber-100 border border-amber-300 shadow-sm rounded-full px-2.5 sm:px-3.5 py-1 sm:py-1.5 transition-all flex items-center space-x-1 sm:space-x-1.5 shrink-0"
              >
                <span>🏛️</span>
                <span className="hidden sm:inline">Leadership & Handover</span>
                <span className="sm:hidden">Handover</span>
              </button>
            )}

            {/* User Profile Rounded Badge Box */}
            <div className="flex items-center space-x-2 sm:space-x-3 bg-[#4A1519] px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl shadow-sm border border-red-950/20 text-left shrink-0">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-white/10 text-white font-black text-xs sm:text-sm flex items-center justify-center border border-white/20 uppercase shadow-inner shrink-0">
                {user.name?.charAt(0) || 'U'}
              </div>
              <div className="leading-tight min-w-0">
                <p className="text-[11px] sm:text-xs font-bold text-white tracking-wide truncate max-w-[100px] sm:max-w-[160px]">{user.name}</p>
                <p className="text-[9px] sm:text-[10px] text-red-200/80 font-medium hidden sm:block truncate max-w-[150px]">{user.email}</p>
              </div>
            </div>

            {/* Role / Designation Capsule Pill */}
            <span className={`text-[8.5px] sm:text-[9px] font-black tracking-wider px-2 sm:px-3 py-1 sm:py-1.5 rounded-full uppercase border shadow-sm shrink-0 truncate max-w-[140px] sm:max-w-none ${
              isPrincipal
                ? 'bg-purple-900 text-purple-100 border-purple-800'
                : isRegistrar
                  ? 'bg-purple-950 text-purple-200 border-purple-900/40'
                  : isIQAC
                    ? 'bg-blue-950 text-blue-100 border-blue-900/40'
                    : effectiveRole === 'HOD' 
                      ? 'bg-red-950 text-red-200 border-red-900/40' 
                      : 'bg-[#3B1013] text-red-100/90 border-red-950/50'
            }`}>
              {isPrincipal 
                ? 'Principal' 
                : isRegistrar 
                  ? 'Registrar' 
                  : (isIQAC || isIqacLeadership)
                    ? 'IQAC Head'
                    : effectiveRole === 'HOD' 
                      ? 'HOD' 
                      : (user.designation && user.designation !== 'Registrar' && user.designation !== 'Principal' && user.designation !== 'IQAC Quality Coordinator' && user.designation !== 'IQAC Head' ? user.designation : 'Assistant Professor')}
            </span>

            {/* Special Condition Correction Badge (Only shows if required) */}
            {effectiveRole === 'Faculty' && activeTimelineRecord?.appraisalStatus === 'Not Approved' && (
              <span className="text-[8.5px] sm:text-[9px] font-black bg-rose-50 text-rose-700 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-full uppercase border border-rose-200 shadow-sm animate-pulse shrink-0">
                ⚠ Fix Needed
              </span>
            )}
            {effectiveRole === 'Faculty' && activeTimelineRecord?.appraisalStatus === 'Approved' && (
              <span className="text-[8.5px] sm:text-[9px] font-black bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded uppercase border border-emerald-200 shrink-0">
                ✔ Approved
              </span>
            )}

            {/* Distinct White Capsule Sign Out Button */}
            <button 
              onClick={onSignOut} 
              className="text-[10px] sm:text-[11px] font-bold text-[#4A1519] bg-white border border-gray-200 shadow-md rounded-full px-3 sm:px-4 py-1 sm:py-1.5 hover:bg-gray-50 hover:border-gray-300 transition-all font-sans shrink-0 whitespace-nowrap"
            >
              Sign Out
            </button>

          </div>
        </div>

        {/* Bottom Sub-Header Row: Dark Maroon Control Bar */}
        <div className="w-full bg-[#4A1519] text-white px-3 sm:px-6 py-2 shadow-sm border-b border-red-950/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <span className="text-[10.5px] sm:text-xs font-black tracking-wider uppercase opacity-95 flex items-center gap-1.5 leading-snug break-words">
            {isPrincipal
              ? ''
              : isRegistrar
                ? '🏛️ REGISTRAR INSTITUTIONAL GOVERNANCE WORKBENCH (CAMPUS-WIDE OVERSIGHT)'
                : isIQAC
                  ? ''
                  : effectiveRole === 'HOD'
                    ? '🏢 HEAD OF DEPARTMENT EVALUATION WORKBENCH'
                    : '📋 ANNUAL FACULTY REPORT WORKBENCH'}
          </span>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {/* Real-time Cloud Auto-Save Status Pill */}
            {(!isPrincipal && !isRegistrar && !isReviewMode) && (
              <>
                <span className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-bold border transition-all shrink-0 ${
                  cloudSyncState === 'saving'
                    ? 'bg-amber-400/20 text-amber-200 border-amber-300/40 animate-pulse'
                    : cloudSyncState === 'error'
                      ? 'bg-rose-500/30 text-rose-200 border-rose-400/40'
                      : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                }`}>
                  <span>{cloudSyncState === 'saving' ? '⏳' : cloudSyncState === 'error' ? '⚠️' : '☁️'}</span>
                  <span>
                    {cloudSyncState === 'saving'
                      ? 'Syncing...'
                      : cloudSyncState === 'error'
                        ? 'Retrying...'
                        : `Synced ${lastCloudSyncTime ? `(${lastCloudSyncTime})` : ''}`}
                  </span>
                </span>
              </>
            )}
            <span className="text-[10px] sm:text-[11px] font-semibold text-red-200 leading-tight">
              {isPrincipal || isRegistrar || isIQAC
                ? '16 Academic Departments'
                : user.department
                  ? `Dept of ${user.department} ${user.department === 'AI' ? '• Artificial Intelligence' : (user.departmentName ? `• ${user.departmentName}` : '')}`
                  : ''}
            </span>
          </div>
        </div>
      </div>

      <main className="mx-auto w-full max-w-[1600px] min-w-0 px-2 sm:px-4 md:px-6 py-4 sm:py-6 lg:px-8">
        {effectiveRole === 'Faculty' && user?.isEligibleForAppraisal === false ? (
          <div className="max-w-4xl mx-auto my-8 p-8 bg-white rounded-2xl border border-slate-200 shadow-xl space-y-6 animate-in fade-in duration-300">
            <div className="flex items-center gap-4 border-b border-slate-100 pb-5">
              <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 text-2xl font-black shadow-inner flex-shrink-0">
                ⏳
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="bg-amber-100 text-amber-800 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full">
                    Service Eligibility Notice
                  </span>
                  <span className="text-xs text-slate-400 font-medium">TCE Governance Policy</span>
                </div>
                <h2 className="text-xl font-black text-slate-800 mt-1">Annual Faculty Report Workbench Locked (Probation Period)</h2>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  Annual Faculty Report access begins after completing 1 full year (365 days) of continuous college service.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4 bg-slate-50 rounded-xl border border-slate-200/80">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Faculty Name</p>
                <p className="text-sm font-extrabold text-slate-800 mt-0.5 truncate">{user?.name || 'Faculty Member'}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Department</p>
                <p className="text-sm font-extrabold text-slate-800 mt-0.5">{user?.department === 'AI' ? 'Artificial Intelligence' : (user?.departmentName || user?.department || 'MCA')}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Date of Joining (DOJ)</p>
                <p className="text-sm font-extrabold text-slate-800 mt-0.5">{user?.joiningDate || 'Pending Records'}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Completed Service</p>
                <p className="text-sm font-extrabold text-amber-700 mt-0.5">{user?.monthsOfService || 0} Months ({user?.serviceDays || 0} Days)</p>
              </div>
            </div>

            <div className="p-5 bg-gradient-to-r from-amber-500/10 via-maroon-500/5 to-amber-500/10 rounded-xl border border-amber-300 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="space-y-1 text-center sm:text-left">
                <p className="text-xs font-extrabold text-amber-900 uppercase tracking-wider">Automated Unlock Date</p>
                <p className="text-lg font-black text-[#4A1519]">
                  Unlocks on: {user?.unlockDate || '1 Year From DOJ'}
                </p>
                <p className="text-[11px] text-slate-600 font-medium">
                  Your account is active. On your 365th day of service, your Annual Faculty Report workbench will automatically open.
                </p>
              </div>
              <div className="bg-white px-4 py-2 rounded-lg border border-amber-200 shadow-sm text-center flex-shrink-0">
                <p className="text-[10px] font-bold uppercase text-slate-400">Days Remaining</p>
                <p className="text-2xl font-black text-amber-600 mt-0.5">{Math.max(0, 365 - (user?.serviceDays || 0))}</p>
              </div>
            </div>
          </div>
        ) : (isPrincipal || isRegistrar) ? (
          renderOverview()
        ) : isReviewMode && activeView !== 'section1' ? (
          renderOverview()
        ) : (
          <>
            {activeView === 'overview' && renderOverview()}
            {activeView === 'section1' && (
              <SectionErrorBoundary onReset={() => setActiveView('overview')}>
                {renderSectionOne()}
              </SectionErrorBoundary>
            )}
          </>
        )}
      </main>
      {submitSuccess ? (
        <div className="fixed right-4 top-4 z-50 rounded-lg border border-emerald-200 bg-white p-3.5 shadow-xl shadow-black/10 text-xs font-semibold text-emerald-800 flex items-center gap-2.5 animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="w-6 h-6 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 flex-shrink-0">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-slate-800">Success</span>
            <span className="text-slate-600 font-medium">{submitSuccess}</span>
          </div>
          <button
            onClick={() => setSubmitSuccess('')}
            className="ml-3 text-slate-400 hover:text-slate-700 transition p-1"
            title="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ) : null}
      {manualSaveToast ? (
        <div className={`fixed right-4 top-16 z-50 rounded-lg border p-3.5 shadow-xl shadow-black/10 text-xs font-semibold flex items-center gap-2.5 animate-in fade-in slide-in-from-top-4 duration-300 ${
          manualSaveToast.type === 'error'
            ? 'border-rose-300 bg-white text-rose-800'
            : 'border-emerald-300 bg-white text-emerald-800'
        }`}>
          <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold ${
            manualSaveToast.type === 'error' ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-600'
          }`}>
            {manualSaveToast.type === 'error' ? '⚠️' : '✓'}
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-slate-800">{manualSaveToast.type === 'error' ? 'Save Failed' : 'Draft Saved to Cloud'}</span>
            <span className="text-slate-600 font-medium">{manualSaveToast.message}</span>
          </div>
          <button
            onClick={() => setManualSaveToast(null)}
            className="ml-3 text-slate-400 hover:text-slate-700 transition p-1 cursor-pointer"
            title="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ) : null}
    </div>

    {/* Department Leadership & Handover Management Modal */}
    <DepartmentManagementModal
      isOpen={isLeadershipModalOpen}
      onClose={() => setIsLeadershipModalOpen(false)}
      currentUser={user}
      onHodRotated={() => syncHistoryFromCloud(user, effectiveRole, isRegistrar ? selectedDeptFilter : user.department)}
    />

    {/* Faculty Registration & Master Roster Modal */}
    <FacultyRegistrationModal
      isOpen={isFacultyModalOpen}
      onClose={() => setIsFacultyModalOpen(false)}
    />

    {/* Tasks 4 & 5: Leadership Confirmation Modal for Bulk Approve and Move to Pending Review */}
    {leadershipConfirmModal && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
        onClick={(e) => {
          if (e.target === e.currentTarget && !isSubmitting) {
            setLeadershipConfirmModal(null);
          }
        }}
      >
        <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
          <div className={`px-5 py-4 text-white flex items-center justify-between shrink-0 ${
            leadershipConfirmModal.type === 'APPROVE'
              ? 'bg-gradient-to-r from-emerald-800 to-teal-900'
              : 'bg-gradient-to-r from-amber-700 to-orange-800'
          }`}>
            <div className="flex items-center space-x-2.5">
              <span className="text-xl">{leadershipConfirmModal.type === 'APPROVE' ? '✔' : '⏳'}</span>
              <h3 className="text-base font-bold text-white tracking-tight">
                {leadershipConfirmModal.title}
              </h3>
            </div>
            {!isSubmitting && (
              <button
                type="button"
                onClick={() => setLeadershipConfirmModal(null)}
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-xs font-bold transition-all cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          <div className="p-5 space-y-3">
            <p className="text-sm text-slate-700 leading-relaxed font-medium">
              {leadershipConfirmModal.message}
            </p>
          </div>

          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setLeadershipConfirmModal(null)}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleExecuteLeadershipConfirm}
              className={`px-5 py-2 rounded-xl text-xs font-bold text-white transition shadow-md cursor-pointer disabled:opacity-50 flex items-center gap-2 ${leadershipConfirmModal.confirmButtonClass}`}
            >
              {isSubmitting ? (
                <>
                  <span className="animate-spin text-xs">⏳</span>
                  <span>Processing...</span>
                </>
              ) : (
                <span>{leadershipConfirmModal.confirmButtonText}</span>
              )}
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Faculty Submission Confirmation / Incomplete / Success Gate Modal */}
    {submitModalState && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
        <div className="relative w-full max-w-lg max-h-[92vh] rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
          {/* Modal Header */}
          <div className={`px-4 sm:px-6 py-3.5 sm:py-4 text-white flex items-center justify-between shrink-0 ${
            submitModalState.type === 'success'
              ? 'bg-gradient-to-r from-emerald-700 to-teal-800'
              : submitModalState.type === 'warning'
                ? 'bg-gradient-to-r from-amber-600 to-orange-700'
                : submitModalState.type === 'error'
                  ? 'bg-gradient-to-r from-rose-700 to-red-800'
                  : 'bg-gradient-to-r from-[#4A1519] to-[#3B1013]'
          }`}>
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-xl border border-white/20">
                {submitModalState.type === 'success' ? '🎉' : submitModalState.type === 'warning' ? '⚠️' : submitModalState.type === 'error' ? '❌' : '📤'}
              </div>
              <div>
                <h3 className="text-base font-bold text-white tracking-tight">
                  {submitModalState.title}
                </h3>
                <p className="text-xs text-white/80">
                  Academic Timeline: {selectedTimeline}
                </p>
              </div>
            </div>
            {submitModalState.type !== 'confirm' && (
              <button
                type="button"
                onClick={() => setSubmitModalState(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-sm font-bold transition-all cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          {/* Modal Body */}
          <div className="p-4 sm:p-6 space-y-4 overflow-y-auto max-h-[calc(92vh-130px)]">
            <p className="text-sm text-slate-700 leading-relaxed font-medium">
              {submitModalState.message}
            </p>

            {/* Error / Validation Checklist if present */}
            {submitModalState.errorList && submitModalState.errorList.length > 0 && (
              <div className="max-h-52 overflow-y-auto rounded-xl bg-amber-50/90 border border-amber-200 p-3.5 space-y-2 text-xs text-amber-900">
                <p className="font-bold text-[11px] uppercase tracking-wider text-amber-950 flex items-center gap-1.5">
                  <span>⚠️</span>
                  <span>Items requiring correction before submission ({submitModalState.errorList.length}):</span>
                </p>
                <ul className="list-disc list-inside space-y-1 pl-1">
                  {submitModalState.errorList.map((err, i) => (
                    <li key={i} className="leading-snug text-slate-800 font-medium">{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Informational scorecard card when confirming */}
            {submitModalState.type === 'confirm' && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-semibold">
                    {isCurrentUserAided ? 'Report Category:' : 'Self-Evaluated Grand Total:'}
                  </span>
                  <span className={`font-bold text-sm ${isCurrentUserAided ? 'text-teal-800' : 'text-[#4A1519]'}`}>
                    {isCurrentUserAided ? 'Grant-in-Aid (Aided — Non-Marking)' : `${scores?.grandTotal || 0} / 200 Marks`}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-semibold">Department Destination:</span>
                  <span className="font-bold text-slate-800">
                    {isMasterUser
                      ? (masterAppraisalMode === 'AIDED' ? 'GENERAL (Aided)' : masterAppraisalMode)
                      : (user?.department || 'CSE')}
                  </span>
                </div>
                <div className="flex items-start gap-2 pt-1 text-[11px] text-amber-900 bg-amber-50/80 p-2.5 rounded-lg border border-amber-200 font-medium">
                  <span className="text-sm">🔒</span>
                  <span>
                    <strong>Important:</strong> Submitting will lock your form and forward your dossier{' '}
                    {isCurrentUserRegistrarPersonal
                      ? 'directly to the Principal for official approval'
                      : isCurrentUserHodPersonal
                        ? 'directly to IQAC and the Principal for official review'
                        : 'to the Head of Department (HOD) for official review'}. Ensure all Google Drive evidence links are accessible.
                  </span>
                </div>
              </div>
            )}

            {/* Success Details when submitted */}
            {submitModalState.type === 'success' && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-emerald-800 font-semibold">Official Status:</span>
                  <span className="font-bold text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    {isCurrentUserRegistrarPersonal
                      ? 'Pending Principal Review'
                      : (isCurrentUserHodPersonal ? 'Pending IQAC Review' : 'Pending HoD Review')}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-emerald-800 font-semibold">
                    {isCurrentUserAided ? 'Report Category:' : 'Recorded Score:'}
                  </span>
                  <span className="font-bold text-emerald-950 text-sm">
                    {isCurrentUserAided ? 'Grant-in-Aid (Aided — Non-Marking)' : `${scores?.grandTotal || 0} / 200`}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Modal Footer Buttons */}
          <div className="px-4 sm:px-6 py-3 sm:py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 sm:gap-3 shrink-0">
            {submitModalState.type === 'confirm' ? (
              <>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setSubmitModalState(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleConfirmSubmit}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-[#4A1519] hover:bg-[#3B1013] transition shadow-md cursor-pointer disabled:opacity-50 flex items-center gap-2 active:scale-95"
                >
                  {isSubmitting ? (
                    <>
                      <span className="animate-spin text-sm">⏳</span>
                      <span>
                        {isCurrentUserRegistrarPersonal
                          ? 'Submitting to Principal...'
                          : isCurrentUserHodPersonal
                            ? 'Submitting to IQAC...'
                            : 'Submitting to HOD...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>✓</span>
                      <span>Confirm</span>
                    </>
                  )}
                </button>
              </>
            ) : submitModalState.type === 'success' ? (
              <button
                type="button"
                onClick={() => {
                  setSubmitModalState(null);
                  setActiveView('overview');
                }}
                className="px-6 py-2 rounded-xl text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 transition shadow-md cursor-pointer"
              >
                OK (Go to Overview)
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSubmitModalState(null)}
                className="px-6 py-2 rounded-xl text-xs font-bold text-white bg-[#4A1519] hover:bg-[#3B1013] transition shadow-md cursor-pointer"
              >
                Got It
              </button>
            )}
          </div>
        </div>
      </div>
    )}

    {/* Formal Printable Document */}
    <AppraisalPrintDocument
      user={printRecordState?.user || user}
      timeline={printRecordState?.timeline || selectedTimeline}
      sectionData={printRecordState?.sectionData || currentSectionData}
      scores={printRecordState?.scores || scores}
      record={printRecordState?.record || activeTimelineRecord || {}}
      bannerSrc={tceBanner}
      isAided={printRecordState ? Boolean(printRecordState.isAided || isNonMarkableAppraisal(printRecordState.record, printRecordState.user)) : isCurrentUserAided}
    />

    {/* Freeze Confirmation Modal (Allowed Admins Only) */}
    {showFreezeConfirmModal && formFreezeState.canManageFreeze && (
      <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5">
            <span className="text-lg">🔒</span>
            <h3 className="text-sm font-bold text-slate-900">Freeze Appraisal Form</h3>
          </div>
          <div className="p-5 space-y-3">
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              Freeze the appraisal form? No faculty will be able to edit or submit until you unfreeze it.
            </p>
            {freezeActionError && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 font-medium">
                {freezeActionError}
              </p>
            )}
          </div>
          <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isFreezeActionSubmitting}
              onClick={() => setShowFreezeConfirmModal(false)}
              className="px-4 py-1.5 rounded-xl text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isFreezeActionSubmitting}
              onClick={handleConfirmFreezeForm}
              className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 transition shadow-sm cursor-pointer disabled:opacity-50"
            >
              {isFreezeActionSubmitting ? 'Freezing...' : 'Freeze'}
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Unfreeze Academic-Year Calendar Picker Modal (Allowed Admins Only) */}
    {showUnfreezeModal && formFreezeState.canManageFreeze && (() => {
      const currentMonthObj = unfreezeAcademicMonths[unfreezeCalendarMonthIdx] || unfreezeAcademicMonths[0];
      const mYear = currentMonthObj.year;
      const mMonth = currentMonthObj.month;
      const firstWeekday = new Date(Date.UTC(mYear, mMonth - 1, 1)).getUTCDay();
      const daysInMonth = new Date(Date.UTC(mYear, mMonth, 0)).getUTCDate();
      const dayCells = [];
      for (let b = 0; b < firstWeekday; b++) dayCells.push(null);
      for (let d = 1; d <= daysInMonth; d++) {
        const iso = `${mYear}-${String(mMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        dayCells.push({ day: d, iso });
      }
      const todayIso = unfreezeAcademicBounds.todayIso;
      const minIso = unfreezeAcademicBounds.minDate;
      const maxIso = unfreezeAcademicBounds.maxDate;
      const formattedSelected = formatIsoToDdMonYyyy(unfreezeSelectedDate);
      const isSelectionValid = Boolean(
        unfreezeSelectedDate &&
        unfreezeSelectedDate >= todayIso &&
        unfreezeSelectedDate >= minIso &&
        unfreezeSelectedDate <= maxIso
      );

      return (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base">🗓️</span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Unfreeze Appraisal Form</h3>
                  <p className="text-[10.5px] text-slate-500 font-medium">
                    Active Academic Year: 01 Jul {unfreezeAcademicBounds.startYear} – 30 Jun {unfreezeAcademicBounds.endYear}
                  </p>
                </div>
              </div>
            </div>

            <div className="p-4 space-y-3">
              {/* Month Switcher Restricted Strictly to Active Academic Year (1 Jul - 30 Jun) */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={unfreezeCalendarMonthIdx <= 0}
                  onClick={() => setUnfreezeCalendarMonthIdx((idx) => Math.max(0, idx - 1))}
                  className="h-7 w-7 rounded-md border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
                  aria-label="Previous month"
                >
                  ‹
                </button>
                <select
                  value={unfreezeCalendarMonthIdx}
                  onChange={(e) => setUnfreezeCalendarMonthIdx(Number(e.target.value))}
                  className="h-7 px-2.5 rounded-md border border-slate-300 bg-white text-xs font-bold text-[#4A1519] outline-none focus:border-[#4A1519]"
                >
                  {unfreezeAcademicMonths.map((mo) => (
                    <option key={mo.idx} value={mo.idx}>
                      {mo.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={unfreezeCalendarMonthIdx >= unfreezeAcademicMonths.length - 1}
                  onClick={() => setUnfreezeCalendarMonthIdx((idx) => Math.min(unfreezeAcademicMonths.length - 1, idx + 1))}
                  className="h-7 w-7 rounded-md border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
                  aria-label="Next month"
                >
                  ›
                </button>
              </div>

              {/* 7-Column Calendar Grid */}
              <div className="border border-slate-200 rounded-xl p-2.5 bg-slate-50/60">
                <div className="grid grid-cols-7 text-center text-[10px] font-bold uppercase text-slate-500 mb-1.5">
                  {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((wd) => (
                    <span key={wd}>{wd}</span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {dayCells.map((cell, cIdx) => {
                    if (!cell) {
                      return <div key={`empty-${cIdx}`} className="h-8" />;
                    }
                    const isDisabled = cell.iso < todayIso || cell.iso < minIso || cell.iso > maxIso;
                    const isSelected = cell.iso === unfreezeSelectedDate;
                    const isToday = cell.iso === todayIso;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => {
                          if (!isDisabled) setUnfreezeSelectedDate(cell.iso);
                        }}
                        className={`h-8 rounded-lg text-xs font-semibold transition flex items-center justify-center ${
                          isDisabled
                            ? 'text-slate-300 bg-transparent cursor-not-allowed line-through'
                            : isSelected
                              ? 'bg-[#4A1519] text-white font-bold shadow-sm cursor-pointer'
                              : isToday
                                ? 'bg-amber-50 text-[#4A1519] border border-[#4A1519]/40 hover:bg-[#4A1519]/10 cursor-pointer'
                                : 'text-slate-800 hover:bg-slate-200/70 cursor-pointer'
                        }`}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="text-xs text-slate-700 font-medium bg-amber-50/80 border border-amber-200 rounded-lg px-3 py-2">
                {formattedSelected
                  ? `Form will be editable for all faculty until ${formattedSelected}, 11:59 PM.`
                  : 'Select a valid date to unfreeze the form.'}
              </p>

              {freezeActionError && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 font-medium">
                  {freezeActionError}
                </p>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isFreezeActionSubmitting}
                onClick={() => setShowUnfreezeModal(false)}
                className="px-4 py-1.5 rounded-xl text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!isSelectionValid || isFreezeActionSubmitting}
                onClick={handleConfirmUnfreezeForm}
                className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-[#4A1519] hover:bg-[#3B1013] transition shadow-sm cursor-pointer disabled:opacity-50"
              >
                {isFreezeActionSubmitting ? 'Unfreezing...' : 'Unfreeze'}
              </button>
            </div>
          </div>
        </div>
      );
    })()}

    {/* Inactivity Session Timeout Warning Modal (Active at 13 mins of continuous idle time) */}
    {showInactivityWarning && (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
        <div className="relative w-full max-w-md max-h-[92vh] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-3 bg-amber-100 text-amber-900 rounded-xl text-2xl shrink-0">
              ⏳
            </div>
            <div className="flex-1">
              <h3 className="text-base font-bold text-slate-900">
                Session Inactivity Warning
              </h3>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                You have been inactive for 13 minutes. To protect your report records and institutional account security, you will be automatically signed out in:
              </p>
            </div>
          </div>

          {/* Countdown Display */}
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center">
            <span className="text-3xl font-black text-[#4A1519] font-mono tracking-wider">
              {Math.floor(inactivitySecondsRemaining / 60)}:{(inactivitySecondsRemaining % 60).toString().padStart(2, '0')}
            </span>
            <p className="text-[11px] text-amber-800 font-semibold mt-1">
              remaining before automatic sign out
            </p>
          </div>

          <p className="text-[11px] text-slate-500 italic text-center">
            💡 Moving your mouse, typing, or clicking "Stay Signed In" will keep your session active. All draft changes are automatically saved.
          </p>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => handleInactivityTimeout()}
              className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition cursor-pointer"
            >
              Sign Out Now
            </button>
            <button
              type="button"
              onClick={resetActivityTimer}
              className="px-4 py-2 text-xs font-bold text-white bg-[#4A1519] hover:bg-[#3B1013] rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer"
            >
              <span>✓</span> Stay Signed In
            </button>
          </div>
        </div>
      </div>
    )}
  </>
  );
}

const STORAGE_USER_KEY = 'tce_appraisal_user';
const STORAGE_WORKSPACE_KEY = 'tce_appraisal_workspace';
// Shared inbox key â€” written by Faculty on submit, read by HOD on login.
const STORAGE_INBOX_KEY = 'tce_appraisal_inbox';

function getStoredAuthContext() {
  if (typeof window === 'undefined') {
    return { token: null, source: 'none' };
  }

  const userTokenFromKey = window.localStorage.getItem('userToken');
  const tokenFromKey = window.localStorage.getItem('token');
  const userProfileString = window.localStorage.getItem(STORAGE_USER_KEY);

  let userProfileObj = null;
  if (userProfileString) {
    try {
      userProfileObj = JSON.parse(userProfileString);
    } catch (error) {
      console.debug('[auth] Invalid user profile JSON in localStorage.', error);
    }
  }

  const token = userProfileObj?.token || userTokenFromKey || tokenFromKey || null;
  const source = userProfileObj?.token
    ? STORAGE_USER_KEY
    : userTokenFromKey
      ? 'userToken'
      : tokenFromKey
        ? 'token'
        : 'none';

  return { token, source };
}

function normalizeArchUserProfile(userProfile) {
  if (!userProfile || typeof userProfile !== 'object') return userProfile;
  const em = String(userProfile.email || userProfile.personalEmail || '').toLowerCase().trim();
  if (em === 'tcetestingmail@gmail.com') {
    return {
      ...userProfile,
      role: 'Principal',
      department: 'ALL',
      departmentName: 'All Academic Departments',
      designation: 'Principal',
    };
  }
  if (em === 'pccse@tce.edu' || em === 'pchitracse@tce.edu') {
    return {
      ...userProfile,
      role: 'Faculty',
      department: 'MCA',
      departmentName: 'Computer Applications',
      hodEmail: 'hodca@tce.edu',
      alternateEmails: (userProfile.alternateEmails || [em]).filter(
        (a) => !/^hod[a-z]{2,6}@tce\.edu$/i.test(String(a || '')) && !/iqac/i.test(String(a || ''))
      ),
    };
  }
  const hodMatch = em.match(/^hod([a-z]{2,6})@tce\.edu$/i);
  if (hodMatch) {
    const hodDeptCode = normalizeDepartmentCode(hodMatch[1].toUpperCase());
    const matchedDeptObj = TCE_DEPARTMENTS.find(d => d.code === hodDeptCode);
    return {
      ...userProfile,
      role: 'HOD',
      department: hodDeptCode,
      departmentName: matchedDeptObj ? matchedDeptObj.name : (userProfile.departmentName || hodDeptCode),
    };
  }
  let resolvedProfile = userProfile;
  if (userProfile.role === 'HOD' && em !== 'siddharthk@student.tce.edu') {
    resolvedProfile = {
      ...userProfile,
      role: 'Faculty',
    };
  }
  const isArchEmail = /arch@tce\.edu$/i.test(em) || em === 'crissindhu@tce.edu';
  if (
    (isArchEmail || isArchDepartment(resolvedProfile.department) || isArchDepartment(resolvedProfile.departmentName)) &&
    !['IQAC', 'Registrar', 'Principal'].includes(resolvedProfile.role)
  ) {
    return {
      ...resolvedProfile,
      department: 'ARCH',
      departmentName: "Architecture (T'SEDA)",
    };
  }
  return resolvedProfile;
}

function loadUserFromStorage() {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const stored = window.localStorage.getItem(STORAGE_USER_KEY);
    return stored ? normalizeArchUserProfile(JSON.parse(stored)) : null;
  } catch (error) {
    console.error('Failed to load user from storage:', error);
    return null;
  }
}

function saveUserToStorage(userProfile) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const normalizedProfile = normalizeArchUserProfile(userProfile);
    window.localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(normalizedProfile));
    if (normalizedProfile?.token) {
      window.localStorage.setItem('userToken', normalizedProfile.token);
      window.localStorage.setItem('token', normalizedProfile.token);
    }
  } catch (error) {
    console.error('Failed to save user to storage:', error);
  }
}

function clearUserFromStorage() {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.removeItem(STORAGE_USER_KEY);
    window.localStorage.removeItem(STORAGE_WORKSPACE_KEY);
    window.localStorage.removeItem('userToken');
    window.localStorage.removeItem('token');
    // Do NOT remove STORAGE_INBOX_KEY â€” it must survive across sign-in sessions
    // so the HOD can read Faculty submissions after switching accounts.
  } catch (error) {
    console.error('Failed to clear storage:', error);
  }
}

function loadWorkspaceFromStorage() {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const stored = window.localStorage.getItem(STORAGE_WORKSPACE_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch (error) {
    console.error('Failed to load workspace from storage:', error);
    return null;
  }
}

function saveWorkspaceToStorage(workspaceState) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(
      STORAGE_WORKSPACE_KEY,
      JSON.stringify(workspaceState)
    );
  } catch (error) {
    console.error('Failed to save workspace to storage:', error);
  }
}

// Load the shared HOD inbox (all faculty submissions across timelines).
function loadInboxFromStorage() {
  if (typeof window === 'undefined') return {};
  try {
    const stored = window.localStorage.getItem(STORAGE_INBOX_KEY);
    if (!stored) return {};
    const parsed = JSON.parse(stored);
    const sanitized = {};
    for (const [tl, rows] of Object.entries(parsed)) {
      if (Array.isArray(rows)) {
        sanitized[tl] = rows.filter(r => {
          const em = String(r.facultyEmail || r.email || '').toLowerCase().trim();
          return em !== 'deansiddharth@gmail.com' && em !== 'siddharthk@student.tce.edu' && !em.endsWith('@student.tce.edu') && !em.endsWith('@gmail.com');
        });
      } else {
        sanitized[tl] = rows;
      }
    }
    return sanitized;
  } catch {
    return {};
  }
}

// Merge a new faculty submission record into the shared inbox and persist it.
function pushRecordToInboxStorage(timeline, record) {
  if (typeof window === 'undefined') return;
  const em = String(record?.facultyEmail || record?.email || '').toLowerCase().trim();
  if (em === 'deansiddharth@gmail.com' || em === 'siddharthk@student.tce.edu' || em.endsWith('@student.tce.edu') || em.endsWith('@gmail.com')) {
    return; // Purely for testing: Do not push test accounts to shared HOD inbox
  }
  try {
    const current = loadInboxFromStorage();
    const timelineRows = current[timeline] || [];
    // Replace existing entry for the same faculty email, or append as new row.
    const existingIndex = timelineRows.findIndex(
      (r) => r.facultyEmail === record.facultyEmail
    );
    if (existingIndex !== -1) {
      timelineRows[existingIndex] = record;
    } else {
      timelineRows.push(record);
    }
    current[timeline] = timelineRows;
    window.localStorage.setItem(STORAGE_INBOX_KEY, JSON.stringify(current));
  } catch (error) {
    console.error('Failed to push record to inbox storage:', error);
  }
}

const googleClientId =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  (typeof window !== 'undefined' ? window.__GOOGLE_CLIENT_ID__ || '' : '');

export default function App() {
  const [user, setUser] = useState(() => {
    const stored = loadUserFromStorage();
    if (stored && getUnauthorizedPortalMessage(stored.email)) {
      return null;
    }
    return stored;
  });
  const [sessionTimedOut, setSessionTimedOut] = useState(false);
  const [sessionTerminatedNotice, setSessionTerminatedNotice] = useState(false);
  const [domainBlockedNotice, setDomainBlockedNotice] = useState(() => {
    const stored = loadUserFromStorage();
    return Boolean(stored && getUnauthorizedPortalMessage(stored.email));
  });

  const handleLogin = React.useCallback((userProfile) => {
    if (getUnauthorizedPortalMessage(userProfile?.email)) {
      clearUserFromStorage();
      setUser(null);
      setDomainBlockedNotice(true);
      setSessionTimedOut(false);
      setSessionTerminatedNotice(false);
      return;
    }
    const normalizedProfile = normalizeArchUserProfile(userProfile);
    setUser(normalizedProfile);
    saveUserToStorage(normalizedProfile);
    setSessionTimedOut(false);
    setSessionTerminatedNotice(false);
    setDomainBlockedNotice(false);
  }, []);

  const handleSignOut = React.useCallback((reason = false) => {
    const storedUser = loadUserFromStorage();
    if (storedUser?.token && reason !== 'concurrent_login' && reason !== 'domain_blocked') {
      axios.post(
        `${API_BASE_URL}/auth/logout`,
        {},
        {
          headers: { Authorization: `Bearer ${storedUser.token}` },
          withCredentials: true
        }
      ).catch(() => {});
    }

    clearUserFromStorage();
    setUser(null);

    if (reason === 'domain_blocked') {
      setDomainBlockedNotice(true);
      setSessionTerminatedNotice(false);
      setSessionTimedOut(false);
    } else if (reason === 'concurrent_login') {
      setSessionTerminatedNotice(true);
      setSessionTimedOut(false);
      setDomainBlockedNotice(false);
    } else if (reason === 'inactivity_timeout' || reason === true) {
      setSessionTimedOut(true);
      setSessionTerminatedNotice(false);
      setDomainBlockedNotice(false);
    } else {
      setSessionTimedOut(false);
      setSessionTerminatedNotice(false);
      setDomainBlockedNotice(false);
    }
  }, []);

  const handleClearSessionTimedOut = React.useCallback(() => {
    setSessionTimedOut(false);
  }, []);

  const handleClearSessionTerminatedNotice = React.useCallback(() => {
    setSessionTerminatedNotice(false);
  }, []);

  const handleClearDomainBlockedNotice = React.useCallback(() => {
    setDomainBlockedNotice(false);
  }, []);

  React.useEffect(() => {
    const stored = loadUserFromStorage();
    if (stored && getUnauthorizedPortalMessage(stored.email)) {
      handleSignOut('domain_blocked');
    }
  }, [handleSignOut]);

  if (user === null) {
    return (
      <LandingPage 
        googleClientId={googleClientId} 
        onLogin={handleLogin} 
        sessionTimedOut={sessionTimedOut}
        onClearSessionTimedOut={handleClearSessionTimedOut}
        sessionTerminatedNotice={sessionTerminatedNotice}
        onClearSessionTerminatedNotice={handleClearSessionTerminatedNotice}
        domainBlockedNotice={domainBlockedNotice}
        onClearDomainBlockedNotice={handleClearDomainBlockedNotice}
      />
    );
  }

  return (
    <DashboardPage
      user={user}
      onSignOut={handleSignOut}
      onWorkspaceSave={saveWorkspaceToStorage}
      onWorkspaceLoad={loadWorkspaceFromStorage}
    />
  );
}
