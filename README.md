# 🎓 Thiagarajar College of Engineering (TCE)
## Annual Faculty Academic Report (AFAR-2025-26) & Performance Governance System

[![React](https://img.shields.io/badge/React-19.x-blue.svg)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8.x-purple.svg)](https://vite.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-green.svg)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5.x-lightgrey.svg)](https://expressjs.com/)
[![MongoDB Atlas](https://img.shields.io/badge/MongoDB-Atlas%20%2F%20Mongoose%209-brightgreen.svg)](https://www.mongodb.com/atlas)
[![TailwindCSS](https://img.shields.io/badge/TailwindCSS-3.x-38B2AC.svg)](https://tailwindcss.com/)
[![Docker](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED.svg)](https://www.docker.com/)
[![License](https://img.shields.io/badge/License-Institutional-maroon.svg)](#)

A unified, multi-tier **Annual Faculty Academic Report (AFAR)** and institutional appraisal governance platform engineered for **Thiagarajar College of Engineering (TCE), Madurai** *(A Govt. Aided Autonomous Institution Affiliated to Anna University, Accredited with NAAC A++)*.

---

## 📌 Table of Contents
- [Architecture & Governance Hierarchy](#-architecture--governance-hierarchy)
- [Report Tracks (Self-Supporting, Architecture & Aided)](#-report-tracks-self-supporting-architecture--aided)
- [Key Features & Modules](#-key-features--modules)
- [Evaluation Rubric (9 Sections — 200 Marks)](#-evaluation-rubric-9-sections--200-marks)
- [Tech Stack](#-tech-stack)
- [Getting Started & Local Setup](#-getting-started--local-setup)
- [Environment Variables](#-environment-variables)
- [Production Deployment Guide (Docker & Cloud)](#-production-deployment-guide-docker--cloud)
- [Database Backup & Recovery](#-database-backup--recovery)
- [Institutional Directory (17 Departments)](#-institutional-directory-17-departments)

---

## 🏛️ Architecture & Governance Hierarchy

The platform enforces strict role separation and hierarchical routing to satisfy **NAAC, NBA, NIRF, and COA** accreditation audits:

```mermaid
sequenceDiagram
    autonumber
    actor Faculty as 📋 Faculty (Author)
    actor HoD as 🏢 Head of Department (Evaluator)
    actor IQAC as 📊 IQAC (Quality Audit)
    actor Principal as 🎓 Principal (Apex Executive)
    participant CloudDB as 🍃 MongoDB Cluster

    Faculty->>CloudDB: Auto-Saves Drafts & Submits Report (Status: "Pending")
    Note over Faculty,HoD: HoD & Dean personal submissions bypass HoD inbox -> IQAC & Principal<br/>Registrar personal submission routes directly -> Principal
    HoD->>HoD: Reviews Submitted Reports (Drafts Excluded from HoD Queue)
    HoD->>CloudDB: Validates Proof Links, Adjusts Subsection Marks & Approves ("Approved")
    IQAC->>IQAC: Campus-Wide Audit, Dual-Thumb Score Range Filter & Criteria Audit
    IQAC->>CloudDB: Verifies / Bulk-Approves & Records IQAC Audit Remarks
    Principal->>Principal: Executive Oversight Across Faculty, HoD, Dean & Registrar Queues
    Principal->>CloudDB: Ratifies / Endorses & Locks Record (isLocked: true)
    CloudDB-->>Faculty: Issues Official PDF, Excel & Print Reports with Institutional Status
```

### Institutional Role Privileges
1. **Faculty**: Complete the 9-section **Annual Faculty Report**, auto-save cloud drafts across devices, validate proof links, submit for review, track live approval status/remarks, and download official PDF, Excel, and print-ready reports.
2. **Head of Department (HoD)**: Departmental evaluation inbox strictly scoped to **submitted** regular faculty reports (unsubmitted drafts and leadership submissions are excluded), line-by-line subsection mark adjustments, section remarks, AI-assisted summary feedback, **Section Audit**, **Non-Logged Users** tracking, and **CSV Export**. *(HoDs sign in with their personal `@tce.edu` email to complete their own report).*
3. **IQAC**: Campus-wide quality audit across all **17 departments**, dedicated review pills for **HoD Approvals**, **Your Approvals**, **HOD** self-submissions, and **Dean** self-submissions, **Dual-Thumb (`Min`–`Max`) Score Range Filter**, bulk approve/revert workflows, **Section / Criteria Audit**, **Analytics Dashboard**, **Non-Logged Users** audit, and **CSV / PDF Roster Exports**.
4. **Registrar**: Institutional oversight across all **17 departments** (including a dedicated **Submitted** & **Aided** view), **Master Faculty Directory Management**, **Dynamic HoD Rotation & Handover**, new faculty onboarding, and compliance CSV exports.
5. **Principal**: Apex executive workbench covering all regular faculty, **HOD**, **Dean**, and **Registrar** submissions, read-only score inspection, bulk verification, executive ratification/endorsement (`isLocked: true`), **Non-Logged Users** tracking, and campus-wide analytics.
6. **Super Admin**: **5-Role Switcher** (`Principal`, `Registrar`, `IQAC`, `HoD`, `Faculty`) combined with **3 Template Modes** (`Engineering`, `Architecture`, `Aided`) for end-to-end verification.

---

## 🧩 Report Tracks (Self-Supporting, Architecture & Aided)

| Track | Target Faculty | Scoring & Workflow Behavior |
| :--- | :--- | :--- |
| **Standard Engineering / Humanities & Sciences** | Self-Supporting Engineering, Science, Humanities, MCA & Management Departments | Scored out of **200 Marks** across Sections I–IX using automated rubric caps + HoD subsection overrides. |
| **T'SEDA Architecture (`ARCH`)** | B.Arch / M.Arch Faculty (`*arch@tce.edu`) | Scored out of **200 Marks** using **COA-aligned subsections** (Studio Pedagogy, Educational Tours, Design Competitions, Creative Scholarship, Student Architectural Exhibitions). |
| **Grant-in-Aid (`Aided • Non-Marking`)** | Government-Aided Faculty (`src/aidedFaculty.js`) | Non-scored **Annual Faculty Report** (`nonMarkable: true` frozen at submission time). Displays dedicated **Aided** & **Submitted** badges and generates non-marking PDF, Excel, and Print reports. |

---

## ✨ Key Features & Modules

- **Master Faculty Directory (17 Departments)**:
  - Recognizes personal institutional emails (`name@tce.edu`), alternate email aliases, and official role accounts (`hod*@tce.edu`, `iqac@tce.edu`, `headiqac@tce.edu`, `registrar@tce.edu`, `principal@tce.edu`).
- **Dynamic HoD Rotation & Handover Engine (`POST /api/directory/change-hod`)**:
  - Promotes incoming HoDs and transitions outgoing HoDs back to regular faculty while preserving historical evaluation signatures and marks.
- **Zero Ghost-Marks & Auto-Save Protection Engine**:
  - Content-dependent scoring guards eliminate blank placeholder rows and require supporting proof links where mandated.
  - Hardened atomic upsert logic (`POST /api/appraisals`) guarantees late auto-save beacons never demote an already-submitted or HoD-approved report back to `Draft`.
- **Non-Logged Users & Submission Compliance Audit (`🚫 Non-Logged Users`)**:
  - Real-time department-wise roster in **IQAC**, **Principal**, and **HoD** views identifying active directory faculty who have not yet logged in or started a report, with one-click CSV download.
- **Section / Criteria Audit & Interactive Analytics (`recharts`)**:
  - Drill down into any NAAC/NBA criteria subsection across departments and export evidence links and entries directly to CSV.
- **Multi-Format Export Engine**:
  - **PDF Exporter (`jspdf` + `jspdf-autotable`)**: Individual faculty reports with clickable evidence links and IQAC/Principal roster PDFs.
  - **Excel Exporters (`exceljs` + `xlsx`)**: Server-side print-calibrated A4 summary & detailed workbooks (`/api/appraisals/:id/export`) plus client-side multi-sheet workbooks.
  - **Context-Aware CSV Exporter**: Instant filtered CSV downloads across IQAC, Principal, HoD, and Registrar tables.
- **Security, Active Sessions & Notifications**:
  - Google OAuth 2.0 + JWT verification restricted to `@tce.edu` institutional accounts.
  - Server-tracked `UserSession` records with a **15-minute idle timeout** (warning modal at 13 minutes).
  - Optional SMTP email notifications via `nodemailer` (`server/mailer.js`).

---

## 📊 Evaluation Rubric (9 Sections — 200 Marks)

> *Note: Grant-in-Aid (`Aided`) faculty complete the same 9 academic domains as a non-marking **Annual Faculty Report** without numerical score caps.*

| Section | Assessment Domain | Max Marks | Key Evaluation Parameters |
| :---: | :--- | :---: | :--- |
| **I** | **Teaching & Learning** | **50** | Courses handled (`8`), course files (`5`), courses designed (`5`), value-added courses (`4`), innovative teaching / studio pedagogy (`5`), academic collaborations (`4`), mentoring (`2`), NPTEL/SWAYAM certifications (`4`), student feedback (`4`), result analysis (`5`), CO attainment (`4`). |
| **II** | **Research & Publications** | **55** | SCI/WoS/Scopus journal papers (`15`), citations received (`8`), Q1 citations (`7`), books & chapters (`5`), conference papers (`4`), research collaborations (`5`), PhD scholars registered (`5`), PhD awarded / creative scholarship (`6`). |
| **III** | **Patents, Products & Competitions** | **15** | Patents published (`2`), patents granted / licensed (`6`), technology transfer (`3`), product/prototype development (`2`), national/international competitions & design awards (`2`). |
| **IV** | **Sponsored Research & Consultancy** | **15** | Externally funded R&D projects (`8`) and industrial consultancy / testing projects (`7`). |
| **V** | **International Engagement** | **10** | MoUs / international collaborations, visiting positions abroad, foreign faculty hosted, international joint events, QS/NIRF academic/employer nominations *(capped at 10 marks)*. |
| **VI** | **Faculty Development & Outreach** | **20** | FDP/STTP attended (`3`), conferences/workshops organized (`4`), invited resource person talks (`4`), professional society memberships (`1`), reviewer/editorial roles (`2`), MOOCs / e-content developed (`6`). |
| **VII** | **Industry Interaction** | **10** | Partial course delivery by industry experts (`4`), industrial visits organized (`2`), faculty industrial internships (`3`), employer engagement (`1`). |
| **VIII** | **Student Development & Mentoring** | **5** | Student project publications (`2`), hackathon/competition mentoring (`2`), student startup/incubation & exhibition support (`1`). |
| **IX** | **Institutional & Departmental Development** | **20** | Department-level coordinator roles (`9.1`, up to `10`), college-level coordinator roles including Women Chief Coordinator (`9.2`, up to `10`), statutory leadership roles such as Dean / Associate Dean / HoD / CoE / Head IQAC (`9.3`, up to `20`) — *overall Section IX capped at 20 marks*. |
| **Total** | **Grand Institutional Score** | **200** | **Normalized 200-Point Faculty Evaluation Index** |

---

## 💻 Tech Stack

### Frontend
- **Core**: React `19.2` + Vite `8.2`
- **Styling**: TailwindCSS `3.4` + PostCSS + Autoprefixer
- **Authentication**: `@react-oauth/google`, `jwt-decode`
- **Charts & Exports**: `recharts`, `jspdf`, `jspdf-autotable`, `xlsx`, `file-saver`, `html2canvas`, `dompurify`, `axios`

### Backend
- **Runtime & API**: Node.js `>= 20.0.0` + Express `5.2` (ES Modules)
- **Database**: MongoDB Atlas / Replica Set via `mongoose 9.9`
- **Security, Mail & Reporting**: `google-auth-library`, `jsonwebtoken`, `nodemailer`, `exceljs`, `xlsx`, `cors`, `dotenv`

---

## 🚀 Getting Started & Local Setup

### 1. Prerequisites
- **Node.js `>= 20.0.0`** (Required for Vite 8 & Mongoose 9)
- **Git**
- **MongoDB Atlas** (or local MongoDB) connection URI
- **Google Cloud OAuth 2.0 Client ID** configured for `@tce.edu`

### 2. Clone & Install
```bash
git clone https://github.com/siddharth387-debug/Tce-apprisal.git
cd Tce-apprisal
npm install
```

### 3. Configure Environment Variables
Copy [.env.example](.env.example) to `.env` and populate your credentials:
```bash
cp .env.example .env
```

### 4. Start Development Servers
Run the backend API and Vite dev client in two terminals:

```bash
# Terminal 1 — Express API Server (http://localhost:5000)
npm run server
```

```bash
# Terminal 2 — Vite Frontend Dev Server (http://localhost:5173)
npm run dev
```

---

## 🔐 Environment Variables

| Variable | Scope | Required | Description |
| :--- | :---: | :---: | :--- |
| `VITE_GOOGLE_CLIENT_ID` | Frontend | Yes | Google OAuth 2.0 Web Client ID |
| `VITE_API_BASE_URL` | Frontend | Yes | `http://localhost:5000/api` (local dev), `/api` (Docker Nginx proxy), or full Render API URL |
| `GOOGLE_CLIENT_ID` | Backend | Yes | Google OAuth 2.0 Web Client ID (must match frontend) |
| `JWT_SECRET` | Backend | Yes | High-entropy secret key used to sign session JWTs |
| `MONGO_URI` | Backend | Yes | MongoDB connection string (`MONGODB_URI` also supported) |
| `FRONTEND_ORIGIN` | Backend | Yes | Allowed browser origin(s) for CORS (e.g., `http://localhost:5173` or `https://appraisal.tce.edu`) |
| `PORT` | Backend | No | Express API port (defaults to `5000`) |
| `WEBHOOK_SECRET` | Backend | No | Minimum 16-character secret enabling the ERP faculty sync webhook |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | Backend | No | SMTP server details for email notifications |
| `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM` | Backend | No | SMTP credentials and sender address |

---

## 🌐 Production Deployment Guide (Docker & Cloud)

### Option A: Docker Compose (On-Premise Campus Linux Server)
The repository includes multi-container Docker support ([Dockerfile.backend](Dockerfile.backend), [Dockerfile.frontend](Dockerfile.frontend), [docker-compose.yml](docker-compose.yml)) with built-in healthchecks, Nginx `/api` reverse proxying, and persistent backup volumes:

```bash
# Build and start both API and Nginx-served frontend containers
npm run docker:up

# Stop containers
npm run docker:down
```

### Option B: Vercel (Frontend) + Render (Backend)
1. **Backend on Render**:
   - **Build Command**: `npm install`
   - **Start Command**: `node server/index.js`
   - **Env Vars**: `PORT`, `MONGO_URI`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `FRONTEND_ORIGIN` (plus optional `SMTP_*`).
2. **Frontend on Vercel**:
   - **Framework Preset**: `Vite` (`npm run build`, output directory `dist`)
   - **Env Vars**: `VITE_GOOGLE_CLIENT_ID`, `VITE_API_BASE_URL=https://<your-render-service>.onrender.com/api`
3. **Google Cloud Console**:
   - Add your deployed frontend domain to **Authorized JavaScript origins** under your OAuth 2.0 Client ID.

---

## 💾 Database Backup & Recovery

Automated daily snapshots are scheduled via [server/autoBackup.js](server/autoBackup.js), and manual backups/restores can be executed anytime:

```bash
# Export a timestamped JSON snapshot of MongoDB collections
npm run backup

# Restore collections from a backup snapshot
npm run restore
```

---

## 🏛️ Institutional Directory (17 Departments)

All **17 active academic departments** of TCE are pre-configured with department alias normalization and official HoD role routing:

`CSE` • `IT` • `ECE` • `EEE` • `MECH` • `CIVIL` • `MECT` • `CSBS` • `MCA` • `AI` • `AMCS` • `ARCH` • `FT` • `MATH` • `PHY` • `CHEM` • `ENG`

---

## 📄 License & Intellectual Property

Developed for **Thiagarajar College of Engineering (TCE), Madurai – 625 015, Tamil Nadu, India**.  
*All rights reserved.*
