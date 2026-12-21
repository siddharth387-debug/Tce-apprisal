import { isNonMarkableAppraisal } from './aidedFaculty.js';

const isFilled = (val) => {
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'boolean') return true;
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed.length === 0) return false;
  if (/^select\b/i.test(trimmed)) return false;
  if (trimmed.toLowerCase() === 'semester') return false;
  return true;
};

const isValidHttpUrl = (val) => typeof val === 'string' && /^https?:\/\/.+/i.test(val.trim());
const isEvidenceFieldKey = (k) => k === 'evidenceLink' || k === 'appointmentLink';
const rowHasValidEvidence = (row) => Boolean(
  row && typeof row === 'object' && (isValidHttpUrl(row.evidenceLink) || isValidHttpUrl(row.appointmentLink))
);

const hasAllRequiredFields = (row, fields, strictEvidence = false) => {
  if (!row || typeof row !== 'object') return false;
  return fields.every((f) => {
    // If the field supports multiple aliases (e.g. ['duration', 'durationDays'])
    if (Array.isArray(f)) {
      return f.some((subField) =>
        (strictEvidence && isEvidenceFieldKey(subField))
          ? isValidHttpUrl(row[subField])
          : isFilled(row[subField])
      );
    }
    return (strictEvidence && isEvidenceFieldKey(f))
      ? isValidHttpUrl(row[f])
      : isFilled(row[f]);
  });
};

function resolveStrictAidedEvidence(sectionData, options) {
  if (options && typeof options.isAided === 'boolean') return options.isAided;
  return isNonMarkableAppraisal(sectionData);
}

const toNum = (val) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

function extractCitationCount(citData, strictEvidence = false, includeTotalCitationsField = false) {
  if (!citData) return 0;
  if (Array.isArray(citData)) {
    return citData.reduce((sum, r) => {
      if (strictEvidence && !rowHasValidEvidence(r)) return sum;
      const val = includeTotalCitationsField ? (r?.totalCitations ?? r?.totalCount ?? r?.count ?? r) : (r?.totalCount ?? r?.count ?? r);
      return sum + (toNum(val) || 0);
    }, 0);
  }
  if (typeof citData === 'object') {
    if (strictEvidence && !rowHasValidEvidence(citData)) return 0;
    const rawVal = includeTotalCitationsField ? (citData.totalCitations || citData.totalCount) : citData.totalCount;
    return isFilled(rawVal) ? toNum(rawVal) : 0;
  }
  if (strictEvidence) return 0;
  return isFilled(citData) ? toNum(citData) : 0;
}

