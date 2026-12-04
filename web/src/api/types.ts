// API contract for Nestly (PG CRM). Single source of truth shared by the Jolt backend
// (Java records mirror these shapes, same JSON field names) and the React UI.
// All endpoints are under /api, JSON in and out unless noted. Ids are integers.
// Dates: "YYYY-MM-DD". Times: "HH:mm" (24h, PG local time = Asia/Kolkata). Instants: ISO-8601 UTC.
// Money: integer rupees.
//
// Errors are application/problem+json:
//   { status: number, title: string, detail?: string, code?: ErrorCode, errors?: Record<string,string> }
// 422 carries field `errors`. Cross-PG ids always give 404 (never 403).

export type ErrorCode =
  | "DEVICE_PENDING" // login from a new device; an approval request now exists
  | "DEVICE_REJECTED" // the latest request for this device was rejected
  | "BAD_CREDENTIALS"
  | "ACCOUNT_INACTIVE"
  | "PG_SUSPENDED"
  | "INVALID_INVITE"
  | "MEAL_LOCKED" // change after the meal's cut-off
  | "SLOT_TAKEN" // hub booking overlaps
  | "DUPLICATE_UTR"
  | "ALREADY_VOTED"
  | "POLL_CLOSED"
  | "INVALID_STATE" // e.g. complaint transition not allowed
  | "ROOM_FULL"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT";

export interface Problem {
  status: number;
  title: string;
  detail?: string;
  code?: ErrorCode;
  errors?: Record<string, string>;
}

// ---------------------------------------------------------------- roles
export type Role = "PLATFORM_ADMIN" | "PG_OWNER" | "PG_MANAGER" | "KITCHEN_STAFF" | "RESIDENT";
// "Admin" in the UI = PG_OWNER or PG_MANAGER.

// ---------------------------------------------------------------- auth + device binding
// Device binding: the browser creates a NON-extractable ECDSA P-256 key pair (WebCrypto,
// stored in IndexedDB). publicKey = base64 of the SPKI export. To log in:
//   1. POST /api/auth/challenge            -> ChallengeRes
//   2. signature = base64(ECDSA-SHA256 over UTF-8 bytes of nonce)   (WebCrypto's raw r||s format)
//   3. POST /api/auth/login | /join | /public/signup with DeviceProof
export interface ChallengeRes { nonce: string; expiresAt: string }
export interface DeviceProof {
  publicKey: string; // base64 SPKI
  nonce: string;
  signature: string; // base64, 64 bytes r||s
  label: string; // e.g. "Chrome on Android" (from userAgent), max 80 chars
}

export interface LoginReq {
  loginId: string; // member code like "SRV-0042" (case-insensitive) OR platform-admin email
  password: string;
  device?: DeviceProof; // required for every role except PLATFORM_ADMIN
}
// Success: 200 AuthRes, plus an HttpOnly refresh cookie.
// New device: 403 Problem{code:"DEVICE_PENDING"} (request created/reused, show "ask your manager").
export interface AuthRes { accessToken: string; me: Me }

export interface JoinReq {
  // Account activation with the one-time invite code an admin handed out.
  inviteCode: string; // 8 chars
  password: string; // min 8
  displayName?: string; // optional nickname shown to other residents
  device: DeviceProof;
}

export interface SignupReq {
  // Self-serve: create a PG and its owner account.
  pgName: string;
  pgCode: string; // 2-5 uppercase letters, unique; prefix of member codes
  ownerName: string;
  ownerPhone: string;
  ownerEmail?: string;
  password: string; // min 8
  device: DeviceProof;
}
// -> 201 AuthRes. The owner's member code is `${pgCode}-0001`.

// POST /api/auth/refresh  (cookie) -> AuthRes | 401
// POST /api/auth/logout   -> 204

export interface PgBrand {
  id: number;
  name: string;
  code: string;
  accent: string; // "#RRGGBB"
  city?: string;
}

export interface Me {
  id: number; // member id (0 for platform admin)
  memberCode: string; // "SRV-0042" ("" for platform admin)
  fullName: string;
  displayName: string;
  role: Role;
  pg: PgBrand | null; // null for platform admin
  room: string | null; // room label if allotted
  deviceLabel: string | null;
}

