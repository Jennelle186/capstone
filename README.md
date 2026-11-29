# Enrolment Document Management System (EDMS)

> An AI-powered platform that automates how schools collect, classify, extract, and verify student enrolment documents.

![Status](https://img.shields.io/badge/status-active%20development-orange)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688?logo=fastapi)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Vertex AI](https://img.shields.io/badge/Vertex%20AI-Gemini%202.5%20Flash-4285F4?logo=googlecloud)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker)

**Live demo:** [[add link]](https://ccs-edms.bid/) 
<img width="1904" height="939" alt="image" src="https://github.com/user-attachments/assets/e6edf94b-79ae-413c-bdf1-535188d174d2" />



---

## The Problem

Every school year, advisers manually check hundreds of birth certificates, report cards, and admission forms. It is slow, error-prone, and leaves no clear record of who approved what.

## The Solution

Students upload their documents once. The system **classifies each document with AI**, **extracts the key fields** using a configurable schema, and sends it to an adviser for **verification**. Every action is recorded in an audit trail.

> Built as my **Master's in Information Technology capstone project**. I designed and developed it end to end: database design, backend API, frontend, AI pipeline, and deployment.

---

## Key Features

- **AI document classification:** keyword matching first, then Gemini 2.5 Flash (Vertex AI), and low-confidence results are flagged for manual review
- **Schema-driven field extraction:** administrators define which fields to pull from each document type
- **Three role-based portals:** Student, Adviser, and Administrator, secured with Clerk JWTs and server-side RBAC
- **Adviser verification workflow:** verify or flag a document, with notifications and submission history
- **Full audit trail:** every re-upload creates a new version, nothing is hard-deleted, and verified documents are locked
- **Cost-aware processing:** duplicate documents are detected *before* calling the AI model
- **Secure uploads:** files go straight to Google Cloud Storage via signed URLs
- **Analytics dashboard:** submission progress and reports for advisers and admins

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 7, Tailwind CSS v4, shadcn/ui, React Router v7, React Hook Form, Zod, TanStack Table, Recharts |
| **Backend** | Python, FastAPI, SQLAlchemy 2.0 (async), asyncpg, Alembic migrations |
| **Database** | PostgreSQL |
| **AI / Cloud** | Google Vertex AI (Gemini 2.5 Flash), Google Cloud Storage |
| **Auth** | Clerk (JWT verification + role-based access control) |
| **DevOps** | Docker Compose, nginx, Caddy (automatic HTTPS), Linux VPS |
| **Research** | Local pipeline experiment with Ollama, IBM Granite Docling, Qwen2.5:3B |

---

## Architecture

```text
 Student / Adviser / Admin
            │
            ▼
   React + TypeScript SPA ──── Clerk (auth)
            │  REST + JWT
            ▼
       FastAPI backend
   ┌────────┼──────────────┐
   ▼        ▼              ▼
PostgreSQL  Google Cloud   Vertex AI Gemini
(SQLAlchemy) Storage       (classify + extract)
```

**Production deployment:** Caddy (HTTPS) → nginx (static frontend + API proxy) → FastAPI → PostgreSQL, all running as Docker containers on one VPS. Only ports 80 and 443 are public.

---

## Document Lifecycle

```text
PENDING → UPLOADED → PROCESSING → CLASSIFIED → SUBMITTED → IN_REVIEW → VERIFIED
                                      │                        │
                                      └──── FLAGGED ◄──────────┘
                                         (student re-uploads)
```

---

## Engineering Decisions I Made

| Decision | Why |
|---|---|
| **Student confirms the document type before extraction** | Extraction is schema-based, so a wrong type means wrong fields. One click from the student prevents wasted AI calls and rework. |
| **Duplicate detection before AI calls** | Cuts cloud AI costs when students re-upload the same file. |
| **Versioned submissions, no hard deletes** | Schools need a complete, defensible audit history. |
| **Verified documents are immutable** | Enforced in both frontend and backend, so approved records can't be overwritten. |
| **Signed URLs for uploads** | Files go directly to cloud storage without passing through the API server. |
| **Compared cloud and local AI pipelines** | Tested a fully local OCR + LLM pipeline for privacy-sensitive schools. |

---

## Getting Started

**Prerequisites:** Python 3.10+, Node.js 20+, PostgreSQL, a Google Cloud project (GCS bucket + Vertex AI), a Clerk account.

### Backend
```bash
cd backend
python -m venv venv
venv\Scripts\activate          # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env           # fill in DB, Clerk and GCP values
alembic upgrade head
uvicorn app.api:app --reload   # http://localhost:8000
```

### Frontend
```bash
cd front-end
npm install
npm run dev                    # http://localhost:5173
```

### Docker (full stack)
```bash
cd deploy
cp env.example .env
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```
See [`deploy/README.md`](deploy/README.md) for production VPS setup.

---

## Project Structure

```text
backend/      FastAPI app: routers, services (AI pipeline, storage, analytics), models, Alembic
front-end/    React app: pages, components, hooks, types
deploy/       Dockerfiles, docker-compose, nginx and Caddy config
```

## Development Workflow

Feature-branch workflow: `main` holds stable, tested code. Features such as `feature/clerk-auth`, `feature/fastapi-backend` and `adviser-modules` are built and validated on their own branches. Research experiments (`aws-pipeline`, `local-ocr-llm`, `gcp-pipeline-gemini-vertex-ai`) are kept separate.

## What I Learned

- Designing a multi-role system with real authorization rules, not just login
- Building a reliable AI pipeline: fallbacks, confidence thresholds, human review
- Balancing AI accuracy against cloud cost
- Shipping a containerized app to a real server with HTTPS

## Roadmap

- Queue-based background processing for large batches
- Confidence-based automatic routing
- Multi-page document extraction
- OCR engine benchmarking

---

**Author:** Ceed Jennelle Lorenzo · [LinkedIn]([add-link](https://www.linkedin.com/in/ceed-jennelle-lorenzo-49729a242/))