export function parseDateStringToIso(str) {
  if (!str || typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parts = trimmed.split(/[-/]/);
  if (parts.length === 3) {
    if (parts[0].length === 4) {
      return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
    } else if (parts[2].length === 4) {
      return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
  }
  return null;
}

export function calculateInclusiveDays(startDateStr, endDateStr) {
  if (!startDateStr || !endDateStr) return '';
  const sIso = parseDateStringToIso(startDateStr);
  const eIso = parseDateStringToIso(endDateStr);
  if (!sIso || !eIso) return '';
  const s = new Date(sIso + 'T00:00:00Z');
  const e = new Date(eIso + 'T00:00:00Z');
  const diffTime = e.getTime() - s.getTime();
  if (diffTime < 0) return '';
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;
  return diffDays > 0 ? String(diffDays) : '';
}

// ── Standard Engineering Scoring Rubrics ──────────────────────────────────────
export const SUBSECTION_MAX_MARKS = {
  '1.1': 8, '1.2': 5, '1.3': 5, '1.4': 4, '1.5': 5, '1.6': 4, '1.7': 2, '1.8': 4, '1.9': 4, '1.10': 5, '1.11': 4,
  '2.1': 15, '2.2': 8, '2.3': 7, '2.4': 5, '2.5': 4, '2.6': 5, '2.7': 5, '2.8': 6,
  '3.1': 2, '3.2': 6, '3.3': 3, '3.4': 2, '3.5': 2,
  '4.1': 8, '4.2': 7,
  '5.1': 2, '5.2': 4, '5.3': 2, '5.4': 1, '5.5': 1, '5.6': 4,
  '6.1': 3, '6.2': 4, '6.3': 4, '6.4': 1, '6.5': 2, '6.6': 6,
  '7.1': 4, '7.2': 2, '7.3': 3, '7.4': 1,
  '8.1': 2, '8.2': 2, '8.3': 1,
  '9.1': 10, '9.2': 10, '9.3': 20,
};

// ── TSEDA Architecture Scoring Rubrics (COA Standards) ───────────────────────
export const SUBSECTION_MAX_MARKS_ARCH = {
  '1.1': 8, '1.2': 5, '1.3': 5, '1.4': 4, '1.5.1': 5, '1.5.2': 3, '1.6': 4, '1.7': 2, '1.8': 4, '1.9': 4, '1.10': 3, '1.11': 3,
  '2.1': 15, '2.2': 8, '2.3': 7, '2.4': 5, '2.5': 4, '2.6': 6, '2.7': 5, '2.8': 6,
  '3.1': 1, '3.2': 3, '3.3': 2, '3.4': 3, '3.5': 2, '3.6': 4,
  '4.1': 8, '4.2': 7,
  '5.1': 1, '5.2': 4, '5.3': 1, '5.4': 1, '5.5': 1, '5.6': 4,
  '6.1': 3, '6.2': 4, '6.3': 4, '6.4': 1, '6.5': 2, '6.6': 6,
  '7.1': 4, '7.2': 2, '7.3': 3, '7.4': 1,
  '8.1': 1, '8.2': 2, '8.3': 1, '8.4': 1,
  '9.1': 10, '9.2': 10, '9.3': 20,
};

export const SECTION_MAX_MARKS = {
  section1: 50,
  section2: 55,
  section3: 15,
  section4: 15,
  section5: 10,
  section6: 20,
  section7: 10,
  section8: 5,
  section9: 20,
  grandTotal: 200,
};

// ── Standard Engineering Automated Scoring Engine ─────────────────────────────
export function computeAutomatedScores(sectionData = {}, options = {}) {
  const raw = sectionData || {};
  const strictEvidence = resolveStrictAidedEvidence(raw, options);
  const isRowFullyFilled = (row, fields) => hasAllRequiredFields(row, fields, strictEvidence);
  const hasRowEvidence = (row) => !strictEvidence || rowHasValidEvidence(row);
  const safeData = {
    ...(raw.section1Data || {}),
    ...(raw.section2Data || {}),
    ...(raw.section3Data || {}),
    ...(raw.section4Data || {}),
    ...(raw.section5Data || {}),
    ...(raw.section6Data || {}),
    ...(raw.section7Data || {}),
    ...(raw.section8Data || {}),
    ...(raw.section9Data || {}),
    ...raw
  };

  // Section 1
  const validCoursesHandled = (safeData.coursesHandled || []).filter(
    (r) => isRowFullyFilled(r, ['courseCode', 'courseName', 'type', 'semester', 'evidenceLink'])
  ).length;
  let s1_1 = 0;
  if (validCoursesHandled === 1) s1_1 = 3;
  else if (validCoursesHandled === 2) s1_1 = 6;
  else if (validCoursesHandled >= 3) s1_1 = 8;

  const s1_2 = Math.min(
    (safeData.courseFiles || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['courseCode', 'courseName', 'compliance', 'evidenceLink'])) return sum;
      return sum + (r.compliance === 'Full' ? 5 : r.compliance === 'Partial' ? 3 : 0);
    }, 0),
    5
  );

  const s1_3 = Math.min(
    ((safeData.coursesDesigned || []).filter(
      (r) => isRowFullyFilled(r, ['courseCode', 'courseName', 'remarks', 'evidenceLink'])
    ).length) * 2,
    5
  );
  const s1_4 = Math.min(
    ((safeData.valueAdded || []).filter(
      (r) => isRowFullyFilled(r, ['courseName', 'particulars', 'studentCount', 'evidenceLink'])
    ).length) * 2,
    4
  );

  const validInnovative = (safeData.innovativeMethods || []).filter(
    (r) => isRowFullyFilled(r, ['courseCode', 'method', 'evidenceLink'])
  ).length;
  let s1_5 = 0;
  if (validInnovative === 1) s1_5 = 2;
  else if (validInnovative === 2) s1_5 = 4;
  else if (validInnovative >= 3) s1_5 = 5;

  const s1_6 = Math.min(
    ((safeData.academicCollaborations || []).filter(
      (r) => isRowFullyFilled(r, ['organization', 'collaborationType', 'evidenceLink'])
    ).length) * 4,
    4
  );
  const mentoringList = Array.isArray(safeData.mentoring)
    ? safeData.mentoring
    : safeData.mentoring ? [safeData.mentoring] : [];
  const s1_7 = mentoringList.some(
    (r) => isRowFullyFilled(r, ['menteeCount', 'batch', 'description', 'evidenceLink']) && toNum(r.menteeCount) > 0
  ) ? 2 : 0;
  const s1_8 = Math.min(
    ((safeData.certifications || []).filter(
      (r) => isRowFullyFilled(r, ['courseName', 'platform', 'certType', 'evidenceLink'])
    ).length) * 2,
    4
  );

  const filledFeedback = (safeData.studentFeedback || []).filter(
    (r) => toNum(r.feedbackPct || r.score || r.feedback) > 0 && hasRowEvidence(r)
  );
  let s1_9 = 0;
  if (filledFeedback.length > 0) {
    const totalPct = filledFeedback.reduce((sum, r) => sum + toNum(r.feedbackPct || r.score || r.feedback), 0);
    const avgFeedback = totalPct / filledFeedback.length;
    if (avgFeedback >= 90) s1_9 = 4;
    else if (avgFeedback >= 80) s1_9 = 3;
    else if (avgFeedback >= 75) s1_9 = 1;
  }

  const filledResults = (safeData.resultAnalysis || []).filter(
    (r) => toNum(r.passPercentage || r.percentage) > 0 && hasRowEvidence(r)
  );
  let s1_10 = 0;
  if (filledResults.length > 0) {
    const totalPass = filledResults.reduce((sum, r) => sum + toNum(r.passPercentage || r.percentage), 0);
    const avgPass = totalPass / filledResults.length;
    if (avgPass >= 90) s1_10 = 5;
    else if (avgPass >= 80) s1_10 = 4;
    else if (avgPass >= 70) s1_10 = 3;
    else if (avgPass >= 60) s1_10 = 2;
    else if (avgPass > 0) s1_10 = 1;
  }

  const filledCo = (safeData.coAttainment || []).filter(
    (r) => toNum(r.attainmentPct || r.avgCoAttainment) > 0 && hasRowEvidence(r)
  );
  let s1_11 = 0;
  if (filledCo.length > 0) {
    const totalCo = filledCo.reduce((sum, r) => sum + toNum(r.attainmentPct || r.avgCoAttainment), 0);
    const avgCo = totalCo / filledCo.length;
    if (avgCo >= 70) s1_11 = 4;
    else if (avgCo >= 60) s1_11 = 3;
    else if (avgCo >= 50) s1_11 = 2;
  }

  // Section 2
  const s2_1 = Math.min(
    (safeData.journalPapers || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['paperTitle', 'journalName', 'tier', 'evidenceLink'])) return sum;
      const t = String(r.tier || r.quartile || '').toUpperCase().trim();
      if (t.includes('Q1')) return sum + 6;
      if (t.includes('Q2')) return sum + 4;
      if (t.includes('Q3') || t.includes('Q4')) return sum + 2;
      return sum;
    }, 0),
    15
  );

  // 2.2 Citations Received: >=50=8, 25-49=5, 15-24=4, 5-14=3, 1-4=1. Max 8.
  const citVal = extractCitationCount(safeData.citationsReceived, strictEvidence, false);
  let s2_2 = 0;
  if (citVal >= 50) s2_2 = 8;
  else if (citVal >= 25) s2_2 = 5;
  else if (citVal >= 15) s2_2 = 4;
  else if (citVal >= 5) s2_2 = 3;
  else if (citVal >= 1) s2_2 = 1;
  s2_2 = Math.min(8, s2_2);

  // 2.3 Q1 Citations: >=25=7, 15-24=5, 6-14=3, 1-5=1. Max 7.
  const q1CitVal = extractCitationCount(safeData.q1Citations, strictEvidence, false);
  let s2_3 = 0;
  if (q1CitVal >= 25) s2_3 = 7;
  else if (q1CitVal >= 15) s2_3 = 5;
  else if (q1CitVal >= 6) s2_3 = 3;
  else if (q1CitVal >= 1) s2_3 = 1;
  s2_3 = Math.min(7, s2_3);

  const s2_4 = Math.min(
    (safeData.bookPublications || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['title', 'type', 'evidenceLink'])) return sum;
      if (r.type === 'Book (Author)') return sum + 5;
      if (r.type === 'Chapter' || r.type === 'Editor') return sum + 2;
      return sum;
    }, 0),
    5
  );

  const s2_5 = Math.min(
    (safeData.conferencePapers || []).filter(
      (r) => isRowFullyFilled(r, ['paperTitle', 'proceedingName', 'evidenceLink'])
    ).length * 1,
    4
  );
  // 2.6 Research Collaborations & Projects / Creative Scholarship
  const eng2_6_rows = (Array.isArray(safeData.researchCollaborations) && safeData.researchCollaborations.length > 0)
    ? safeData.researchCollaborations
    : (Array.isArray(safeData.creativeScholarship) ? safeData.creativeScholarship : []);
  const s2_6 = Math.min(
    eng2_6_rows.reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['title', 'evidenceLink'])) return sum;
      const t = String(r.type || r.category || '').toLowerCase();
      if (t.includes('international') || t.includes('3')) return sum + 3;
      if (t.includes('national') || t.includes('industry') || t.includes('2')) return sum + 2;
      return sum + 2;
    }, 0),
    5
  );
  const s2_7 = Math.min(
    (safeData.phdRegistered || []).filter(
      (r) => isRowFullyFilled(r, ['scholarName', 'researchArea', 'evidenceLink'])
    ).length * 1,
    5
  );
  const s2_8 = Math.min(
    (safeData.phdAwarded || []).filter(
      (r) => isRowFullyFilled(r, ['scholarName', 'researchArea', 'vivaDate', 'evidenceLink'])
    ).length * 3,
    6
  );

  // Section 3
  const s3_1 = Math.min(
    (safeData.patentsPublished || []).filter(
      (r) => isRowFullyFilled(r, [['refNumber', 'appNumber'], 'title', 'evidenceLink'])
    ).length * 1,
    2
  );
  const s3_2 = Math.min(
    (safeData.patentsGranted || []).filter(
      (r) => isRowFullyFilled(r, ['refNumber', 'title', 'evidenceLink'])
    ).length * 6,
    6
  );
  const s3_3 = Math.min(
    (safeData.transferOfTechnology || []).filter(
      (r) => isRowFullyFilled(r, ['title', 'industryPartner', 'evidenceLink'])
    ).length * 3,
    3
  );
  const s3_4 = Math.min(
    (safeData.prototypesDeveloped || []).filter(
      (r) => isRowFullyFilled(r, ['title', 'evidenceLink'])
    ).length * 1,
    2
  );
  const s3_5 = Math.min(
    (safeData.hackathonPrizes || []).filter(
      (r) => isRowFullyFilled(r, ['eventName', 'prize', 'evidenceLink'])
    ).length * 1,
    2
  );

  // Section 4 (Sponsored Research & Consultancy in Lakhs)
  const s4_1 = Math.min(
    (safeData.researchProjects || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, [['projectName', 'title'], ['fundingAgency', 'agency'], 'amount', 'role', 'status', 'evidenceLink'])) return sum;
      let v = toNum(r.amount);
      if (v >= 1000) v = v / 100000;
      if (v >= 20) return sum + 8;
      if (v >= 15) return sum + 5;
      if (v >= 10) return sum + 3;
      if (v >= 5) return sum + 2;
      if (v >= 1) return sum + 1;
      return sum;
    }, 0),
    8
  );

  const s4_2 = Math.min(
    (safeData.consultancyProjects || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['title', 'clientDetails', 'amount', 'evidenceLink'])) return sum;
      let v = toNum(r.amount);
      if (v >= 1000) v = v / 100000;
      if (v >= 5) return sum + 7;
      if (v >= 3) return sum + 5;
      if (v >= 1) return sum + 3;
      if (v > 0) return sum + 1;
      return sum;
    }, 0),
    7
  );

  // Section 5
  const s5_1 = Math.min(
    (safeData.internationalEngagement || []).filter(
      (r) => isRowFullyFilled(r, ['institution', 'country', 'nature', ['startDate', 'status'], 'evidenceLink'])
    ).length * 1,
    2
  );
  const s5_2 = Math.min(
    (safeData.visitingPositions || []).reduce((sum, r) => {
      if (!hasRowEvidence(r)) return sum;
      let dur = toNum(r.durationDays || r.duration);
      if (!dur && r.fromDate && r.toDate) {
        dur = toNum(calculateInclusiveDays(r.fromDate, r.toDate));
      }
      if (dur >= 30) return sum + 4;
      if (dur >= 15) return sum + 3;
      if (dur >= 7) return sum + 2;
      return sum;
    }, 0),
    4
  );
  const s5_3 = Math.min(
    (safeData.foreignFaculty || []).filter(
      (r) => isRowFullyFilled(r, ['name', 'institution', 'engagementType', 'evidenceLink'])
    ).length * 1,
    2
  );
  const s5_4 = Math.min(
    (safeData.reputationSurvey || []).filter(
      (r) => isRowFullyFilled(r, ['surveyName', 'evidenceLink']) &&
        (!r.submitted && !r.evidenceSubmitted ? true : (r.submitted || r.evidenceSubmitted || '').toLowerCase() === 'yes')
    ).length * 1,
    1
  );
  const s5_5 = Math.min(
    (safeData.nirfSurvey || []).filter(
      (r) => isRowFullyFilled(r, ['nominationDetails', 'evidenceLink']) &&
        (!r.submitted && !r.evidenceSubmitted ? true : (r.submitted || r.evidenceSubmitted || '').toLowerCase() === 'yes')
    ).length * 1,
    1
  );
  const s5_6 = Math.min(
    (safeData.internationalDesignStudios || safeData.internationalDesignStudio || []).filter(
      (r) => isRowFullyFilled(r, [['institution', 'partner', 'partnerInstitution']]) && hasRowEvidence(r)
    ).length * 2,
    4
  );

  // Section 6
  const s6_1 = Math.min(
    (safeData.fdpAttended || []).filter((r) => {
      if (!isRowFullyFilled(r, ['programName', 'organizer', 'evidenceLink'])) return false;
      const dur = toNum(r.duration || (r.dateRange && r.endDate ? calculateInclusiveDays(r.dateRange, r.endDate) : 0));
      return dur >= 5;
    }).length * 2,
    3
  );
  const s6_2 = Math.min(
    (safeData.programsOrganized || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['programName', ['days', 'numberOfDays'], 'role', 'evidenceLink'])) return sum;
      const d = toNum(r.days || r.numberOfDays || (r.dateRange && r.endDate ? calculateInclusiveDays(r.dateRange, r.endDate) : 0));
      if (d >= 5) return sum + 2;
      if (d >= 2) return sum + 1;
      return sum;
    }, 0),
    4
  );
  const s6_3 = Math.min(
    (safeData.resourcePerson || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['eventName', 'level', 'topic', 'evidenceLink'])) return sum;
      if (r.level === 'International') return sum + 2;
      if (r.level === 'National') return sum + 1;
      return sum;
    }, 0),
    4
  );
  const s6_4 = Math.min(
    (safeData.professionalMembership || []).filter(
      (r) => isRowFullyFilled(r, ['societyName', 'membershipType', 'evidenceLink']) &&
        (!r.status ? true : (r.status || '').toLowerCase() === 'active')
    ).length * 1,
    1
  );
  const s6_5 = Math.min(
    (safeData.editorialBoard || []).filter(
      (r) => isRowFullyFilled(r, ['bodyName', 'position', 'evidenceLink'])
    ).length > 0 ? 2 : 0,
    2
  );
  const s6_6 = Math.min(
    (safeData.moocDeveloped || []).filter(
      (r) => isRowFullyFilled(r, ['courseName', 'weeks', 'evidenceLink'])
    ).length * 3,
    6
  );

  // Section 7
  const s7_1 = Math.min(
    (safeData.partialDelivery || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['courseDetails', 'mode', 'industryName', 'expertDetails', ['duration', 'hoursDelivered'], 'evidenceLink'])) return sum;
      const h = parseFloat(r.duration || r.hoursDelivered || 0);
      if (h >= 6) return sum + 4;
      if (h >= 3) return sum + 2;
      if (h >= 1) return sum + 1;
      return sum;
    }, 0),
    4
  );
  const s7_2 = Math.min(
    (safeData.industrialVisits || []).filter(
      (r) => isRowFullyFilled(r, ['visitDetails', ['industry', 'industryName'], 'studentsCount', 'evidenceLink'])
    ).length * 1,
    2
  );
  const s7_3 = Math.min(
    (safeData.facultyInternships || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['industryName', ['duration', 'durationDays'], 'purpose', 'evidenceLink'])) return sum;
      const d = toNum(r.duration || r.durationDays);
      if (d >= 10) return sum + 3;
      if (d >= 5) return sum + 2;
      if (d >= 2) return sum + 1;
      return sum;
    }, 0),
    3
  );
  const s7_4 = Math.min(
    (safeData.employerEngagement || []).filter(
      (r) => isRowFullyFilled(r, ['activityName', ['involvedParty', 'companyName'], 'evidenceLink'])
    ).length * 1,
    1
  );

  // Section 8
  const s8_1 = Math.min(
    (safeData.projectPublications || []).filter(
      (r) => isRowFullyFilled(r, ['title', ['students', 'studentNames'], 'evidenceLink'])
    ).length * 2,
    2
  );
  const s8_2 = Math.min(
    (safeData.hackathonMentoring || []).filter(
      (r) => isRowFullyFilled(r, ['eventName', ['students', 'studentsMentored', 'teamName'], 'outcome', 'evidenceLink'])
    ).length * 1,
    2
  );
  const s8_3 = Math.min(
    (safeData.startupSupport || []).filter(
      (r) => isRowFullyFilled(r, ['startupName', 'role', 'duration', 'evidenceLink'])
    ).length > 0 ? 1 : 0,
    1
  );

  // Section 9
  const s9_1 = Math.min(
    (safeData.deptActivities || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['description', 'type', 'role', 'approval', 'evidenceLink'])) return sum;
      const typeStr = String(r.type || r.activityType || '').toLowerCase();
      const descStr = String(r.activityDescription || r.description || '').toLowerCase();
      if (typeStr.includes('dlc') || descStr.includes('dlc')) return sum + 5;
      return sum + 2;
    }, 0),
    10
  );
  const s9_2 = Math.min(
    (safeData.collegeActivities || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['description', ['category', 'committeeLevel'], 'role', 'approval', 'evidenceLink'])) return sum;
      const cat = String(r.category || r.committeeLevel || '').trim();
      const catLower = cat.toLowerCase();
      if (catLower.includes('dy.warden') || catLower.includes('dy. warden') || catLower.includes('deputy warden') || catLower.includes('women chief coordinator') || catLower.includes('chief coordinator') || catLower.includes('clc') || catLower.includes('alumni') || catLower.includes('5s')) return sum + 7;
      if (catLower.includes('associate dean') || catLower.includes('dy.registrar') || catLower.includes('dy. registrar') || catLower.includes('deputy registrar') || catLower.includes('dy.coe') || catLower.includes('dy. coe') || catLower.includes('deputy coe') || catLower.includes('warden')) return sum + 10;
      if (catLower.includes('internal review') || catLower.includes('iqac')) return sum + 5;
      if (catLower.includes('committee member') || catLower.includes('college level') || catLower.includes('others') || catLower === 'other') return sum + 3;
      return sum + 3;
    }, 0),
    10
  );
  const s9_3 = Math.min(
    (safeData.adminResponsibilities || []).filter(
      (r) => isRowFullyFilled(r, ['role', ['evidenceLink', 'appointmentLink']])
    ).length > 0 ? 20 : 0,
    20
  );

  return {
    '1.1': s1_1, '1.2': s1_2, '1.3': s1_3, '1.4': s1_4, '1.5': s1_5, '1.6': s1_6, '1.7': s1_7, '1.8': s1_8, '1.9': s1_9, '1.10': s1_10, '1.11': s1_11,
    '2.1': s2_1, '2.2': s2_2, '2.3': s2_3, '2.4': s2_4, '2.5': s2_5, '2.6': s2_6, '2.7': s2_7, '2.8': s2_8,
    '3.1': s3_1, '3.2': s3_2, '3.3': s3_3, '3.4': s3_4, '3.5': s3_5,
    '4.1': s4_1, '4.2': s4_2,
    '5.1': s5_1, '5.2': s5_2, '5.3': s5_3, '5.4': s5_4, '5.5': s5_5, '5.6': s5_6,
    '6.1': s6_1, '6.2': s6_2, '6.3': s6_3, '6.4': s6_4, '6.5': s6_5, '6.6': s6_6,
    '7.1': s7_1, '7.2': s7_2, '7.3': s7_3, '7.4': s7_4,
    '8.1': s8_1, '8.2': s8_2, '8.3': s8_3,
    '9.1': s9_1, '9.2': s9_2, '9.3': s9_3,
  };
}