// ---------------------------------------------------------------- platform admin
export interface PgSummary extends PgBrand {
  status: "ACTIVE" | "SUSPENDED";
  ownerName: string;
  residents: number;
  createdAt: string;
}
// GET  /api/platform/pgs                       -> PgSummary[]
// PATCH /api/platform/pgs/:id {status}         -> PgSummary
// GET  /api/platform/device-requests           -> DeviceRequest[]   (owners only)
// POST /api/platform/device-requests/:id/approve|reject -> DeviceRequest

// ---------------------------------------------------------------- PG settings (branding, rules)
export type Meal = "BREAKFAST" | "LUNCH" | "DINNER";
export type Weekday = "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT" | "SUN";

export interface MealCutoff {
  // A meal on date D locks at (D + dayOffset) at time. e.g. breakfast {dayOffset:-1,time:"22:00"}
  dayOffset: 0 | -1;
  time: string;
}
export interface PgSettings {
  name: string;
  accent: string;
  city: string;
  address: string;
  upiId: string; // shown on the rent page
  rentDueDay: number; // 1-28
  mealCutoffs: Record<Meal, MealCutoff>;
  mealCostPerPlate: number; // rupees, for "money saved" stats
  wifiName: string;
  wifiPassword: string; // visible to members of this PG only
  quietHours: string; // free text e.g. "22:00-07:00"
  houseRules: string; // free text / markdown-lite
}
// GET /api/pg/settings -> PgSettings   (any member)
// PUT /api/pg/settings PgSettings -> PgSettings  (owner; manager may too)

// ---------------------------------------------------------------- members
export interface MemberPublic {
  // What everyone in the PG can see. NEVER phone/email/address.
  id: number;
  memberCode: string;
  displayName: string;
  role: Role;
  room: string | null;
}
export interface MemberPii {
  phone: string;
  email: string;
  homeAddress: string;
  emergencyContact: string;
  idProofType: string; // "Aadhaar" | "PAN" | ...
  idProofNumber: string;
}
export interface MemberAdmin extends MemberPublic {
  fullName: string;
  status: "INVITED" | "ACTIVE" | "INACTIVE";
  monthlyRent: number;
  joinedOn: string | null;
  deviceLabel: string | null;
  pii: MemberPii;
}
export interface CreateMemberReq extends Partial<MemberPii> {
  fullName: string;
  displayName?: string;
  role: "RESIDENT" | "PG_MANAGER" | "KITCHEN_STAFF"; // manager only by owner
  phone: string;
  monthlyRent?: number;
  roomId?: number; // optional allotment at creation
}
export interface CreateMemberRes { member: MemberAdmin; inviteCode: string }
// GET  /api/members                         -> MemberPublic[]  (any member; active only)
// GET  /api/manage/members                  -> MemberAdmin[]   (owner/manager)
// POST /api/manage/members CreateMemberReq  -> 201 CreateMemberRes
// PATCH /api/manage/members/:id Partial<CreateMemberReq & {status:"ACTIVE"|"INACTIVE"}> -> MemberAdmin
// POST /api/manage/members/:id/invite       -> {inviteCode}  (new one-time code; also resets password+devices)
// POST /api/manage/members/:id/reset-device -> 204 (revokes devices; next login binds the new device)
// GET  /api/me                              -> Me
// GET  /api/me/profile                      -> MemberAdmin (own record incl. own PII)
// PATCH /api/me/profile {displayName}       -> Me
// POST /api/me/password {current, next}     -> 204

// ---------------------------------------------------------------- devices
export interface DeviceRequest {
  id: number;
  member: MemberPublic;
  label: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
  decidedAt: string | null;
}
// GET  /api/manage/device-requests?status=PENDING -> DeviceRequest[]
// POST /api/manage/device-requests/:id/approve    -> DeviceRequest  (old device revoked, sessions ended)
// POST /api/manage/device-requests/:id/reject     -> DeviceRequest
// Approver: RESIDENT/KITCHEN -> owner or manager; PG_MANAGER -> owner; PG_OWNER -> platform admin.

