# PROJECT_CONTEXT_BACKEND.md — NexCode Backend Handoff

## Backend Handoff Brief (60-Second Read)

**NexCode** is a LeetCode-style coding practice backend built with **Node.js**, **Express 5**, **MongoDB (Mongoose 9)**, and **Redis**. It powers user authentication, DSA problem management, sandboxed code execution (**Judge0 CE**), streaming AI tutoring (**Groq**), and direct-to-cloud video editorials (**Cloudinary**).

| Dimension | Current State |
| :--- | :--- |
| **Entry Point** | `src/index.js` (connects MongoDB + Redis, mounts 5 routers, listens on `PORT`) |
| **Architecture** | Flat MVC: `src/routes/` -> `src/middleware/` -> `src/controllers/` -> `src/models/` + `src/utils/` (no service/repository layer) |
| **Route Prefixes** | `/user`, `/problem`, `/submission`, `/ai`, `/video` (19 mounted endpoints total) |
| **Auth** | JWT in `httpOnly` cookie (`token`, 1h TTL) + Redis `token:<jwt>` blacklist on logout; roles: `user`, `admin` |
| **Code Execution** | `https://ce.judge0.com` batch submit + 1s polling (`MAX_TRIES = 15`) for `cpp` (54), `java` (62), `javascript` (102) |
| **AI Tutor** | `POST /ai/chat` streams chunks via `groq-sdk` (`openai/gpt-oss-20b`); `src/controllers/solveDoubt.js` (Gemini) is **unused** |
| **Video Editorials** | Admin-only Cloudinary signed direct upload (`GET /video/create/:problemId`, `POST /video/save`, `DELETE /video/delete/:problemId`) |
| **Tests / Lint / CI** | **None** (`npm test` exits 1; no linter, no migrations, no seeders, no Dockerfile/CI) |

### Critical Gotchas to Know Immediately
1. **Hardcoded Redis credentials**: `src/config/redis.js` hardcodes host, port, username, and password instead of reading `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASS`. `src/utils/validate.js` also has a commented-out API key literal.
2. **Bug in `submitCode`** (`src/controllers/userSubmission.js#L91-L94`): Pushes `problemId` to `req.user.problemSolved` unconditionally, even when `status !== 'accepted'`.
3. **Judge0 status mapping bug** (`src/controllers/userSubmission.js#L69-L76`): Treats Judge0 `status_id === 4` (Wrong Answer) as `'error'` and other non-3 statuses (TLE, Compile Error, Runtime Error) as `'wrong'`.
4. **Mass assignment**: `register`, `adminRegister` (`src/controllers/userAuthenticate.js`), and `updateProblem` (`src/controllers/userProblems.js`) pass raw `req.body` into Mongoose `create`/`findByIdAndUpdate`.
5. **No rate limiting, no pagination, no ObjectId validation**: `GET /problem/getallproblem` returns all problems (`pagination.md` is an unimplemented sample); invalid `:id` params cause unhandled CastErrors (`500`/`404`).

---

## 1. PROJECT SNAPSHOT

### Purpose & Supported Features
- **Authentication & User Lifecycle**: Registration, login, JWT cookie issuance, Redis-backed logout invalidation, session verification, account self-deletion (with submission cleanup), and admin-only admin creation.
- **Problem Management**: Admin CRUD for DSA problems with automatic Judge0 verification of `referenceSolution` against `visibleTestCases`; user-facing problem listing, problem detail (including attached video metadata), solved-problem list, and per-problem submission history.
- **Sandboxed Code Execution**: Stateless dry-run against `visibleTestCases` (`/submission/run/:id`) and persisted evaluation against `hiddenTestCases` (`/submission/submit/:id`).
- **AI Doubt Solver**: Context-aware, abortable HTTP chunked streaming DSA tutor via Groq (`POST /ai/chat`).
- **Video Editorials**: Cloudinary HMAC-SHA signed direct-upload workflow for admins, server-side asset verification, automatic thumbnail URL generation, and deletion.

### Tech Stack & Versions
| Component | Technology | Version (`package.json`) | Notes |
| :--- | :--- | :--- | :--- |
| **Language** | JavaScript (CommonJS) | ES2022+ | No TypeScript; no `"type": "module"` |
| **Runtime** | Node.js | Not specified (`engines` absent) | `README.md` recommends `v18.0.0+` |
| **Framework** | Express | `^5.2.1` | `src/index.js` |
| **Package Manager** | `npm` | Lockfile present | `package-lock.json` |
| **Database / ODM** | MongoDB / Mongoose | `^9.9.2` | `src/config/db.js` |
| **Cache / Blacklist** | Redis (`redis`) | `^6.2.1` | `src/config/redis.js` |
| **Auth / Crypto** | `jsonwebtoken`, `bcrypt`, `cookie-parser` | `^9.0.3`, `^6.0.0`, `^1.4.7` | JWT + bcrypt (10 salt rounds) |
| **Validation** | `validator` | `^13.15.35` | Email & strong password checks |
| **HTTP Client** | `axios` | `^1.19.0` | Judge0 CE API calls |
| **AI SDKs** | `groq-sdk`, `@google/genai` | `^1.6.0`, `^3.0.0` | Only `groq-sdk` is mounted |
| **Media CDN** | `cloudinary` | `^2.11.0` | Direct signed video uploads |
| **CORS / Env** | `cors`, `dotenv` | `^2.8.6`, `^17.4.2` | Hardcoded origin in `src/index.js` |