// ── TSEDA Architecture Automated Scoring Engine (COA Guidelines) ──────────────
export function computeAutomatedScoresArch(sectionData = {}, options = {}) {
  const raw = sectionData || {};
  const strictEvidence = resolveStrictAidedEvidence(raw, options);
  const isRowFullyFilled = (row, fields) => hasAllRequiredFields(row, fields, strictEvidence);
  const hasRowEvidence = (row) => !strictEvidence || rowHasValidEvidence(row);
  const safeData = {
    ...(raw.section1Data || {}),
    ...(raw.section2Data || {}),
    ...(raw.section3Data || {}),
    ...(raw.section4Data || {}),
    ...(raw.section5Data || {}),
    ...(raw.section6Data || {}),
    ...(raw.section7Data || {}),
    ...(raw.section8Data || {}),
    ...(raw.section9Data || {}),
    ...raw
  };

  // Section 1 (Architecture Rubrics)
  const validCoursesHandled = (safeData.coursesHandled || []).filter(
    (r) => isRowFullyFilled(r, ['courseCode', 'courseName', 'type', 'semester', 'evidenceLink'])
  ).length;
  let s1_1 = 0;
  if (validCoursesHandled === 1) s1_1 = 3;
  else if (validCoursesHandled === 2) s1_1 = 6;
  else if (validCoursesHandled >= 3) s1_1 = 8;

  const s1_2 = Math.min(
    (safeData.courseFiles || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['courseCode', ['compliance', 'completed'], 'evidenceLink'])) return sum;
      return sum + (r.compliance === 'Full' || r.completed === 'Yes' ? 5 : 3);
    }, 0),
    5
  );

  const s1_3 = Math.min(
    ((safeData.coursesDesigned || []).filter(
      (r) => isRowFullyFilled(r, ['courseCode', 'remarks', 'evidenceLink'])
    ).length) * 2,
    5
  );
  const s1_4 = Math.min(
    ((safeData.valueAdded || []).filter(
      (r) => isRowFullyFilled(r, ['courseName', 'particulars', 'studentCount', 'evidenceLink'])
    ).length) * 2,
    4
  );

  // 1.5.1 Innovative Teaching Methods (Pedagogy, Community, Design Thinking, Urban Field, Climate Sim)
  const validInnovative1 = (safeData.innovativePedagogy || safeData.innovativeMethods || []).filter(
    (r) => isRowFullyFilled(r, ['courseCode', ['innovativeTeachingMethod', 'method'], 'evidenceLink'])
  ).length;
  let s1_5_1 = 0;
  if (validInnovative1 === 1) s1_5_1 = 2;
  else if (validInnovative1 === 2) s1_5_1 = 4;
  else if (validInnovative1 >= 3) s1_5_1 = 5;

  // 1.5.2 Studio Based Teaching & Design Education
  const s1_5_2 = Math.min(
    ((safeData.studioTeaching || safeData.studioPedagogy || []).filter(
      (r) => isRowFullyFilled(r, [['courseName', 'activityName'], ['activity', 'outcomes'], 'evidenceLink'])
    ).length) * 2,
    3
  );

  // 1.6 Educational Tour and Case Study Visits (Tour = 4 | Case Study = 2)
  const s1_6 = Math.min(
    (safeData.educationalTours || safeData.academicCollaborations || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, [['placesOfVisit', 'place'], 'evidenceLink'])) return sum;
      const type = (r.activityType || r.activity || r.tourType || '').toLowerCase();
      if (type.includes('tour')) return sum + 4;
      return sum + 2;
    }, 0),
    4
  );

  // 1.7 Mentoring System Effectiveness (Good = 2 | Avg = 1)
  const mentoringListArch = Array.isArray(safeData.mentoringSystem || safeData.mentoring)
    ? (safeData.mentoringSystem || safeData.mentoring)
    : [(safeData.mentoringSystem || safeData.mentoring || {})];
  const s1_7 = Math.min(
    mentoringListArch.reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['menteeCount', 'batch', 'description', 'evidenceLink'])) return sum;
      const rev = (r.hodReview || '').toLowerCase();
      if (rev === 'good' || rev === 'excellent') return sum + 2;
      if (rev === 'average' || rev === 'avg') return sum + 1;
      return sum + (toNum(r.menteeCount) > 0 ? 2 : 0);
    }, 0),
    2
  );

  const s1_8 = Math.min(
    ((safeData.certifications || []).filter(
      (r) => isRowFullyFilled(r, ['courseName', 'platform', 'certType', 'evidenceLink'])
    ).length) * 2,
    4
  );

  // 1.9 Feedback (>=90% = 4, 80-89% = 3, 75-79% = 1)
  const filledFeedbackArch = (safeData.studentFeedback || []).filter(
    (r) => toNum(r.score || r.feedbackPct || r.feedback) > 0 && hasRowEvidence(r)
  );
  let s1_9 = 0;
  if (filledFeedbackArch.length > 0) {
    const totalPct = filledFeedbackArch.reduce((sum, r) => sum + toNum(r.score || r.feedbackPct || r.feedback), 0);
    const avgFeedback = totalPct / filledFeedbackArch.length;
    if (avgFeedback >= 90) s1_9 = 4;
    else if (avgFeedback >= 80) s1_9 = 3;
    else if (avgFeedback >= 75) s1_9 = 1;
  }

  // 1.10 Result Analysis — Pass % (>=90% = 3, 70-89% = 2, 60-69% = 1) -> Max 3 for Arch!
  const filledResultsArch = (safeData.resultAnalysis || []).filter(
    (r) => toNum(r.passPercentage || r.percentage) > 0 && hasRowEvidence(r)
  );
  let s1_10 = 0;
  if (filledResultsArch.length > 0) {
    const totalPass = filledResultsArch.reduce((sum, r) => sum + toNum(r.passPercentage || r.percentage), 0);
    const avgPass = totalPass / filledResultsArch.length;
    if (avgPass >= 90) s1_10 = 3;
    else if (avgPass >= 70) s1_10 = 2;
    else if (avgPass >= 60) s1_10 = 1;
  }

  // 1.11 CO Attainment (>=70% = 3, 60-69% = 2, 50-59% = 1) -> Max 3 for Arch!
  const filledCoArch = (safeData.coAttainment || []).filter(
    (r) => toNum(r.avgCoAttainment || r.attainmentPct) > 0 && hasRowEvidence(r)
  );
  let s1_11 = 0;
  if (filledCoArch.length > 0) {
    const totalCo = filledCoArch.reduce((sum, r) => sum + toNum(r.avgCoAttainment || r.attainmentPct), 0);
    const avgCo = totalCo / filledCoArch.length;
    if (avgCo >= 70) s1_11 = 3;
    else if (avgCo >= 60) s1_11 = 2;
    else if (avgCo >= 50) s1_11 = 1;
  }

  // Section 2 (Architecture Research & Book Publications)
  const s2_1 = Math.min(
    (safeData.journalPapers || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['paperTitle', 'journalName', 'tier', 'evidenceLink'])) return sum;
      const t = String(r.tier || r.quartile || '').toUpperCase().trim();
      if (t.includes('Q1')) return sum + 6;
      if (t.includes('Q2')) return sum + 4;
      if (t.includes('Q3') || t.includes('Q4')) return sum + 2;
      return sum;
    }, 0),
    15
  );

  // 2.2 Citations Received: >=50=8, 25-49=5, 15-24=4, 5-14=3, 1-4=1. Max 8.
  const citVal = extractCitationCount(safeData.scopusCitations || safeData.citationsReceived, strictEvidence, true);
  let s2_2 = 0;
  if (citVal >= 50) s2_2 = 8;
  else if (citVal >= 25) s2_2 = 5;
  else if (citVal >= 15) s2_2 = 4;
  else if (citVal >= 5) s2_2 = 3;
  else if (citVal >= 1) s2_2 = 1;
  s2_2 = Math.min(8, s2_2);

  // 2.3 Q1 Citations: >=25=7, 15-24=5, 6-14=3, 1-5=1. Max 7.
  const q1CitVal = extractCitationCount(safeData.q1Citations, strictEvidence, true);
  let s2_3 = 0;
  if (q1CitVal >= 25) s2_3 = 7;
  else if (q1CitVal >= 15) s2_3 = 5;
  else if (q1CitVal >= 6) s2_3 = 3;
  else if (q1CitVal >= 1) s2_3 = 1;
  s2_3 = Math.min(7, s2_3);

  const s2_4 = Math.min(
    (safeData.bookPublications || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['title', ['publicationType', 'type']]) || !hasRowEvidence(r)) return sum;
      if ((r.publicationType || r.type || '').toLowerCase().includes('book')) return sum + 5;
      return sum + 2;
    }, 0),
    5
  );

  const s2_5 = Math.min(
    (safeData.conferencePapers || []).filter(
      (r) => isRowFullyFilled(r, ['paperTitle', ['proceedingName', 'conferenceName'], 'evidenceLink'])
    ).length * 1,
    4
  );
  
  // 2.6 Creative Scholarship and Professional Writing (Per writing = 2 | Max 6)
  const arch2_6_rows = (Array.isArray(safeData.creativeScholarship) && safeData.creativeScholarship.length > 0)
    ? safeData.creativeScholarship
    : (Array.isArray(safeData.researchCollaborations) ? safeData.researchCollaborations : []);
  const s2_6 = Math.min(
    arch2_6_rows.reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['title', 'evidenceLink'])) return sum;
      const t = String(r.type || r.category || '').toLowerCase();
      if (t.includes('international') || t.includes('3')) return sum + 3;
      if (t.includes('national') || t.includes('industry') || t.includes('2')) return sum + 2;
      return sum + 2;
    }, 0),
    6
  );

  const s2_7 = Math.min(
    (safeData.phdRegistered || []).filter(
      (r) => isRowFullyFilled(r, ['scholarName', 'researchArea', 'evidenceLink'])
    ).length * 1,
    5
  );
  const s2_8 = Math.min(
    (safeData.phdAwarded || []).filter(
      (r) => isRowFullyFilled(r, ['scholarName', 'researchArea', 'vivaDate', 'evidenceLink'])
    ).length * 3,
    6
  );

  // Section 3 (Patents & Architecture Innovation)
  const s3_1 = Math.min(
    (safeData.patentsPublished || []).filter(
      (r) => isRowFullyFilled(r, [['refNumber', 'patentRefNumber'], 'title']) && hasRowEvidence(r)
    ).length * 1,
    1
  );
  const s3_2 = Math.min(
    (safeData.patentsGranted || []).filter(
      (r) => isRowFullyFilled(r, [['refNumber', 'patentRefNumber'], 'title']) && hasRowEvidence(r)
    ).length * 3,
    3
  );
  const s3_3 = Math.min(
    (safeData.transferOfTechnology || []).filter(
      (r) => isRowFullyFilled(r, ['title', 'industryPartner']) && hasRowEvidence(r)
    ).length * 2,
    2
  );
  const s3_4 = Math.min(
    (safeData.prototypesDeveloped || []).filter(
      (r) => isRowFullyFilled(r, [['titleOfProduct', 'title']]) && hasRowEvidence(r)
    ).length * 1,
    3
  );
  const s3_5 = Math.min(
    (safeData.hackathonPrizes || []).filter(
      (r) => isRowFullyFilled(r, ['eventName', ['prize', 'achievement']]) && hasRowEvidence(r)
    ).length * 1,
    2
  );
  const s3_6 = Math.min(
    (safeData.designPatents || []).filter(
      (r) => isRowFullyFilled(r, [['refNumber', 'patentRefNumber', 'registrationNo'], 'title']) && hasRowEvidence(r)
    ).length * 2,
    4
  );

  // Section 4 (Sponsored Research & Consultancy - Official TSEDA Rubrics in Lakhs)
  const s4_1 = Math.min(
    (safeData.researchProjects || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['projectName', 'fundingAgency', ['sanctionedAmount', 'amount'], 'evidenceLink'])) return sum;
      let v = toNum(r.sanctionedAmount || r.amount);
      if (v >= 1000) v = v / 100000; // normalize if entered in raw Rupees (e.g. 500000 -> 5 Lakhs)
      if (v >= 20) return sum + 8;
      if (v >= 15) return sum + 5;
      if (v >= 10) return sum + 3;
      if (v >= 5) return sum + 2;
      if (v >= 1) return sum + 1;
      return sum;
    }, 0),
    8
  );

  const s4_2 = Math.min(
    (safeData.consultancyProjects || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, [['titleOfConsultancy', 'title'], ['clientDetails', 'organization'], ['amountGenerated', 'amount'], 'evidenceLink'])) return sum;
      let v = toNum(r.amountGenerated || r.amount);
      if (v >= 1000) v = v / 100000; // normalize if entered in raw Rupees (e.g. 300000 -> 3 Lakhs)
      if (v >= 5) return sum + 7;
      if (v >= 3) return sum + 5;
      if (v >= 1) return sum + 3;
      if (v > 0) return sum + 1;
      return sum;
    }, 0),
    7
  );

  // Section 5 (International Engagement & Architecture Collaborations)
  const s5_1 = Math.min(
    (safeData.internationalEngagement || []).filter(
      (r) => isRowFullyFilled(r, [['partnerInstitution', 'institution'], 'country']) && hasRowEvidence(r)
    ).length * 1,
    1
  );
  const s5_2 = Math.min(
    (safeData.visitingPositions || []).reduce((sum, r) => {
      if (!hasRowEvidence(r)) return sum;
      let dur = toNum(r.durationDays || r.duration);
      if (!dur && r.fromDate && r.toDate) {
        dur = toNum(calculateInclusiveDays(r.fromDate, r.toDate));
      }
      if (dur >= 30) return sum + 4;
      if (dur >= 15) return sum + 3;
      if (dur >= 7) return sum + 2;
      return sum;
    }, 0),
    4
  );
  const s5_3 = Math.min(
    (safeData.foreignFaculty || []).filter(
      (r) => isRowFullyFilled(r, ['name', 'institution']) && hasRowEvidence(r)
    ).length * 1,
    1
  );
  const s5_4 = Math.min(
    (safeData.reputationSurvey || []).filter(
      (r) => isRowFullyFilled(r, ['surveyName']) &&
        hasRowEvidence(r) &&
        (!r.submitted && !r.evidenceSubmitted ? true : (r.submitted || r.evidenceSubmitted || '').toLowerCase() === 'yes')
    ).length * 1,
    1
  );
  const s5_5 = Math.min(
    (safeData.nirfSurvey || []).filter(
      (r) => isRowFullyFilled(r, ['nominationDetails']) &&
        hasRowEvidence(r) &&
        (!r.submitted && !r.evidenceSubmitted ? true : (r.submitted || r.evidenceSubmitted || '').toLowerCase() === 'yes')
    ).length * 1,
    1
  );
  const s5_6 = Math.min(
    (safeData.internationalDesignStudios || safeData.internationalDesignStudio || []).filter(
      (r) => isRowFullyFilled(r, [['institution', 'partner', 'partnerInstitution']]) && hasRowEvidence(r)
    ).length * 2,
    4
  );

  // Section 6 (FDP & Professional Activities)
  const s6_1 = Math.min(
    (safeData.fdpAttended || []).filter((r) => {
      if (!isRowFullyFilled(r, ['programName', 'organizer', 'evidenceLink'])) return false;
      const dur = toNum(r.duration || (r.dateRange && r.endDate ? calculateInclusiveDays(r.dateRange, r.endDate) : 0));
      return dur >= 5;
    }).length * 2,
    3
  );
  const s6_2 = Math.min(
    (safeData.programsOrganized || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['programName', ['days', 'numberOfDays'], 'role', 'evidenceLink'])) return sum;
      const d = toNum(r.numberOfDays || r.days || (r.dateRange && r.endDate ? calculateInclusiveDays(r.dateRange, r.endDate) : 0));
      if (d >= 5) return sum + 2;
      if (d >= 2) return sum + 1;
      return sum;
    }, 0),
    4
  );
  const s6_3 = Math.min(
    (safeData.resourcePerson || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['eventName', 'level', 'topic', 'evidenceLink'])) return sum;
      if ((r.level || '').toLowerCase() === 'international') return sum + 2;
      return sum + 1;
    }, 0),
    4
  );
  const s6_4 = Math.min(
    (safeData.professionalMembership || []).filter(
      (r) => isRowFullyFilled(r, ['societyName', 'membershipType', 'evidenceLink']) &&
        (!r.status ? true : (r.status || '').toLowerCase() === 'active')
    ).length * 1,
    1
  );
  const s6_5 = Math.min(
    (safeData.editorialBoard || []).filter(
      (r) => isRowFullyFilled(r, ['bodyName', 'position', 'evidenceLink'])
    ).length > 0 ? 2 : 0,
    2
  );
  const s6_6 = Math.min(
    (safeData.moocDeveloped || []).filter(
      (r) => isRowFullyFilled(r, ['courseName', 'weeks', 'evidenceLink'])
    ).length * 3,
    6
  );

  // Section 7 (Industry Interaction & Internship - Arch Rubrics)
  const s7_1 = Math.min(
    (safeData.partialDelivery || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['courseDetails', 'mode', ['industryName', 'expertName'], ['duration', 'hoursDelivered'], 'evidenceLink'])) return sum;
      const h = parseFloat(r.duration || r.hoursDelivered || 0);
      if (h >= 6) return sum + 4;
      if (h >= 3) return sum + 2;
      if (h >= 1) return sum + 1;
      return sum + 1;
    }, 0),
    4
  );
  const s7_2 = Math.min(
    (safeData.industrialVisits || []).filter(
      (r) => isRowFullyFilled(r, ['visitDetails', ['industry', 'industryName'], 'studentsCount', 'evidenceLink'])
    ).length * 1,
    2
  );
  const s7_3 = Math.min(
    (safeData.facultyInternships || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['industryName', ['duration', 'durationDays'], 'purpose', 'evidenceLink'])) return sum;
      const d = toNum(r.durationDays || r.duration);
      if (d >= 10) return sum + 3;
      if (d >= 5) return sum + 2;
      if (d >= 2) return sum + 1;
      return sum + 1;
    }, 0),
    3
  );
  const s7_4 = Math.min(
    (safeData.employerEngagement || []).filter(
      (r) => isRowFullyFilled(r, ['activityName', ['employerInvolved', 'involvedParty'], 'evidenceLink'])
    ).length * 1,
    1
  );

  // Section 8 (Student Development Activities & Exhibitions)
  const s8_1 = Math.min(
    (safeData.projectPublications || []).filter(
      (r) => isRowFullyFilled(r, ['title', ['students', 'studentNames'], 'evidenceLink'])
    ).length * 1,
    1
  );
  const s8_2 = Math.min(
    (safeData.hackathonMentoring || []).filter(
      (r) => isRowFullyFilled(r, ['eventName', ['students', 'studentsMentored'], 'outcome', 'evidenceLink'])
    ).length * 1,
    2
  );
  const s8_3 = Math.min(
    (safeData.startupSupport || []).filter(
      (r) => isRowFullyFilled(r, ['startupName', 'role', 'duration', 'evidenceLink'])
    ).length > 0 ? 1 : 0,
    1
  );
  const s8_4 = Math.min(
    (safeData.studentExhibitions || []).filter(
      (r) => isRowFullyFilled(r, ['title', 'venue', 'evidenceLink'])
    ).length * 1,
    1
  );

  // Section 9 (Institutional Contribution)
  const s9_1 = Math.min(
    (safeData.deptActivities || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['description', 'type', 'role', 'approval', 'evidenceLink'])) return sum;
      const typeStr = String(r.type || r.activityType || '').toLowerCase();
      const descStr = String(r.activityDescription || r.description || '').toLowerCase();
      if (typeStr.includes('dlc') || descStr.includes('dlc')) return sum + 5;
      return sum + 2;
    }, 0),
    10
  );
  const s9_2 = Math.min(
    (safeData.collegeActivities || []).reduce((sum, r) => {
      if (!isRowFullyFilled(r, ['description', ['category', 'description'], 'role', 'approval', 'evidenceLink'])) return sum;
      const cat = (r.category || r.description || '').toLowerCase();
      if (cat.includes('dy.warden') || cat.includes('dy. warden') || cat.includes('deputy warden') || cat.includes('women chief coordinator') || cat.includes('chief coordinator') || cat.includes('clc') || cat.includes('alumni') || cat.includes('5s')) return sum + 7;
      if (cat.includes('associate dean') || cat.includes('dy.registrar') || cat.includes('dy. registrar') || cat.includes('deputy registrar') || cat.includes('dy.coe') || cat.includes('dy. coe') || cat.includes('deputy coe') || cat.includes('warden')) return sum + 10;
      if (cat.includes('internal review') || cat.includes('iqac')) return sum + 5;
      if (cat.includes('committee member') || cat.includes('college level') || cat.includes('others') || cat === 'other') return sum + 3;
      return sum + 3;
    }, 0),
    10
  );
  const s9_3 = Math.min(
    (safeData.adminResponsibilities || []).filter(
      (r) => isRowFullyFilled(r, ['role', ['evidenceLink', 'appointmentLink']])
    ).length > 0 ? 20 : 0,
    20
  );

  return {
    '1.1': s1_1, '1.2': s1_2, '1.3': s1_3, '1.4': s1_4, '1.5.1': s1_5_1, '1.5.2': s1_5_2, '1.6': s1_6, '1.7': s1_7, '1.8': s1_8, '1.9': s1_9, '1.10': s1_10, '1.11': s1_11,
    '2.1': s2_1, '2.2': s2_2, '2.3': s2_3, '2.4': s2_4, '2.5': s2_5, '2.6': s2_6, '2.7': s2_7, '2.8': s2_8,
    '3.1': s3_1, '3.2': s3_2, '3.3': s3_3, '3.4': s3_4, '3.5': s3_5, '3.6': s3_6,
    '4.1': s4_1, '4.2': s4_2,
    '5.1': s5_1, '5.2': s5_2, '5.3': s5_3, '5.4': s5_4, '5.5': s5_5, '5.6': s5_6,
    '6.1': s6_1, '6.2': s6_2, '6.3': s6_3, '6.4': s6_4, '6.5': s6_5, '6.6': s6_6,
    '7.1': s7_1, '7.2': s7_2, '7.3': s7_3, '7.4': s7_4,
    '8.1': s8_1, '8.2': s8_2, '8.3': s8_3, '8.4': s8_4,
    '9.1': s9_1, '9.2': s9_2, '9.3': s9_3,
  };
}