// ---------------------------------------------------------------- rooms + allotment
export interface Room {
  id: number;
  label: string; // "A-101"
  floor: number;
  kind: "AC" | "NON_AC";
  capacity: number; // beds
  rentPerBed: number;
  occupants: MemberPublic[];
}
export interface RoomReq { label: string; floor: number; kind: "AC" | "NON_AC"; capacity: number; rentPerBed: number }
// GET    /api/rooms                  -> Room[] (any member)
// POST   /api/manage/rooms RoomReq   -> 201 Room
// PATCH  /api/manage/rooms/:id       -> Room
// DELETE /api/manage/rooms/:id       -> 204 (409 if occupied)
// POST   /api/manage/allotments {memberId, roomId} -> Room   (moves the member if already allotted; 409 ROOM_FULL)
// POST   /api/manage/allotments/vacate {memberId}  -> 204
export interface AllotmentHistory { memberId: number; displayName: string; room: string; from: string; to: string | null }
// GET    /api/manage/allotments/history?memberId= -> AllotmentHistory[]

// ---------------------------------------------------------------- files (photos, receipts)
// POST /api/files  multipart/form-data, field "file" (jpeg/png/webp/pdf, <= 1 MB; the UI
//   downsizes images before upload) -> 201 FileRef
// GET  /api/files/:id -> the bytes (uploader or owner/manager; complaint photos also visible to
//   kitchen? no: only uploader + admins)
export interface FileRef { id: number; contentType: string; size: number }

// ---------------------------------------------------------------- complaints
export type ComplaintCategory = "PLUMBING" | "ELECTRICAL" | "FOOD" | "CLEANING" | "WIFI" | "FURNITURE" | "SECURITY" | "OTHER";
export type ComplaintStatus = "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED";
export interface Complaint {
  id: number;
  category: ComplaintCategory;
  title: string;
  description: string;
  priority: "LOW" | "MEDIUM" | "HIGH";
  status: ComplaintStatus;
  raisedBy: MemberPublic;
  assignee: MemberPublic | null;
  photoFileId: number | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  commentCount: number;
}
export interface ComplaintComment { id: number; author: MemberPublic; body: string; createdAt: string; statusChange: ComplaintStatus | null }
export interface ComplaintDetail extends Complaint { comments: ComplaintComment[] }
// GET  /api/complaints?status=&category=  -> Complaint[] (resident: own only; admins: all)
// POST /api/complaints {category,title,description,priority,photoFileId?} -> 201 Complaint
// GET  /api/complaints/:id                -> ComplaintDetail
// POST /api/complaints/:id/comments {body} -> ComplaintComment
// POST /api/complaints/:id/status {status, note?} -> ComplaintDetail
//   admins: OPEN->IN_PROGRESS->RESOLVED, any->CLOSED; raiser: RESOLVED->CLOSED (confirm) or
//   RESOLVED->OPEN (reopen, within 3 days of resolvedAt). Else 409 INVALID_STATE.
// POST /api/complaints/:id/assign {memberId} -> Complaint (admins; assignee must be staff/admin)

// ---------------------------------------------------------------- meals (food-waste prevention)
export type MealStatus = "IN" | "OUT";
export type MealSource = "DEFAULT" | "PATTERN" | "OVERRIDE" | "LEAVE";
export interface MealCell { status: MealStatus; source: MealSource; locked: boolean }
export interface MealDay { date: string; meals: Record<Meal, MealCell> }
export type WeeklyPattern = Record<Weekday, Record<Meal, boolean>>; // true = eating at PG
export interface MyMeals { days: MealDay[]; pattern: WeeklyPattern; cutoffs: Record<Meal, MealCutoff> }
// Resolution order per (date, meal): LEAVE (OUT) > OVERRIDE > PATTERN > DEFAULT (IN).
// GET    /api/meals/me?from=&to=          -> MyMeals (max 31 days; default today..+6)
// PUT    /api/meals/me/pattern WeeklyPattern -> MyMeals (affects only unlocked cells)
// PUT    /api/meals/me/override {date, meal, status} -> MealDay  (409 MEAL_LOCKED)
export interface Leave { id: number; from: string; to: string; reason: string; createdAt: string }
// GET    /api/meals/me/leaves             -> Leave[] (upcoming + last 30 days)
// POST   /api/meals/me/leaves {from,to,reason} -> 201 Leave (locked meals inside it stay as they were)
// DELETE /api/meals/me/leaves/:id         -> 204
export interface HeadcountMeal { in: number; out: number; total: number; locked: boolean; outList?: MemberPublic[] }
export interface Headcount { date: string; meals: Record<Meal, HeadcountMeal> }
// GET /api/meals/headcount?date=  -> Headcount (owner/manager/kitchen; outList only for them)
export interface MealStats { days: number; platesSkipped: number; estimatedSavings: number; byMeal: Record<Meal, number> }
// GET /api/meals/stats?days=30   -> MealStats (owner/manager/kitchen)