### Folder Structure
| Path | Purpose |
| :--- | :--- |
| `src/index.js` | Express app setup, CORS/JSON/cookie middleware, router mounting, DB + Redis bootstrap |
| `src/config/` | Database (`db.js`) and Redis (`redis.js`) client initialization |
| `src/controllers/` | Request handlers and business logic (`userAuthenticate.js`, `userProblems.js`, `userSubmission.js`, `groqDoubtSolver.js`, `solveDoubt.js`, `videoSection.js`) |
| `src/middleware/` | JWT + Redis blacklist + RBAC guards (`userMiddleware.js`, `adminMiddleware.js`) |
| `src/models/` | Mongoose schemas (`user.js`, `problems.js`, `submission.js`, `solutionVideo.js`) |
| `src/routes/` | Express routers (`userAuth.js`, `problemCreator.js`, `submit.js`, `aiChatting.js`, `videoCreator.js`) |
| `src/utils/` | Shared helpers: Judge0 client (`problemUtility.js`) and registration validator (`validate.js`) |
| Root files | `package.json`, `.env.example`, `.gitignore`, `README.md`, `pagination.md` (sample snippet), `backend-structure.txt` |

### Commands
| Action | Command | Status / Notes |
| :--- | :--- | :--- |
| **Install** | `npm install` | Standard npm install |
| **Run (Dev)** | `npm run dev` | Runs `nodemon src/index.js` (`nodemon` is not in `package.json`; requires global install) |
| **Run (Prod)** | `npm start` | Runs `node src/index.js` |
| **Build** | Not found | Plain JS, no build step |
| **Migrate** | Not found | Mongoose ODM, no migration runner |
| **Seed** | Not found | No seed scripts |
| **Lint** | Not found | No ESLint/Prettier config |
| **Test** | `npm test` | Exits with `"Error: no test specified" && exit 1` |

### Environment Variables (Names Only)
| Variable | In `.env.example` | Used in Code | Where Used / Notes |
| :--- | :---: | :---: | :--- |
| `PORT` | Yes | Yes | `src/index.js` |
| `DB_URI` | Yes | Yes | `src/config/db.js` |
| `SECRET_KEY` | Yes | Yes | `src/controllers/userAuthenticate.js`, `src/middleware/userMiddleware.js`, `src/middleware/adminMiddleware.js` |
| `GROQ_API_KEY` | Yes | Yes | `src/controllers/groqDoubtSolver.js` |
| `GEMINI_KEY` | Yes | Only unused file | `src/controllers/solveDoubt.js` (not mounted) |
| `CLOUDINARY_CLOUD_NAME` | Yes | Yes | `src/controllers/videoSection.js` |
| `CLOUDINARY_API_KEY` | Yes | Yes | `src/controllers/videoSection.js` |
| `CLOUDINARY_API_SECRET` | Yes | Yes | `src/controllers/videoSection.js` |
| `REDIS_HOST` | Yes | **No** | `src/config/redis.js` hardcodes host |
| `REDIS_PORT` | Yes | **No** | `src/config/redis.js` hardcodes port |
| `REDIS_PASS` | Yes | **No** | `src/config/redis.js` hardcodes password |
| `CLIENT_ID` | No (in `.env`) | **No** | Unused (likely leftover OAuth config) |
| `CLIENT_SECRET` | No (in `.env`) | **No** | Unused (likely leftover OAuth config) |

---

## 2. ARCHITECTURE

### Request Lifecycle (Example: `POST /submission/submit/:id`)
1. **Global Middleware** (`src/index.js`): `cors({ origin: 'http://localhost:5173', credentials: true })` -> `express.json()` -> `cookieParser()`.
2. **Routing** (`src/routes/submit.js`): Matches `POST /submission/submit/:id` and invokes `userMiddleware`.
3. **Auth Middleware** (`src/middleware/userMiddleware.js`):
   - Extracts `req.cookies.token`; verifies JWT signature with `process.env.SECRET_KEY`.
   - Checks Redis `EXISTS token:<token>` to reject logged-out tokens.
   - Loads `User.findById(payload._id)` and attaches `req.user`.
