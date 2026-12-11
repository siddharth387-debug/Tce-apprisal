/**
 * Shared Grant-in-Aid (Aided) faculty identification and non-marking form descriptions.
 * Used across both the React client and Node/Express backend without touching scoringEngine.js.
 */

export function normalizeEmailForAidedCheck(email) {
  return String(email || '')
    .toLowerCase()
    .trim()
    .replace(/\[underscore\]/gi, '_');
}

export function isOfficialRoleAccountEmail(email) {
  const norm = normalizeEmailForAidedCheck(email);
  if (!norm) return false;
  return (
    /^hod[a-z]{2,6}@tce\.edu$/i.test(norm) ||
    norm === 'principal@tce.edu' ||
    norm === 'registrar@tce.edu' ||
    norm === 'iqac@tce.edu' ||
    norm === 'headiqac@tce.edu' ||
    norm === 'tcetestingmail@gmail.com'
  );
}

/**
 * Authoritative set of all 54 Grant-in-Aid (Aided) faculty personal emails and verified aliases
 * across CIVIL, MECH, EEE, ECE, CSE, MCA, MATH, PHY, and CHEM.
 * Generic institutional role accounts (hod*@tce.edu, principal@tce.edu, etc.) are intentionally excluded.
 */
export const KNOWN_AIDED_EMAIL_SET = new Set([
  // CIVIL (10)
  'samciv@tce.edu',
  'nagan_civil@tce.edu', 'snciv@tce.edu',
  'gcciv@tce.edu',
  'mrciv@tce.edu',
  'tbciv@tce.edu',
  'mcsciv@tce.edu',
  'dbciv@tce.edu',
  'rpdciv@tce.edu', 'rpciv@tce.edu',
  'schandran@tce.edu', 'scciv@tce.edu',
  'jith@tce.edu', 'rikciv@tce.edu',

  // MECH (10)
  'pmmech@tce.edu',
  'kpal@tce.edu', 'plkpmech@tce.edu',
  'avamech@tce.edu',
  'cpmech@tce.edu',
  'skarthikeyanlme@tce.edu', 'skrmech@tce.edu',
  'mlmmech@tce.edu',
  'bkmech@tce.edu',
  'govardhanans@tce.edu', 'msgmech@tce.edu', 'govardhanans07@gmail.com',
  'rssmech@tce.edu',
  'msjmech@tce.edu',

  // EEE (13)
  'laktce@tce.edu',
  'sbeee@tce.edu',
  'r_rajanprakash@tce.edu', 'rrpeee@tce.edu',
  'kseee@tce.edu',
  'mseee@tce.edu',
  'pveee@tce.edu',
  'vskeee@tce.edu',
  'vseee@tce.edu',
  'mgeee@tce.edu',
  'nsveee@tce.edu',
  'ckbeee@tce.edu',
  'ljseee@tce.edu',
  'dnjayakumar@tce.edu', 'dnjeee@tce.edu', 'dnjeyakumar@gmail.com',

  // ECE (6)
  'rajaram_siva@tce.edu', 'srrece@tce.edu',
  'smmroomi@tce.edu', 'smmrece@tce.edu',
  'naveenmegaa@tce.edu', 'bmece@tce.edu',
  'alaguraja@tce.edu', 'raaece@tce.edu',
  'murugavalli@tce.edu', 'emece@tce.edu',
  'msnece@tce.edu',

  // CSE (4)
  'shalinie@tce.edu', 'smscse@tce.edu',
  'mskcse@tce.edu',
  'kskcse@tce.edu',
  'bscse@tce.edu',

  // MCA (2)
  'pccse@tce.edu', 'pchitracse@tce.edu',
  'svlcse@tce.edu',

  // MATH (4)
  'anithavalli@tce.edu', 'aaamat@tce.edu',
  'bvkmat@tce.edu',
  'kumarstays@tce.edu', 'cssmat@tce.edu',
  'suriyaprabha@tce.edu', 'spmat@tce.edu',

  // PHY (2)
  'manickam-mahendran@tce.edu', 'mmphy@tce.edu',
  'akphy@tce.edu',

  // CHEM (3)
  'velkannan@tce.edu', 'vvchem@tce.edu',
  'drssilango@tce.edu', 'sschem@tce.edu',
  'mvchem@tce.edu', 'mvmchem@tce.edu',
]);

export function isAidedFacultyEmail(email) {
  const norm = normalizeEmailForAidedCheck(email);
  if (!norm || isOfficialRoleAccountEmail(norm)) return false;
  return KNOWN_AIDED_EMAIL_SET.has(norm);
}