// ---------------------------------------------------------------- rent
export type DueStatus = "DUE" | "PARTIAL" | "PAID";
export interface RentDue {
  id: number;
  member: MemberPublic;
  period: string; // "2026-12"
  amount: number;
  paid: number; // sum of APPROVED payments
  status: DueStatus;
  dueDate: string;
  note: string;
}
export type PaymentStatus = "PENDING" | "APPROVED" | "REJECTED";
export interface RentPayment {
  id: number;
  dueId: number;
  member: MemberPublic;
  period: string;
  amount: number;
  method: "UPI" | "CASH" | "BANK_TRANSFER" | "CHEQUE";
  utr: string; // UPI/bank reference, "" for cash
  paidOn: string;
  proofFileId: number; // screenshot of UPI or photo of the hard-copy receipt
  status: PaymentStatus;
  rejectReason: string | null;
  reviewedBy: MemberPublic | null;
  createdAt: string;
}
export interface MyRent { dues: RentDue[]; payments: RentPayment[]; upiId: string; outstanding: number }
// GET  /api/rent/me                               -> MyRent
// POST /api/rent/payments {dueId, amount, method, utr, paidOn, proofFileId} -> 201 RentPayment (409 DUPLICATE_UTR)
// GET  /api/manage/rent/payments?status=PENDING   -> RentPayment[]
// POST /api/manage/rent/payments/:id/approve      -> RentPayment
// POST /api/manage/rent/payments/:id/reject {reason} -> RentPayment
// GET  /api/manage/rent/dues?period=&status=      -> RentDue[]
// POST /api/manage/rent/generate {period}         -> {created: number} (one due per allotted active resident; idempotent)
// POST /api/manage/rent/dues {memberId, period, amount, note} -> 201 RentDue (extra charge)

// ---------------------------------------------------------------- menu, voting, feedback
export interface MenuItem { day: Weekday; meal: Meal; dishes: string }
export interface WeekMenu { weekStart: string; items: MenuItem[] } // weekStart is a Monday
// GET /api/menu?weekStart=   -> WeekMenu (default current week)
// PUT /api/manage/menu WeekMenu -> WeekMenu (owner/manager/kitchen)
export interface PollOption { id: number; label: string; votes: number }
export interface Poll {
  id: number;
  question: string;
  options: PollOption[];
  closesAt: string;
  status: "OPEN" | "CLOSED";
  myVote: number | null;
  totalVotes: number;
  createdBy: MemberPublic;
}
// GET  /api/menu/polls                 -> Poll[] (open first)
// POST /api/manage/menu/polls {question, options: string[], closesAt} -> 201 Poll
// POST /api/menu/polls/:id/vote {optionId} -> Poll  (one vote per member; changing vote allowed while open)
// POST /api/manage/menu/polls/:id/close   -> Poll
export interface FeedbackReq { date: string; meal: Meal; rating: 1 | 2 | 3 | 4 | 5; comment?: string }
export interface Feedback { id: number; date: string; meal: Meal; rating: number; comment: string; by: MemberPublic; createdAt: string }
// POST /api/menu/feedback FeedbackReq -> Feedback (upsert per member+date+meal; date <= today)
// GET  /api/menu/feedback/me          -> Feedback[] (last 30)
export interface FeedbackSummary { date: string; meal: Meal; dishes: string; avg: number; count: number; comments: Feedback[] }
// GET  /api/menu/feedback/summary?from=&to= -> FeedbackSummary[] (owner/manager/kitchen)

// ---------------------------------------------------------------- hubs (workspace + play area)
export type Hub = "WORKSPACE" | "PLAY";
export interface HubResource {
  id: number;
  hub: Hub;
  name: string; // "Desk 3", "Meeting room", "Carrom", "Table tennis", "PS5"
  kind: string; // free text tag: DESK | MEETING_ROOM | BOARD_GAME | SPORT | CONSOLE ...
  capacity: number;
  description: string;
  active: boolean;
}
export interface HubBooking {
  id: number;
  resourceId: number;
  resourceName: string;
  member: MemberPublic;
  date: string;
  start: string; // "HH:mm"
  end: string;
  note: string;
}
// hub path segment is lowercase: "workspace" | "play"
// GET    /api/hubs/:hub/resources               -> HubResource[]
// POST   /api/manage/hubs/:hub/resources {name,kind,capacity,description} -> 201 HubResource
// PATCH  /api/manage/hubs/:hub/resources/:id    -> HubResource
// GET    /api/hubs/:hub/bookings?date=          -> HubBooking[]
// POST   /api/hubs/:hub/bookings {resourceId,date,start,end,note?} -> 201 HubBooking (409 SLOT_TAKEN; max 4h; 15-min grid)
// DELETE /api/hubs/:hub/bookings/:id            -> 204 (own, or admins)
// Workspace info (wifi, quiet hours) comes from GET /api/pg/settings.