4. **Controller** (`src/controllers/userSubmission.js#submitCode`):
   - Validates `code`, `language`, `problemId`; fetches `Problem.findById(problemId)`.
   - Maps `language` to Judge0 `language_id` via `getLanguageById`.
   - Inserts `Submission` document with `status: 'pending'`.
   - Calls `submitBatch` (`POST https://ce.judge0.com/submissions/batch`) for all `hiddenTestCases`.
   - Polls `submitToken` (`GET https://ce.judge0.com/submissions/batch?tokens=...`) every 1s up to 15 times until all `status_id > 2`.
   - Aggregates `testCasesPassed`, `runtime`, `memory`, `status`, `errorMessage` and saves `Submission`.
   - Appends `problemId` to `req.user.problemSolved` (currently without checking `status === 'accepted'`) and saves `User`.
   - Returns `201` JSON verdict.

### Layering
- **Routes (`src/routes/`)**: Thin Express routers binding URL paths, auth middleware, and controller functions.
- **Middleware (`src/middleware/`)**: `userMiddleware` and `adminMiddleware` (each duplicates JWT verification, Redis blacklist check, and DB user lookup).
- **Controllers (`src/controllers/`)**: Contain all request parsing, validation, orchestration, external API calls, and Mongoose queries.
- **Models (`src/models/`)**: Mongoose schemas only (no instance/static methods; `User` has a commented-out post-delete hook).
- **Utils (`src/utils/`)**: `problemUtility.js` (Judge0 HTTP wrapper) and `validate.js` (registration field validator).
- **Missing Layers**: No service layer, no repository/DAO layer, no DTO/schema validation layer.

### Infrastructure & Integrations
- **Database**: MongoDB Atlas/local via `mongoose.connect(process.env.DB_URI)` (`src/config/db.js`).
- **Cache**: Redis (`src/config/redis.js`) used exclusively for JWT blacklisting (`token:<token>` with `expireAt`).
- **Queues / Background Jobs**: Not found. Judge0 polling runs synchronously inside the HTTP request lifecycle.
- **File Storage**: Cloudinary (`cloudinary` v2) for video editorials via client-direct signed uploads (`src/controllers/videoSection.js`).
- **Third-Party APIs**: Judge0 CE (`https://ce.judge0.com`), Groq (`openai/gpt-oss-20b`), Google Gemini (`gemini-3.8-flash` — unmounted), Cloudinary.
- **Deployment Setup**: Not found (no `Dockerfile`, `docker-compose`, CI/CD, or PaaS config).

### Key Architectural Decisions & Technical Debt
- **Inline Judge0 polling**: Keeps architecture simple (no worker/queue needed) but ties up HTTP connections for up to ~15s+ and leaves `Submission` records in `'pending'` if polling throws or times out.
- **Redis blacklist for JWT logout**: Solves stateless JWT revocation with automatic TTL cleanup, but `src/config/redis.js` hardcodes credentials and `userMiddleware`/`adminMiddleware` duplicate the check logic.
- **Inconsistent error/response conventions**: Controllers mix `res.send('plain string')`, `res.json({ message })`, `res.json({ error })`, and raw `error` string concatenation.
- **Unfinished artifacts**: `pagination.md` (sample code not wired into `getAllProblem`) and `solveDoubt.js` (unused Gemini controller).

---

## 3. API SURFACE

All protected routes read JWT from `req.cookies.token`.

