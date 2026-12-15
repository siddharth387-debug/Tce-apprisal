import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { isOfficialRoleAccountEmail } from '../../src/aidedFaculty.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root or server directory without overriding already-set env vars
for (const envPath of [
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../.env'),
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
    break;
  }
}

function printHelp() {
  console.log(`
Usage:
  node server/scripts/revertToDraft.js --email <faculty-email> --year <academic-year> [--dry-run] [--help]

Options:
  --email <email>   Faculty primary or alternate email address (required)
  --year <year>     Academic year / timeline, e.g. 2025-2026 (required)
  --dry-run         Preview matched record and exact changes without writing to MongoDB
  --help, -h        Show this help message

Examples:
  node server/scripts/revertToDraft.js --email pveee@tce.edu --year 2025-2026 --dry-run
  node server/scripts/revertToDraft.js --email pveee@tce.edu --year 2025-2026
`.trim());
}

function parseArgs(argv) {
  const opts = {
    email: '',
    year: '',
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--email') {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error('Missing value for --email');
      }
      opts.email = val.trim().toLowerCase();
      i++;
    } else if (arg.startsWith('--email=')) {
      opts.email = arg.slice('--email='.length).trim().toLowerCase();
    } else if (arg === '--year') {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error('Missing value for --year');
      }
      opts.year = val.trim();
      i++;
    } else if (arg.startsWith('--year=')) {
      opts.year = arg.slice('--year='.length).trim();
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function summarizeRecord(doc) {
  const sectionKeys = [
    'section1Data',
    'section2Data',
    'section3Data',
    'section4Data',
    'section5Data',
    'section6Data',
    'section7Data',
    'section8Data',
    'section9Data',
  ];
  const populatedSections = sectionKeys.filter((k) => {
    const sec = doc[k];
    if (!sec || typeof sec !== 'object') return false;
    return Object.values(sec).some((v) =>
      Array.isArray(v) ? v.length > 0 : (v && typeof v === 'object' ? Object.values(v).some(Boolean) : Boolean(v))
    );
  });

  return {
    id: String(doc._id),
    facultyName: doc.facultyName || doc.name || '—',
    email: doc.email || '—',
    facultyEmail: doc.facultyEmail || '—',
    department: doc.department || '—',
    timeline: doc.timeline || '—',
    appraisalStatus: doc.appraisalStatus ?? null,
    isDraft: doc.isDraft ?? null,
    isSubmitted: doc.isSubmitted ?? null,
    submittedAt: doc.submittedAt ?? null,
    isLocked: doc.isLocked ?? null,
    nonMarkable: doc.nonMarkable ?? null,
    isAidedSubmission: doc.isAidedSubmission ?? null,
    hodEvaluatedBy: doc.hodEvaluatedBy ?? '',
    hodEvaluatedAt: doc.hodEvaluatedAt ?? null,
    hodRemarks: doc.hodRemarks ?? '',
    iqacStatus: doc.iqacStatus ?? null,
    iqacEvaluatedBy: doc.iqacEvaluatedBy ?? '',
    iqacEvaluatedAt: doc.iqacEvaluatedAt ?? null,
    iqacAuditRemarks: doc.iqacAuditRemarks ?? '',
    principalApprovalStatus: doc.principalApprovalStatus ?? null,
    principalEndorsedAt: doc.principalEndorsedAt ?? null,
    principalRemarks: doc.principalRemarks ?? '',
    convertedScore: doc.convertedScore ?? null,
    systemScore: doc.systemScore ?? null,
    populatedSectionsCount: populatedSections.length,
    updatedAt: doc.updatedAt ?? null,
  };
}

async function resolveCandidateEmails(facultyCol, inputEmail) {
  const cleanInput = String(inputEmail || '').toLowerCase().trim();
  const inputIsOfficial = isOfficialRoleAccountEmail(cleanInput);
  const inputRegex = new RegExp(`^${escapeRegex(cleanInput)}$`, 'i');

  const facultyDocs = await facultyCol
    .find(
      {
        $or: [
          { email: inputRegex },
          { personalEmail: inputRegex },
          { alternateEmails: inputRegex },
        ],
      },
      {
        projection: {
          name: 1,
          email: 1,
          personalEmail: 1,
          alternateEmails: 1,
          department: 1,
        },
      }
    )
    .toArray();

  const emailSet = new Set([cleanInput]);
  for (const doc of facultyDocs) {
    const rawCandidates = [
      doc.email,
      doc.personalEmail,
      ...(Array.isArray(doc.alternateEmails) ? doc.alternateEmails : []),
    ];
    for (const candidate of rawCandidates) {
      const clean = String(candidate || '').toLowerCase().trim();
      if (!clean) continue;
      if (!inputIsOfficial && isOfficialRoleAccountEmail(clean)) continue;
      emailSet.add(clean);
    }
  }

  return {
    candidateEmails: Array.from(emailSet),
    matchedFacultyDocs: facultyDocs,
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`❌ Argument error: ${err.message}\n`);
    printHelp();
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    return;
  }

  if (!opts.email || !opts.year) {
    console.error('❌ Both --email and --year are required.\n');
    printHelp();
    process.exit(1);
  }

  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    console.error('❌ Missing MONGO_URI environment variable.');
    process.exit(1);
  }

  try {
    console.log(`🔍 Mode: ${opts.dryRun ? 'DRY RUN (no database writes will occur)' : 'REAL RUN (will update 1 record)'}`);
    console.log('⏳ Connecting to MongoDB...');
    await mongoose.connect(mongoUri);
    console.log('✓ Connected to MongoDB cluster.');

    const facultyCol = mongoose.connection.db.collection('facultymembers');
    const appraisalsCol = mongoose.connection.db.collection('appraisals');

    const { candidateEmails, matchedFacultyDocs } = await resolveCandidateEmails(facultyCol, opts.email);
    console.log(`🔎 Resolved lookup email(s): ${candidateEmails.join(', ')} | Directory matches: ${matchedFacultyDocs.length}`);

    const emailRegexes = candidateEmails.map((em) => new RegExp(`^${escapeRegex(em)}$`, 'i'));
    const yearRegex = new RegExp(`^${escapeRegex(opts.year)}$`, 'i');

    const matches = await appraisalsCol
      .find({
        timeline: yearRegex,
        $or: [
          { email: { $in: emailRegexes } },
          { facultyEmail: { $in: emailRegexes } },
        ],
      })
      .sort({ updatedAt: -1, createdAt: -1 })
      .toArray();

    if (matches.length === 0) {
      console.error(`\n❌ Zero appraisal records matched email(s) [${candidateEmails.join(', ')}] and year [${opts.year}]. No changes made.`);
      process.exitCode = 1;
      return;
    }

    if (matches.length > 1) {
      console.error(`\n❌ Expected exactly 1 matching appraisal record, but found ${matches.length}. Aborting without modifying anything:`);
      matches.forEach((doc, idx) => {
        console.log(`\n--- Match [${idx + 1}] ---`);
        console.log(JSON.stringify(summarizeRecord(doc), null, 2));
      });
      process.exitCode = 1;
      return;
    }

    const beforeDoc = matches[0];
    const beforeSummary = summarizeRecord(beforeDoc);

    console.log('\n📄 Matched Appraisal Record (BEFORE):');
    console.log(JSON.stringify(beforeSummary, null, 2));

    const now = new Date();
    // Note: AppraisalSchema does not define a history/audit array field; log action to console rather than adding schema fields.
    const updates = {
      appraisalStatus: 'Draft',
      isDraft: true,
      isSubmitted: false,
      submittedAt: null,
      isLocked: false,
      hodEvaluatedAt: null,
      hodEvaluatedBy: '',
      iqacStatus: 'Pending',
      iqacEvaluatedAt: null,
      iqacEvaluatedBy: '',
      principalApprovalStatus: 'Pending',
      principalEndorsedAt: null,
      updatedAt: now,
    };

    const plannedDiff = Object.entries(updates).map(([field, nextVal]) => ({
      field,
      from: beforeDoc[field] === undefined ? '(unset)' : beforeDoc[field],
      to: nextVal,
    }));

    console.log('\n📝 Planned Field Changes (entries, evidence links, scores, remarks, and nonMarkable stay untouched):');
    plannedDiff.forEach(({ field, from, to }) => {
      console.log(`  - ${field}: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`);
    });

    if (opts.dryRun) {
      console.log(`\n🛡️ DRY RUN COMPLETE: 1 record (${beforeSummary.id}) would be updated. No database writes performed.`);
      return;
    }

    const updateResult = await appraisalsCol.updateOne(
      { _id: beforeDoc._id },
      { $set: updates }
    );

    if (updateResult.matchedCount !== 1) {
      throw new Error(`Unexpected matchedCount=${updateResult.matchedCount} while updating _id=${beforeDoc._id}`);
    }

    const historyNote = `Returned to Draft by admin script on ${now.toISOString()}`;
    console.log(`\n🗒️ Audit Note: ${historyNote}`);
    console.log(`✅ Update complete: matched=${updateResult.matchedCount}, modified=${updateResult.modifiedCount}, _id=${String(beforeDoc._id)}`);

    const afterDoc = await appraisalsCol.findOne({ _id: beforeDoc._id });
    const afterSummary = summarizeRecord(afterDoc);

    console.log('\n📄 Updated Appraisal Record (AFTER):');
    console.log(JSON.stringify(afterSummary, null, 2));

    console.log('\n📊 Before / After Summary:');
    for (const key of [
      'appraisalStatus',
      'isDraft',
      'isSubmitted',
      'submittedAt',
      'isLocked',
      'hodEvaluatedBy',
      'hodEvaluatedAt',
      'iqacStatus',
      'iqacEvaluatedBy',
      'iqacEvaluatedAt',
      'principalApprovalStatus',
      'principalEndorsedAt',
      'nonMarkable',
      'convertedScore',
      'systemScore',
      'populatedSectionsCount',
    ]) {
      console.log(`  - ${key}: ${JSON.stringify(beforeSummary[key])} -> ${JSON.stringify(afterSummary[key])}`);
    }
  } catch (err) {
    console.error('❌ Script failed:', err.message);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
      console.log('✓ Disconnected from MongoDB.');
    }
  }
}

main();