export type TournamentStatus = "REGISTRATION" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export interface Tournament {
  id: number;
  name: string;
  game: string; // "Carrom", "FIFA 26" ...
  description: string;
  status: TournamentStatus;
  maxPlayers: number;
  registrationClosesAt: string;
  startsAt: string;
  createdBy: MemberPublic;
  participants: MemberPublic[];
  registered: boolean; // current member
  winner: MemberPublic | null;
}
export interface Match {
  id: number;
  round: number; // 1 = first round
  slot: number; // position within round
  p1: MemberPublic | null; // null = bye / TBD
  p2: MemberPublic | null;
  winner: MemberPublic | null;
  score: string;
}
export interface TournamentDetail extends Tournament { matches: Match[]; rounds: number }
// GET  /api/tournaments                     -> Tournament[]
// POST /api/tournaments {name, game, description, maxPlayers, registrationClosesAt, startsAt} -> 201 Tournament (any member; creator + admins manage)
// GET  /api/tournaments/:id                 -> TournamentDetail
// POST /api/tournaments/:id/register        -> Tournament
// DELETE /api/tournaments/:id/register      -> Tournament
// POST /api/tournaments/:id/start           -> TournamentDetail (creator/admin; single-elimination, random seeding, byes auto-advance)
// POST /api/tournaments/:id/matches/:matchId/result {winnerId, score} -> TournamentDetail (creator/admin)
// POST /api/tournaments/:id/cancel          -> Tournament
export interface LeaderRow { member: MemberPublic; titles: number; matchWins: number }
// GET  /api/tournaments/leaderboard         -> LeaderRow[]

// ---------------------------------------------------------------- chat
export interface ChatChannel {
  id: number;
  kind: "GENERAL" | "ANNOUNCEMENTS" | "DM";
  name: string; // "general", "announcements", or the other member's displayName for DMs
  other: MemberPublic | null; // DMs
  lastMessage: ChatMessage | null;
  unread: number;
}
export interface ChatMessage { id: number; channelId: number; author: MemberPublic; body: string; createdAt: string }
// GET  /api/chat/channels                  -> ChatChannel[]
// POST /api/chat/dm {memberId}             -> ChatChannel (get or create)
// GET  /api/chat/channels/:id/messages?before=<messageId>&limit=50 -> ChatMessage[] (oldest first)
// POST /api/chat/channels/:id/messages {body} -> 201 ChatMessage (announcements: owner/manager only; body <= 2000)
// POST /api/chat/channels/:id/read         -> 204 (marks read up to latest)
// Live updates (SSE): POST /api/chat/stream-ticket -> {ticket}  (single use, 60 s)
//   then new EventSource(`/api/chat/stream?ticket=${ticket}`); event name "message", data = ChatMessage.
//   Reconnect = fetch a new ticket.

// ---------------------------------------------------------------- dashboard
export interface Dashboard {
  role: Role;
  // admin fields (owner/manager)
  occupancy?: { beds: number; occupied: number };
  pendingPayments?: number;
  pendingDevices?: number;
  openComplaints?: number;
  outstandingRent?: number;
  // kitchen + admin
  tomorrowHeadcount?: Headcount;
  todayHeadcount?: Headcount;
  // resident
  myOutstanding?: number;
  myTodayMeals?: MealDay;
  myOpenComplaints?: number;
  // everyone
  announcements: ChatMessage[]; // latest 3
  openPolls: number;
  upcomingTournaments: number;
}
// GET /api/dashboard -> Dashboard

// ---------------------------------------------------------------- audit
export interface AuditEntry { id: number; actor: MemberPublic | null; action: string; detail: string; createdAt: string }
// GET /api/manage/audit?limit=100 -> AuditEntry[] (owner/manager)

// GET /api/health -> {status:"UP"} (no auth)