| Method | Route | Purpose | Auth | Roles | Request Shape | Response Shape | File |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| `POST` | `/user/register` | Register user & set `token` cookie | No | Public | Body: `{ firstName, emailId, password, lastName?, age? }` | `201`: `{ user: { firstName, emailId, _id, role }, message }` \| `400`: string | `src/routes/userAuth.js`, `src/controllers/userAuthenticate.js` |
| `POST` | `/user/login` | Authenticate user & set `token` cookie | No | Public | Body: `{ emailId, password }` | `200`: `{ user: { firstName, emailId, _id, role }, message }` \| `401`: string | `src/routes/userAuth.js`, `src/controllers/userAuthenticate.js` |
| `POST` | `/user/logout` | Blacklist JWT in Redis & clear cookie | Yes | `user`, `admin` | Cookie: `token` | `200`: string \| `400`/`500`: string | `src/routes/userAuth.js`, `src/controllers/userAuthenticate.js` |
| `POST` | `/user/admin/register` | Create user/admin account | Yes | `admin` | Body: `{ firstName, emailId, password, role?, ... }` | `201`: `'Admin registered successfully'` \| `400`: string | `src/routes/userAuth.js`, `src/controllers/userAuthenticate.js` |
| `DELETE` | `/user/delete` | Delete current user & their submissions | Yes | `user`, `admin` | Cookie: `token` | `200`: `'Deleted Successfully....'` \| `500`: string | `src/routes/userAuth.js`, `src/controllers/userAuthenticate.js` |
| `GET` | `/user/check` | Validate session & return user summary | Yes | `user`, `admin` | Cookie: `token` | `200`: `{ user: { firstName, emailId, _id, role }, message }` | `src/routes/userAuth.js`, `src/controllers/userAuthenticate.js` |
| `POST` | `/problem/create` | Verify ref solutions via Judge0 & create problem | Yes | `admin` | Body: `{ title, description, difficulty, tags, visibleTestCases, hiddenTestCases, starterCode, referenceSolution }` | `201`: `{ message, problem }` \| `400`/`500`: `{ message, error? }` | `src/routes/problemCreator.js`, `src/controllers/userProblems.js` |
| `PUT` | `/problem/update/:id` | Re-verify ref solutions & update problem | Yes | `admin` | Param: `id`; Body: problem fields | `200`: Problem doc \| `400`/`404`/`500`: string or `{ message, error? }` | `src/routes/problemCreator.js`, `src/controllers/userProblems.js` |
| `DELETE` | `/problem/delete/:id` | Delete problem, submissions, videos, & user refs | Yes | `admin` | Param: `id` | `200`: `{ success, message, deletedData }` \| `400`/`404`/`500` | `src/routes/problemCreator.js`, `src/controllers/userProblems.js` |
| `GET` | `/problem/problemById/:id` | Fetch problem details + video metadata | Yes | `user`, `admin` | Param: `id` | `200`: Problem object (+ `secureUrl`, `cloudinaryPublicId`, `thumbnailUrl`, `duration` if video exists) \| `400`/`404` | `src/routes/problemCreator.js`, `src/controllers/userProblems.js` |
| `GET` | `/problem/getallproblem` | List all problems (`_id`, `title`, `difficulty`, `tags`) | Yes | `user`, `admin` | None | `200`: `{ getProblem: [...] }` \| `404`: string \| `500`: `{ message }` | `src/routes/problemCreator.js`, `src/controllers/userProblems.js` |
| `GET` | `/problem/problemsolvedbyuser` | List problems solved by current user | Yes | `user`, `admin` | None | `200`: `[{ _id, title, difficulty, tags }]` \| `500`: string | `src/routes/problemCreator.js`, `src/controllers/userProblems.js` |
| `GET` | `/problem/submittedproblem/:pid` | List user's submissions for a problem (newest first) | Yes | `user`, `admin` | Param: `pid` | `200`: `{ submissions: [...] }` \| `500`: string | `src/routes/problemCreator.js`, `src/controllers/userProblems.js` |
| `POST` | `/submission/submit/:id` | Run code on `hiddenTestCases` & persist verdict | Yes | `user`, `admin` | Param: `id`; Body: `{ code, language }` | `201`: `{ accepted, passedTestCases, totalTestCases, runtime, memory, error }` \| `400`/`404`/`500`: string | `src/routes/submit.js`, `src/controllers/userSubmission.js` |
| `POST` | `/submission/run/:id` | Dry-run code on `visibleTestCases` (no DB write) | Yes | `user`, `admin` | Param: `id`; Body: `{ code, language }` | `201`: `{ success, runtime, memory, testCases: [{ stdin, expected_output, stdout, status_id }] }` \| `400`/`404`/`500`: string | `src/routes/submit.js`, `src/controllers/userSubmission.js` |
| `POST` | `/ai/chat` | Stream AI DSA tutoring response (Groq) | Yes | `user`, `admin` | Body: `{ messages: [{ role, parts: [{ text }] }], title?, description?, testCases?, startCode?, userCode?, language? }` | `200`: `text/plain` chunked stream \| `400`/`401`/`429`/`500`: `{ message }` | `src/routes/aiChatting.js`, `src/controllers/groqDoubtSolver.js` |
| `GET` | `/video/create/:problemId` | Generate Cloudinary signed direct-upload params | Yes | `admin` | Param: `problemId` | `200`: `{ signature, timestamp, public_id, api_key, cloud_name, upload_url }` \| `404`/`500`: `{ error }` | `src/routes/videoCreator.js`, `src/controllers/videoSection.js` |
| `POST` | `/video/save` | Verify Cloudinary video & save metadata + thumbnail | Yes | `admin` | Body: `{ problemId, cloudinaryPublicId, secureUrl, duration }` | `201`: `{ message, videoSolution }` \| `400`/`409`/`500`: `{ error }` | `src/routes/videoCreator.js`, `src/controllers/videoSection.js` |
| `DELETE` | `/video/delete/:problemId` | Delete video doc from DB & asset from Cloudinary | Yes | `admin` | Param: `problemId` | `200`: `{ message }` \| `404`/`500`: `{ error }` | `src/routes/videoCreator.js`, `src/controllers/videoSection.js` |