export function isAidedFacultyRecord(recordOrUser) {
  if (!recordOrUser || typeof recordOrUser !== 'object') return false;
  if (isOfficialRoleAccountEmail(recordOrUser.email) || isOfficialRoleAccountEmail(recordOrUser.facultyEmail)) {
    return false;
  }
  if (
    Boolean(
      recordOrUser.isAided ||
      recordOrUser.isAidedSubmission ||
      recordOrUser.isAidedFaculty ||
      String(recordOrUser.facultyCategory || '').toLowerCase() === 'aided'
    )
  ) {
    return true;
  }
  const candidateEmails = [
    recordOrUser.email,
    recordOrUser.facultyEmail,
    recordOrUser.personalEmail,
    ...(Array.isArray(recordOrUser.alternateEmails) ? recordOrUser.alternateEmails : []),
  ];
  return candidateEmails.some((em) => isAidedFacultyEmail(em));
}

/**
 * Returns true when an appraisal object represents a Draft or unstarted record.
 */
export function isDraftAppraisal(record) {
  if (!record || typeof record !== 'object') return true;
  if (Boolean(record.isDraft) || Boolean(record.isDraftPresenceOnly)) return true;
  const status = String(record.appraisalStatus || '').toUpperCase().trim();
  if (status === 'DRAFT' || status === 'NOT SUBMITTED') return true;
  if (!status) {
    if (record.isSubmitted === true || Boolean(record.submittedAt)) return false;
    return true;
  }
  return false;
}

/**
 * Per-appraisal markability check:
 * - Once `nonMarkable` boolean is persisted on an appraisal, it is the sole authoritative truth.
 * - Non-draft appraisals missing `nonMarkable` default to markable (false) to preserve pre-fix submissions.
 * - Unsubmitted drafts / unstarted workspaces follow the faculty member's current aided status.
 */
export function isNonMarkableAppraisal(record, fallbackUser = null) {
  if (record && typeof record === 'object' && typeof record.nonMarkable === 'boolean') {
    return record.nonMarkable;
  }

  if (record && typeof record === 'object' && !isDraftAppraisal(record)) {
    return false;
  }

  if (fallbackUser && isAidedFacultyRecord(fallbackUser)) {
    return true;
  }
  if (record && typeof record === 'object') {
    return isAidedFacultyRecord(record);
  }
  return false;
}

export const AIDED_SECTION_SUBTITLES = {
  I: 'Enter courses handled, course files, design, collaborations, mentoring, feedback, results & CO attainment details',
  II: 'Jan-Dec Calendar Year • Enter journal papers, citations, books, conferences, collaborations & PhD scholars',
  III: 'Enter patents published/granted, technology transfers, prototypes & prize-winning hackathons',
  IV: 'Enter sponsored research projects and consultancy work details with supporting documents',
  V: 'Enter international engagements, visiting positions, hosted faculty/students & survey nominations',
  VI: 'Enter FDPs attended/organized, keynote talks, memberships, editorial roles & MOOCs developed',
  VII: 'Enter industry expert lectures, industrial visits, faculty internships & employer/alumni activities',
  VIII: 'Enter student project publications, hackathon mentoring & startup/incubation support details',
  IX: 'Enter department-level, college-level, and administrative responsibilities held during the year',
};