export function computeEffectiveScores(sectionData = {}, hodSubsectionScores = {}, department = '', options = {}) {
  const deptStr = String(department || sectionData?.department || sectionData?.dept || '').toUpperCase().trim();
  const hasArchData = Boolean(
    (Array.isArray(sectionData?.internationalDesignStudio) && sectionData.internationalDesignStudio.length > 0) ||
    (Array.isArray(sectionData?.internationalDesignStudios) && sectionData.internationalDesignStudios.length > 0) ||
    (Array.isArray(sectionData?.creativeScholarship) && sectionData.creativeScholarship.length > 0) ||
    (Array.isArray(sectionData?.studioPedagogy) && sectionData.studioPedagogy.length > 0) ||
    (Array.isArray(sectionData?.studioTeaching) && sectionData.studioTeaching.length > 0) ||
    (Array.isArray(sectionData?.designPatents) && sectionData.designPatents.length > 0) ||
    (Array.isArray(sectionData?.innovativePedagogy) && sectionData.innovativePedagogy.length > 0)
  );
  const isArch = deptStr === 'ARCH' || deptStr === 'ARCHITECTURE' || deptStr === 'TSEDA' || deptStr === 'B.ARCH' || deptStr.includes('ARCH') || deptStr.includes('TSEDA') || hasArchData;
  const autoMap = isArch ? computeAutomatedScoresArch(sectionData, options) : computeAutomatedScores(sectionData, options);
  const maxRubricsMap = isArch ? SUBSECTION_MAX_MARKS_ARCH : SUBSECTION_MAX_MARKS;
  const hodMap = hodSubsectionScores || {};
  const effectiveMap = {};
  let hasAdjustments = false;

  Object.keys(maxRubricsMap).forEach((key) => {
    const max = maxRubricsMap[key];
    const autoVal = autoMap[key] || 0;
    const hodValRaw = hodMap[key];

    if (hodValRaw !== undefined && hodValRaw !== null && String(hodValRaw).trim() !== '') {
      const parsed = Math.max(0, Math.min(Number(hodValRaw), max));
      effectiveMap[key] = parsed;
      if (parsed !== autoVal) {
        hasAdjustments = true;
      }
    } else {
      effectiveMap[key] = autoVal;
    }
  });

  const sec1Keys = isArch 
    ? ['1.1', '1.2', '1.3', '1.4', '1.5.1', '1.5.2', '1.6', '1.7', '1.8', '1.9', '1.10', '1.11']
    : ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8', '1.9', '1.10', '1.11'];

  const sec3Keys = isArch
    ? ['3.1', '3.2', '3.3', '3.4', '3.5', '3.6']
    : ['3.1', '3.2', '3.3', '3.4', '3.5'];

  const sec5Keys = isArch
    ? ['5.1', '5.2', '5.3', '5.4', '5.5', '5.6']
    : ['5.1', '5.2', '5.3', '5.4', '5.5'];

  const sec8Keys = isArch
    ? ['8.1', '8.2', '8.3', '8.4']
    : ['8.1', '8.2', '8.3'];

  const section1Total = Math.min(
    SECTION_MAX_MARKS.section1,
    sec1Keys.reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section2Total = Math.min(
    SECTION_MAX_MARKS.section2,
    ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '2.8'].reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section3Total = Math.min(
    SECTION_MAX_MARKS.section3,
    sec3Keys.reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section4Total = Math.min(
    SECTION_MAX_MARKS.section4,
    ['4.1', '4.2'].reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section5Total = Math.min(
    SECTION_MAX_MARKS.section5,
    sec5Keys.reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section6Total = Math.min(
    SECTION_MAX_MARKS.section6,
    ['6.1', '6.2', '6.3', '6.4', '6.5', '6.6'].reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section7Total = Math.min(
    SECTION_MAX_MARKS.section7,
    ['7.1', '7.2', '7.3', '7.4'].reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section8Total = Math.min(
    SECTION_MAX_MARKS.section8,
    sec8Keys.reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const section9Total = Math.min(
    SECTION_MAX_MARKS.section9,
    ['9.1', '9.2', '9.3'].reduce((s, k) => s + (effectiveMap[k] || 0), 0)
  );

  const grandTotal = Math.min(
    SECTION_MAX_MARKS.grandTotal,
    section1Total + section2Total + section3Total + section4Total + section5Total + section6Total + section7Total + section8Total + section9Total
  );

  const autoS1 = Math.min(SECTION_MAX_MARKS.section1, sec1Keys.reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS2 = Math.min(SECTION_MAX_MARKS.section2, ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '2.8'].reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS3 = Math.min(SECTION_MAX_MARKS.section3, sec3Keys.reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS4 = Math.min(SECTION_MAX_MARKS.section4, ['4.1', '4.2'].reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS5 = Math.min(SECTION_MAX_MARKS.section5, sec5Keys.reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS6 = Math.min(SECTION_MAX_MARKS.section6, ['6.1', '6.2', '6.3', '6.4', '6.5', '6.6'].reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS7 = Math.min(SECTION_MAX_MARKS.section7, ['7.1', '7.2', '7.3', '7.4'].reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS8 = Math.min(SECTION_MAX_MARKS.section8, sec8Keys.reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoS9 = Math.min(SECTION_MAX_MARKS.section9, ['9.1', '9.2', '9.3'].reduce((s, k) => s + (autoMap[k] || 0), 0));
  const autoGrandTotal = Math.min(SECTION_MAX_MARKS.grandTotal, autoS1 + autoS2 + autoS3 + autoS4 + autoS5 + autoS6 + autoS7 + autoS8 + autoS9);

  return {
    autoMap,
    effectiveMap,
    section1Total,
    section2Total,
    section3Total,
    section4Total,
    section5Total,
    section6Total,
    section7Total,
    section8Total,
    section9Total,
    grandTotal,
    autoGrandTotal,
    hasAdjustments,
    isArch,
    total: section1Total,
    coursesHandled: effectiveMap['1.1'],
    courseFile: effectiveMap['1.2'],
    coursesDesigned: effectiveMap['1.3'],
    valueAdded: effectiveMap['1.4'],
    innovativeMethods: effectiveMap['1.5'] || effectiveMap['1.5.1'],
    academicCollaborations: effectiveMap['1.6'],
    mentoring: effectiveMap['1.7'],
    certifications: effectiveMap['1.8'],
    studentFeedback: effectiveMap['1.9'],
    resultAnalysis: effectiveMap['1.10'],
    coAttainment: effectiveMap['1.11'],

    sub1_1: effectiveMap['1.1'] || 0,
    sub1_2: effectiveMap['1.2'] || 0,
    sub1_3: effectiveMap['1.3'] || 0,
    sub1_4: effectiveMap['1.4'] || 0,
    sub1_5: effectiveMap['1.5'] || effectiveMap['1.5.1'] || 0,
    sub1_5_1: effectiveMap['1.5.1'] || effectiveMap['1.5'] || 0,
    sub1_5_2: effectiveMap['1.5.2'] || 0,
    sub1_6: effectiveMap['1.6'] || 0,
    sub1_7: effectiveMap['1.7'] || 0,
    sub1_8: effectiveMap['1.8'] || 0,
    sub1_9: effectiveMap['1.9'] || 0,
    sub1_10: effectiveMap['1.10'] || 0,
    sub1_11: effectiveMap['1.11'] || 0,

    sub2_1: effectiveMap['2.1'] || 0,
    sub2_2: effectiveMap['2.2'] || 0,
    sub2_3: effectiveMap['2.3'] || 0,
    sub2_4: effectiveMap['2.4'] || 0,
    sub2_5: effectiveMap['2.5'] || 0,
    sub2_6: effectiveMap['2.6'] || 0,
    sub2_7: effectiveMap['2.7'] || 0,
    sub2_8: effectiveMap['2.8'] || 0,

    sub3_1: effectiveMap['3.1'] || 0,
    sub3_2: effectiveMap['3.2'] || 0,
    sub3_3: effectiveMap['3.3'] || 0,
    sub3_4: effectiveMap['3.4'] || 0,
    sub3_5: effectiveMap['3.5'] || 0,
    sub3_6: effectiveMap['3.6'] || 0,

    sub4_1: effectiveMap['4.1'] || 0,
    sub4_2: effectiveMap['4.2'] || 0,

    sub5_1: effectiveMap['5.1'] || 0,
    sub5_2: effectiveMap['5.2'] || 0,
    sub5_3: effectiveMap['5.3'] || 0,
    sub5_4: effectiveMap['5.4'] || 0,
    sub5_5: effectiveMap['5.5'] || 0,
    sub5_6: effectiveMap['5.6'] || 0,

    sub6_1: effectiveMap['6.1'] || 0,
    sub6_2: effectiveMap['6.2'] || 0,
    sub6_3: effectiveMap['6.3'] || 0,
    sub6_4: effectiveMap['6.4'] || 0,
    sub6_5: effectiveMap['6.5'] || 0,
    sub6_6: effectiveMap['6.6'] || 0,

    sub7_1: effectiveMap['7.1'] || 0,
    sub7_2: effectiveMap['7.2'] || 0,
    sub7_3: effectiveMap['7.3'] || 0,
    sub7_4: effectiveMap['7.4'] || 0,

    sub8_1: effectiveMap['8.1'] || 0,
    sub8_2: effectiveMap['8.2'] || 0,
    sub8_3: effectiveMap['8.3'] || 0,
    sub8_4: effectiveMap['8.4'] || 0,

    sub9_1: effectiveMap['9.1'] || 0,
    sub9_2: effectiveMap['9.2'] || 0,
    sub9_3: effectiveMap['9.3'] || 0,
  };
}