---

## 4. DATA MODEL

All models use Mongoose (`timestamps: true` adds `createdAt`, `updatedAt`). **Migrations & Seed Data**: Not found. **Schema Drift**: N/A (no migrations).

### Collections

#### 1. `user` (`src/models/user.js`)
| Field | Type | Constraints / Defaults | Indexes / Notes |
| :--- | :--- | :--- | :--- |
| `firstName` | `String` | `required`, `minLength: 3`, `maxLength: 30` | — |
| `lastName` | `String` | Optional, `minLength: 3`, `maxLength: 20` | — |
| `emailId` | `String` | `required`, `unique`, `trim`, `lowercase`, `immutable` | Unique index |
| `age` | `Number` | `min: 6`, `max: 80` | — |
| `role` | `String` | `enum: ['user', 'admin']`, `default: 'user'` | — |
| `problemSolved` | `[ObjectId]` | `ref: 'problem'` | No uniqueness constraint on array elements |
| `password` | `String` | `required` | Bcrypt hash; selected by default on queries |

#### 2. `problem` (`src/models/problems.js`)
| Field | Type | Constraints / Defaults | Notes |
| :--- | :--- | :--- | :--- |
| `title` | `String` | `required`, `trim` | Not unique; no text index |
| `description` | `String` | `required` | — |
| `difficulty` | `String` | `required`, `enum: ['easy', 'medium', 'hard']` | No index |
| `tags` | `[String]` | `enum: ['array', 'linkedlist', 'graph', 'dp']` | Very narrow enum |
| `visibleTestCases` | `[Subdoc]` | `{ input: String (req), output: String (req), explanation: String (req) }` | — |
| `hiddenTestCases` | `[Subdoc]` | `{ input: String (req), output: String (req) }` | Excluded in `getProblemById` projection |
| `starterCode` | `[Subdoc]` | `{ language: String (req), boilerplateCode: String (req) }` | — |
| `referenceSolution` | `[Subdoc]` | `{ language: String (req), completeCode: String (req) }` | Returned by `getProblemById` to all users |
| `problemCreator` | `ObjectId` | `ref: 'user'`, `required` | — |

#### 3. `submission` (`src/models/submission.js`)
| Field | Type | Constraints / Defaults | Indexes / Notes |
| :--- | :--- | :--- | :--- |
| `userId` | `ObjectId` | `ref: 'user'`, `required` | Compound index `{ userId: 1, problemId: 1 }` |
| `problemId` | `ObjectId` | `ref: 'problem'`, `required` | Compound index `{ userId: 1, problemId: 1 }` |
| `code` | `String` | `required` | — |
| `language` | `String` | `required`, `enum: ['javascript', 'cpp', 'java']` | — |
| `status` | `String` | `enum: ['pending', 'accepted', 'wrong', 'error']`, `default: 'pending'` | — |
| `runtime` | `Number` | `default: 0` | Sum of test case runtimes (seconds) |
| `memory` | `Number` | `default: 0` | Max test case memory (KB) |
| `errorMessage` | `String` | `default: ''` | — |
| `testCasesPassed` | `Number` | `default: 0` | — |
| `testCasesTotal` | `Number` | `default: 0` | — |

#### 4. `solutionVideo` (`src/models/solutionVideo.js`)
| Field | Type | Constraints / Defaults | Indexes / Notes |
| :--- | :--- | :--- | :--- |
| `problemId` | `ObjectId` | `ref: 'problem'`, `required` | Not unique, not indexed |
| `userId` | `ObjectId` | `ref: 'user'`, `required` | Admin uploader |
| `cloudinaryPublicId` | `String` | `required`, `unique` | Unique index |
| `secureUrl` | `String` | `required` | — |
| `thumbnailUrl` | `String` | Optional | Auto-generated 400x225 jpg |
| `duration` | `Number` | `required` | Seconds |

### Missing Relationships & Data Gaps
- `SolutionVideo.problemId` lacks a unique index; multiple videos can be saved per problem while `getProblemById` and `deleteVideo` only operate on `findOne`/`findOneAndDelete({ problemId })`.
- `Problem.tags` enum only allows 4 topics (`array`, `linkedlist`, `graph`, `dp`).
- `User.deleteProfile` (`src/controllers/userAuthenticate.js`) deletes `Submission` docs for the user, but does not clean up `Problem` or `SolutionVideo` docs authored by that user.
- `getProblemById` exposes `referenceSolution` to regular users (may be intentional for an editorial tab, or unintended).

---

## 5. AUTHENTICATION AND AUTHORIZATION