export const AIDED_SUBSECTION_DESCRIPTIONS = {
  '1.1': 'Enter course code, section, course name, type (Theory / Lab / Integrated), semester, and supporting document link for courses handled.',
  '1.2': 'Enter course code, section, course name, course file compliance status (Full / Partial), and supporting document link.',
  '1.3': 'Enter course code, course name, curriculum/course design details, and supporting document link.',
  '1.4': 'Enter value-added / bridge / skill course name, particulars, student count, and supporting document link.',
  '1.5': 'Enter course code, section, innovative teaching method employed, semester, and supporting document link.',
  '1.5.1': 'Enter course code, section, innovative teaching pedagogy or fieldwork method employed, semester, and supporting document link.',
  '1.5.2': 'Enter studio-based teaching or design education activity name, batch/semester, pedagogical outcomes, and supporting document link.',
  '1.6': 'Enter partner organization, nature of academic collaboration, semester, and supporting document link.',
  '1.6_ARCH': 'Enter educational tour or case study visit type, location/monuments visited, batch/semester, and supporting document link.',
  '1.7': 'Enter number of mentees guided, mentoring batch, key mentoring activities/description, and supporting document link.',
  '1.8': 'Enter NPTEL / SWAYAM / online certification course name, platform, certification type/grade, and certificate link.',
  '1.9': 'Enter course name/code, student feedback percentage received, and supporting document link.',
  '1.10': 'Enter course code, section, course name, end-semester student pass percentage, and result analysis proof link.',
  '1.11': 'Enter course code, section, course name, Course Outcome (CO) attainment percentage, and OBE proof link.',
  '2.1': 'Enter SCI / Scopus indexed journal paper title, journal name, tier (Q1 / Q2 / Q3), and proof link. Note: Give the first page as proof.',
  '2.2': 'Enter total citations count received over the last 3 years and supporting document link (Scopus / Web of Science profile).',
  '2.3': 'Enter total Q1 citations count and supporting document link.',
  '2.4': 'Enter published book / book chapter / edited volume title, publication type (Book Author / Chapter / Editor), and proof link.',
  '2.5': 'Enter conference paper title, conference / proceeding name, and supporting document link.',
  '2.6': 'Enter research collaboration title, partner institution/industry, collaboration type (International / National / Industry), NIRF/QS ranking, and proof link.',
  '2.6_ARCH': 'Enter creative scholarship / architectural essay or heritage documentation title, magazine/publisher, category, and proof link.',
  '2.7': 'Enter active registered PhD scholar name, research area/title, semester, and registration notification / proof link.',
  '2.8': 'Enter awarded PhD scholar name, research area/title, viva date, and viva circular link.',
  '3.1': 'Enter patent application/reference number, category, title, inventors, publication date, and proof link (Only Utility Patent).',
  '3.2': 'Enter patent grant/registration number, category, title, inventors, grant date, and proof link (Only Utility Patent).',
  '3.3': 'Enter Transfer of Technology (ToT) title, industry partner, amount (Rs.), and supporting agreement/proof link.',
  '3.4': 'Enter prototype/product title developed with students, students involved, development date, and supporting document link.',
  '3.5': 'Enter prize-winning hackathon/event name, students mentored, prize/achievement, award date, and proof link (Prize Winning Only).',
  '3.6': 'Enter registered design / design patent application number, title, grant date, status, and supporting document link.',
  '4.1': 'Enter sponsored research project name, funding agency, period, sanctioned amount (Rs.), role (PI / Co-PI), status, and proof link. Note: Sanction letter to be uploaded.',
  '4.2': 'Enter consultancy project title, client details, period, amount generated (Rs.), faculty involved, and supporting document link.',
  '5.1': 'Enter partner institution, country, nature of international collaboration/MoU, dates, and supporting document link.',
  '5.2': 'Enter host foreign institution, country, from/to dates, duration (days), and supporting document link.',
  '5.3': 'Enter hosted/engaged foreign faculty or student name, institution/country, engagement type, date/period, and proof link.',
  '5.4': 'Enter QS / THE reputation survey name, contribution details, submission date, and supporting document link.',
  '5.5': 'Enter NIRF survey nomination details, date, and supporting document link.',
  '5.6': 'Enter international design studio or workshop partner institution, nature, country, period, and supporting document link.',
  '6.1': 'Enter FDP / STTP / workshop attended program name, organizer, start/end dates, duration (minimum 5 days total if entered), and certificate link.',
  '6.2': 'Enter program organized name, start/end dates, days, role, participant count, and supporting document link.',
  '6.3': 'Enter event name, level (International / National), talk topic, venue/host institution, session date, and proof link.',
  '6.4': 'Enter professional society name, membership type/grade, from/till dates, and supporting document link.',
  '6.5': 'Enter journal / professional body name, position held, period, and supporting document link.',
  '6.6': 'Enter TCE MOOC course code & name, duration (weeks/credits), modules, internal/external student counts, and platform/proof link.',
  '7.1': 'Enter course code & name, delivery mode (Online / Offline), industry name, expert details, duration (hours), lecture date, and proof link.',
  '7.2': 'Enter industrial visit details, industry/organization name, number of students, visit date, and supporting document link.',
  '7.3': 'Enter industry name, internship duration (days), purpose/outcomes, and supporting document link.',
  '7.4': 'Enter employer / alumni engagement activity name, involved party, engagement date, and supporting document link.',
  '8.1': 'Enter student project publication title, student names, journal/conference details, DOI, publisher, date, and proof link.',
  '8.2': 'Enter hackathon/competition event name, students mentored, outcome, event date, and supporting document link.',
  '8.3': 'Enter startup / incubation / tech-club activity name, faculty role, duration, and supporting document link.',
  '8.4': 'Enter student exhibition or competition mentored event name, students, outcome, date, and supporting document link.',
  '9.1': 'Enter department-level activity description, type (DLCs and File Maintenance / Dept. Activity & File Maintenance), role, HoD approval, and proof link.',
  '9.2': 'Enter college-level activity description, category (Committee Members / Internal Review Committee / CLCs / Dy.Warden / Chief Coordinator / Associate Deans / Dy.Registrar / Dy.CoE / Warden / etc.), role, approval, and proof link.',
  '9.3': 'Enter administrative responsibility held (Registrar / Dean / CoE / Head IQAC / HoD / Warden) and supporting appointment/proof link.',
};

export function getAidedSubsectionDescription(subKey, isArch = false) {
  if (!subKey) return '';
  if (isArch && AIDED_SUBSECTION_DESCRIPTIONS[`${subKey}_ARCH`]) {
    return AIDED_SUBSECTION_DESCRIPTIONS[`${subKey}_ARCH`];
  }
  return AIDED_SUBSECTION_DESCRIPTIONS[subKey] || '';
}
