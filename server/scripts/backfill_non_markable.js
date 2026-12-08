import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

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

const isDryRun = process.argv.includes('--dry-run');
const mongoUri = process.env.MONGO_URI;

if (!mongoUri) {
  console.error('❌ Missing MONGO_URI environment variable.');
  process.exit(1);
}

// Match appraisals that are NOT drafts/unsubmitted and do not yet have `nonMarkable`.
// Purely additive & idempotent: never touches drafts or records that already have `nonMarkable`.
const NON_DRAFT_MISSING_FLAG_FILTER = {
  nonMarkable: { $exists: false },
  isDraft: { $ne: true },
  $and: [
    { appraisalStatus: { $not: /^\s*(draft|not\s*submitted)\s*$/i } },
    {
      $or: [
        { appraisalStatus: { $nin: [null, ''] } },
        { isSubmitted: true },
      ],
    },
  ],
};

async function backfillNonMarkable() {
  try {
    console.log(`🔍 Mode: ${isDryRun ? 'DRY RUN (no database writes will occur)' : 'LIVE MIGRATION'}`);
    console.log('⏳ Connecting to MongoDB...');
    await mongoose.connect(mongoUri);
    console.log('✓ Connected to MongoDB cluster.');

    const appraisalsCol = mongoose.connection.db.collection('appraisals');
    const candidates = await appraisalsCol
      .find(NON_DRAFT_MISSING_FLAG_FILTER, {
        projection: {
          facultyName: 1,
          name: 1,
          email: 1,
          department: 1,
          timeline: 1,
          appraisalStatus: 1,
          isSubmitted: 1,
        },
      })
      .sort({ timeline: 1, department: 1, facultyName: 1 })
      .toArray();

    console.log(`\n📋 Found ${candidates.length} non-draft appraisal(s) missing the "nonMarkable" field.`);
    if (candidates.length > 0) {
      console.log('--- Affected Appraisals (would receive nonMarkable = false) ---');
      candidates.forEach((doc, idx) => {
        const displayName = doc.facultyName || doc.name || doc.email || 'Unknown Faculty';
        const statusLabel = doc.appraisalStatus || (doc.isSubmitted ? 'Submitted' : 'Unknown');
        console.log(
          `[${idx + 1}] ${displayName} (${doc.email || '—'}) | Dept: ${doc.department || '—'} | Timeline: ${doc.timeline || '—'} | Status: ${statusLabel}`
        );
      });
    }

    if (isDryRun) {
      console.log(`\n🛡️ DRY RUN COMPLETE: ${candidates.length} record(s) would have nonMarkable set to false. No writes performed.`);
      return;
    }

    if (candidates.length === 0) {
      console.log('\n✓ Nothing to update. All submitted appraisals already have "nonMarkable" set.');
      return;
    }

    const updateRes = await appraisalsCol.updateMany(NON_DRAFT_MISSING_FLAG_FILTER, {
      $set: { nonMarkable: false },
    });

    console.log(`\n✅ Migration complete: Matched ${updateRes.matchedCount}, Modified ${updateRes.modifiedCount} record(s) -> nonMarkable: false.`);
  } catch (err) {
    console.error('❌ Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log('✓ Disconnected from MongoDB.');
  }
}

backfillNonMarkable();