- **Registration (`POST /user/register`)**: Validates `firstName`, `emailId`, `password` via `src/utils/validate.js`; hashes password with `bcrypt.hash(password, 10)`; forces `req.body.role = 'user'`; creates user; signs 1h JWT (`{ _id, emailId, role }`) and sets `token` cookie (`httpOnly: true`, `secure: true`, `sameSite: 'None'`, `maxAge: 3600000`).
- **Login (`POST /user/login`)**: Finds user by `emailId`, compares password with `bcrypt.compare`, issues 1h JWT in `token` cookie.
- **Logout (`POST /user/logout`)**: Writes `token:<jwt>` to Redis with `expireAt(payload.exp)` and clears `token` cookie.
- **Password Reset**: Not found.
- **RBAC**:
  - `userMiddleware` (`src/middleware/userMiddleware.js`): Verifies JWT, checks Redis blacklist, verifies user exists in MongoDB.
  - `adminMiddleware` (`src/middleware/adminMiddleware.js`): Same checks plus `payload.role != 'admin'` (`401`) and DB `user.role !== 'admin'` (`403`).
- **Ownership Checks**: `submittedproblem` and `deleteProfile` scope queries to `req.user._id`.

### Security Gaps
1. **Mass assignment**: `register` and `adminRegister` (`src/controllers/userAuthenticate.js#L15`, `#L116`) pass raw `req.body` to `User.create(req.body)` (e.g., `problemSolved` can be pre-populated; `adminRegister` can create any role).
2. **Cookie flags on local HTTP**: `secure: true, sameSite: 'None'` may be rejected over non-HTTPS local origins depending on client/browser.
3. **No logout on account deletion**: `deleteProfile` does not clear the `token` cookie or blacklist the JWT in Redis (though `userMiddleware` rejects deleted users via `User.findById`).
4. **No brute-force protection**: Login/register endpoints have no rate limiting or account lockout.

---

## 6. CODE EXECUTION

- **Engine**: Judge0 CE (`https://ce.judge0.com`) called via `axios` in `src/utils/problemUtility.js`.
- **Supported Languages**: `cpp` (`54`), `java` (`62`), `javascript` (`102`) in `getLanguageById`.
- **Execution Flows**:
  - **Dry Run (`POST /submission/run/:id`)**: Submits `visibleTestCases` via `submitBatch`, polls `submitToken`, returns per-test `stdin`, `expected_output`, `stdout`, `status_id` without DB writes.
  - **Formal Submit (`POST /submission/submit/:id`)**: Inserts `Submission` (`pending`), submits `hiddenTestCases`, polls `submitToken`, updates `Submission` and `User.problemSolved`, returns `201` verdict.
  - **Problem Authoring (`createProblem`, `updateProblem`)**: Runs each `referenceSolution` against `visibleTestCases`; rejects problem save if any test has `status_id !== 3`.
- **Polling, Timeouts, Limits**:
  - Fixed 1-second polling (`waiting(1000)`), `MAX_TRIES = 15` (throws `'Judge0 polling timed out after 15 attempts'`). Note: `README.md` inaccurately calls this exponential polling.
  - No `cpu_time_limit` or `memory_limit` parameters are sent; relies on Judge0 CE defaults.
  - No `axios` timeout or retry on transient `429`/`5xx` errors.
  - If Judge0 fails mid-submission, the `Submission` document remains stuck in `status: 'pending'`.
- **Verdict & Bug Analysis**:
  - `submitCode` (`src/controllers/userSubmission.js#L69-L77`) maps Judge0 `status_id === 4` (which in Judge0 is *Wrong Answer*) to `status = 'error'`, and all other non-3 statuses (Compile Error, Runtime Error, TLE) to `status = 'wrong'`.
  - `submitCode` (`#L91-L94`) pushes `problemId` to `req.user.problemSolved` even when `status !== 'accepted'`.
  - `runCode` (`#L162`) reads `test.status.id === 3`, whereas `submitCode` reads `test.status_id === 3`.
- **Sandboxing & Abuse Risks**:
  - Execution is sandboxed externally by Judge0 CE, not on the Node.js host.
  - **Risk**: No per-user rate limiting on `/submission/run/:id` or `/submission/submit/:id` — an authenticated user can spam Judge0 CE, exhausting shared public quota or tying up Node.js connections.
  - **Risk**: `createProblem`/`updateProblem` only verify `referenceSolution` against `visibleTestCases`, not `hiddenTestCases`.

---

## 7. AI INTEGRATION

- **Active Provider & Model**: Groq (`groq-sdk`) using `openai/gpt-oss-20b` in `src/controllers/groqDoubtSolver.js` (mounted at `POST /ai/chat`).
- **Inactive Provider & Model**: Google Gemini (`@google/genai`) using `gemini-3.8-flash` in `src/controllers/solveDoubt.js` (not imported by any route).
- **Prompt & Context**:
  - System prompt embeds `title`, `description`, `testCases` (`JSON.stringify`), `startCode`, `userCode`, `language`, plus pedagogical/Markdown rules.
  - Conversation history: validates `messages` is non-empty and `<= 50` items, maps `role: 'model'` -> `'assistant'`, slices to the last 12 messages (`recentMessages`).
- **Controls & Streaming**:
  - `temperature: 0.3`, `max_completion_tokens: 700`, `stream: true`.
  - Streams over `text/plain; charset=utf-8` with `X-Accel-Buffering: no`.
  - Attaches `AbortController` to `res.on('close')` to cancel upstream Groq inference if the client disconnects.
  - **Missing**: No per-user rate limiting, no token/cost accounting, no caching, no fallback to Gemini (contrary to `README.md`).
- **Output Validation**: None. Streamed chunks are written directly to `res.write(content)`. Prompt injection via `userCode`, `title`, or `messages` is unmitigated.

---

## 8. CODE QUALITY AND SECURITY

- **Type Safety & Validation**: No TypeScript, no JSDoc types, no schema validation library (e.g., Zod/Joi). Input validation relies on `src/utils/validate.js` (registration only), Mongoose schemas, and ad-hoc `if` checks.
- **Test Coverage**: 0% (no test files; `npm test` is a placeholder).
- **Error Handling & Logging**: `console.log`/`console.error` only. Controllers leak internal `error.message` or raw `error` strings (`register`, `adminRegister`, `updateProblem`, `getProblemById`, `userMiddleware`, `adminMiddleware`).
- **Security Risks**:
  - **Hardcoded Secrets**: `src/config/redis.js` contains hardcoded Redis credentials; `src/utils/validate.js#L23` contains a commented-out API key literal.
  - **Mass Assignment**: `register`, `adminRegister`, and `updateProblem` (`{ ...req.body }`, allowing `problemCreator` overwrite).
  - **Trusting Client Media URL**: `saveVideoMetadata` (`src/controllers/videoSection.js#L104`) saves `secureUrl` from `req.body` instead of `cloudinaryResource.secure_url`.
  - **No Rate Limiting / Security Headers**: No `express-rate-limit`, no `helmet`, no request size limits beyond Express defaults.
  - **CORS**: Hardcoded to `http://localhost:5173` (`src/index.js#L17`).
- **Performance Concerns**:
  - `getAllProblem` fetches the entire `Problem` collection without pagination.
  - `createProblem` / `updateProblem` verify reference solutions sequentially across languages.
  - `SolutionVideo` lacks an index on `problemId`.
  - `Submission` polling blocks HTTP handlers for up to ~15s.
- **Dead Code & Unfinished Work**:
  - `src/controllers/solveDoubt.js` (unmounted Gemini controller).
  - `pagination.md` (unintegrated pagination snippet).
  - Commented-out `GET /getProfile` in `src/routes/userAuth.js`.
  - Commented-out `findOneAndDelete` hook in `src/models/user.js`.
  - Commented-out `userModel` / `refPath` in `src/models/submission.js`.
  - Commented-out Redis connection snippet in `src/config/redis.js`.

---

## 9. FEATURE GAPS

- **Backend Features Not Exposed via API**:
  - `src/controllers/solveDoubt.js` (Gemini AI doubt solver).
  - `pagination.md` (problem list pagination).
- **Incomplete / Quirky Endpoints**:
  - `GET /user/getProfile` is commented out in `src/routes/userAuth.js`.
  - `GET /problem/getallproblem` returns `404` instead of `200` with `[]` when no problems exist.
  - `DELETE /video/delete/:problemId` does not validate `problemId` format and ignores `userId`.
- **Common Platform Features Missing**:
  - Password reset / forgot password / email verification.
  - Problem pagination, search, difficulty/tag filtering.
  - Custom test case input for `runCode`.
  - User profile editing & public stats/leaderboard.
  - OAuth login (suggested by `CLIENT_ID`/`CLIENT_SECRET` in `.env` and commented `Googleuser` in `src/models/submission.js`, but unimplemented).

---

## 10. AI ASSISTANT RULES ("Rules for AI Assistants")

- **Naming & Folder Conventions**:
  - CommonJS (`require` / `module.exports`).
  - Place routers in `src/routes/`, handlers in `src/controllers/`, Mongoose models in `src/models/`, auth guards in `src/middleware/`, shared helpers in `src/utils/`, and connections in `src/config/`.
- **Validation & Error Response Conventions**:
  - Always validate `mongoose.isValidObjectId(id)` on route params (`:id`, `:pid`, `:problemId`) before querying.
  - Explicitly whitelist `req.body` fields instead of spreading `req.body` into `Model.create` or `findByIdAndUpdate`.
  - Return consistent JSON `{ message, error? }` rather than mixing `res.send(string)` and `res.json(...)`, and do not expose raw `error.message` in `500` responses.
- **Database & Migration Rules**:
  - Define indexes explicitly on schemas (e.g., `submissionSchema.index(...)`).
  - Keep Mongoose model names lowercase singular (`'user'`, `'problem'`, `'submission'`, `'solutionVideo'`) to match existing `ref` strings.
  - Check cascade effects when deleting `User`, `Problem`, or `SolutionVideo`.
- **Verification Commands**:
  - Syntax check: `node --check src/index.js` (and modified files).
  - Start server locally: `npm start` (requires valid `.env` with MongoDB, Redis, Groq, Cloudinary).
  - Automated tests: Currently none (`npm test` is a stub).
- **Files Not to Edit Casually**:
  - `src/middleware/userMiddleware.js` and `src/middleware/adminMiddleware.js` (every protected route depends on `req.user` and Redis blacklist format `token:<token>`).
  - `src/utils/problemUtility.js` (shared by `userProblems.js` and `userSubmission.js`).
  - `src/models/*.js` (schema changes affect all controllers and existing MongoDB documents).
- **Common Mistakes an AI Agent Is Likely to Make**:
  - Using ESM `import/export` in a CommonJS codebase.
  - Assuming `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASS` env vars are wired up (they are not — `src/config/redis.js` hardcodes them).
  - Assuming `solveDoubt.js` is the active AI controller (it is `groqDoubtSolver.js`).
  - Assuming `README.md` is 100% accurate (it claims exponential polling and Gemini fallback, neither of which exists in code).
  - Misspelling `emailId` as `email` or `problemSolved` as `solvedProblems`.
- **Definition of Done for a Typical API Feature**:
  1. Route added in `src/routes/*` with appropriate `userMiddleware` or `adminMiddleware`.
  2. Input validation + ObjectId validation + whitelisted fields in controller.
  3. Consistent JSON status codes and error handling (no leaked stack/raw errors).
  4. Relevant Mongoose indexes added if querying new fields.
  5. Verified with `node --check` and manual HTTP request testing against `npm start`.

---

## 11. NEXT STEPS

Top 10 highest-value backend improvements ranked by impact-to-effort:

| Rank | Improvement | Impact / Effort | Files Likely Affected |
| :---: | :--- | :--- | :--- |
| **1** | **Remove hardcoded Redis credentials & commented API key; wire `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASS`** (and rotate exposed credentials) | Critical Security / Very Low | `src/config/redis.js`, `src/utils/validate.js` |
| **2** | **Fix `submitCode` bugs**: only push to `problemSolved` when `status === 'accepted'` (use `$addToSet`), and fix Judge0 `status_id` mapping (`4` = Wrong Answer, not error) | High Correctness / Very Low | `src/controllers/userSubmission.js` |
| **3** | **Eliminate mass assignment** in `register`, `adminRegister`, and `updateProblem` by explicitly whitelisting fields | High Security / Low | `src/controllers/userAuthenticate.js`, `src/controllers/userProblems.js` |
| **4** | **Add rate limiting & `helmet`**, especially on `/user/login`, `/user/register`, `/submission/*`, and `/ai/chat` | High Security & Cost Control / Low | `src/index.js`, `package.json` |
| **5** | **Parameterize CORS origin** via `process.env` instead of hardcoding `http://localhost:5173` | High Deployability / Very Low | `src/index.js`, `.env.example` |
| **6** | **Add `mongoose.isValidObjectId` checks & global error-handling middleware** with consistent JSON error responses | High Reliability / Medium | `src/index.js`, `src/controllers/*.js` |
| **7** | **Implement pagination, filtering, and indexing** on `GET /problem/getallproblem` (using `pagination.md` pattern) | High Performance / Low | `src/controllers/userProblems.js`, `src/models/problems.js` |
| **8** | **Fix `SolutionVideo` integrity**: add unique index on `problemId`, use `cloudinaryResource.secure_url` instead of `req.body.secureUrl`, and handle `deleteProblem` Cloudinary cleanup | Medium-High Integrity / Low | `src/models/solutionVideo.js`, `src/controllers/videoSection.js`, `src/controllers/userProblems.js` |
| **9** | **Add `axios` timeouts, Judge0 resource limits, and pending-submission error recovery** in `problemUtility.js` & `userSubmission.js` | High Reliability / Medium | `src/utils/problemUtility.js`, `src/controllers/userSubmission.js` |
| **10** | **Add automated test suite (Jest/Vitest + Supertest) & ESLint**, and remove/wire dead code (`solveDoubt.js`, `pagination.md`) | High Maintainability / Medium-High | `package.json`, `src/controllers/solveDoubt.js`, `pagination.md` |
