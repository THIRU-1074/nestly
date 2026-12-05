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
  | "CONFLICT"
  | "INSUFFICIENT_STOCK"; // inventory USE/WASTE would take stock below 0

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
export interface AuthRes {
  accessToken: string;
  me: Me;
  // Password sign-in only: the member's password-wrapped key, so the browser unwraps it right away
  // (null on refresh / for the platform admin / for a member with no key yet: the browser makes one).
  memberKey?: MemberKeyRecord | null;
}

export interface JoinReq {
  // Account activation with the one-time invite code an admin handed out.
  inviteCode: string; // 8 chars
  password: string; // min 10 (it also protects the member key against offline guessing)
  displayName?: string; // optional nickname shown to other residents
  device: DeviceProof;
  memberKey: NewMemberKey; // made by the browser; replaces any older key of this member
}

export interface SignupReq {
  // Self-serve: create a PG and its owner account. Every key is made in the browser.
  pgName: string;
  pgCode: string; // 2-5 uppercase letters, unique; prefix of member codes
  ownerName: string;
  password: string; // min 10
  device: DeviceProof;
  memberKey: NewMemberKey;
  pgKey: NewPgKey; // ownerGrant wraps the PG key to memberKey
  ownerPii?: SealedPiiReq; // the owner's phone/email, encrypted. Plaintext ownerPhone/ownerEmail -> 422.
}
// -> 201 AuthRes. The owner's member code is `${pgCode}-0001`.

// ---------------------------------------------------------------- end-to-end encryption
// Owner-held keys: the server stores public keys, ciphertext and wrapped keys only, so the database,
// logs and environment cannot read residents' PII, uploaded files or DMs. Format (web/src/crypto and
// dev.thiru.nestly.crypto.E2e share it); every binary field is standard base64:
//   Sealed       {v:1, k?, iv, ct}  AES-256-GCM (12-byte IV, tag appended), k = DM key generation
//   KeyWrap      {to, epk, salt, iv, ct}  a 32-byte secret for one P-256 key: ephemeral ECDH,
//                HKDF-SHA256(salt, info "nestly-wrap-v1"), AES-256-GCM. to = recipient key id
//   PasswordWrap {v:1, kdf:"PBKDF2-SHA256", iter:600000, salt, iv, ct}
// Public keys are base64 SPKI (P-256). keyId = hex of the first 16 bytes of SHA-256(SPKI). A private
// key travels only as its 32-byte scalar d, inside a wrap.
export interface Sealed { v: 1; k?: number | null; iv: string; ct: string }
export interface KeyWrap { to: string; epk: string; salt: string; iv: string; ct: string }
export interface PasswordWrap { v: 1; kdf: 'PBKDF2-SHA256'; iter: number; salt: string; iv: string; ct: string }
export interface PublicKeyRef { keyId: string; publicKey: string }
export interface NewMemberKey { publicKey: string; privateWrap: PasswordWrap }
export interface MemberKeyRecord { keyId: string; publicKey: string; privateWrap: PasswordWrap }
export interface NewPgKey { publicKey: string; recoveryWrap: PasswordWrap; ownerGrant: KeyWrap }
/** PII as the browser sends it: JSON of MemberPii sealed under a random content key. */
export interface SealedPiiReq { sealed: Sealed; pgWrap: KeyWrap; memberWrap?: KeyWrap | null }
/** PII as the API returns it: the content key wrapped to the PG key and (once added) the member. */
export interface SealedPii { sealed: Sealed; wraps: KeyWrap[] }

export interface KeyStatus {
  memberKey: MemberKeyRecord | null;
  pgKey: PublicKeyRef | null; // null: the PG has no key yet (created before encryption)
  grant: KeyWrap | null; // admins: the PG private key wrapped to my CURRENT member key
  admin: boolean;
}
export interface MaintenanceTodo {
  grants: { member: MemberPublic; key: PublicKeyRef }[]; // owners/managers without a current grant
  pii: { memberId: number; key: PublicKeyRef; pgWrap: KeyWrap }[]; // PII not yet wrapped to the member's key
  dms: { channelId: number; gen: number; memberId: number; key: PublicKeyRef; myWrap: KeyWrap }[]; // peer re-keyed
}
export interface WrapReq { memberId: number; memberKeyId: string; wrap: KeyWrap }
export interface RecoveryInfo { pgKey: PublicKeyRef; recoveryWrap: PasswordWrap; recoveryAt: string }
export interface KeyOverview {
  pgKey: PublicKeyRef | null;
  recoveryAt: string | null;
  youHaveAccess: boolean;
  admins: { member: MemberPublic; keyId: string | null; access: 'GRANTED' | 'PENDING' | 'NO_KEY' }[];
  piiRecords: number;
  piiAwaitingMember: number;
}
// GET  /api/keys/me                  -> KeyStatus (any member; platform admin 403)
// PUT  /api/keys/me NewMemberKey     -> KeyStatus (only when you have no key yet, else 409)
// GET  /api/keys/maintenance         -> MaintenanceTodo (grants/pii only for admins holding the PG key)
// POST /api/keys/grants WrapReq      -> 204 (admin with access; owner may grant self = recovery restore;
//                                       target must be an ACTIVE owner/manager; stale memberKeyId -> 409)
// POST /api/keys/pii-wraps WrapReq   -> 204 (admin with access)
// GET  /api/keys/overview            -> KeyOverview (owner/manager)
// GET  /api/keys/recovery            -> RecoveryInfo (owner)
// PUT  /api/keys/recovery {recoveryWrap} -> 204 (owner holding the PG key)
// POST /api/keys/pg NewPgKey         -> 201 KeyStatus (owner; only when the PG has no key)
// Deactivating a manager or changing their role deletes their grant. A new invite (password reset)
// deletes the member's key; their next join makes a new one. v1 never rotates the PG key.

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
  utilities: UtilityPolicy; // who pays electricity (EB) and internet
}
// GET /api/pg/settings -> PgSettings   (any member)
// PUT /api/pg/settings PgSettings -> PgSettings  (owner; manager may too)
//   `utilities` (or either half of it) may be omitted: the stored policy is kept. 422 field keys look
//   like "utilities.electricity.ratePerUnit".

// Utility billing policy. INCLUDED = the owner bears the cost, nothing is charged to residents.
export type ElectricityMode = "INCLUDED" | "METERED_PER_ROOM" | "SPLIT_EQUAL";
export type InternetMode = "INCLUDED" | "FIXED_PER_RESIDENT" | "SPLIT_EQUAL";
export interface UtilityPolicy {
  electricity: {
    mode: ElectricityMode;
    ratePerUnit: number; // rupees per kWh, 0-100, max 2 decimals; required (> 0) for METERED_PER_ROOM
    appliesTo: "ALL_ROOMS" | "AC_ROOMS"; // whose residents are charged
  };
  internet: {
    mode: InternetMode;
    monthlyPerResident: number; // rupees; required (> 0) for FIXED_PER_RESIDENT
  };
}
// Defaults: electricity {INCLUDED, 0, ALL_ROOMS}, internet {INCLUDED, 0}.

// ---------------------------------------------------------------- members
export interface MemberPublic {
  // What everyone in the PG can see. NEVER phone/email/address.
  id: number;
  memberCode: string;
  displayName: string;
  role: Role;
  room: string | null;
}
/** The plaintext inside SealedPii (exists only in the browser). Format checks live in the browser. */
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
  pii: SealedPii | null; // encrypted; null when no private details were entered
  key: PublicKeyRef | null; // the member's current public key (null before they first join)
}
export interface CreateMemberReq {
  fullName: string;
  displayName?: string;
  role: "RESIDENT" | "PG_MANAGER" | "KITCHEN_STAFF"; // manager only by owner
  monthlyRent?: number;
  roomId?: number; // optional allotment at creation
  pii?: SealedPiiReq; // wrapped to the PG key only (a new member has no key). Plaintext phone/email/... -> 422
}
export interface CreateMemberRes { member: MemberAdmin; inviteCode: string }
// GET  /api/members                         -> MemberPublic[]  (any member; active only)
// GET  /api/manage/members                  -> MemberAdmin[]   (owner/manager)
// POST /api/manage/members CreateMemberReq  -> 201 CreateMemberRes
// PATCH /api/manage/members/:id Partial<CreateMemberReq & {status:"ACTIVE"|"INACTIVE"}> -> MemberAdmin
//   pii replaces the whole record (wrap to the PG key, and to `key` when the member has one)
// POST /api/manage/members/:id/invite       -> {inviteCode}  (new one-time code; also resets password, devices and key)
// POST /api/manage/members/:id/reset-device -> 204 (revokes devices; next login binds the new device)
// GET  /api/me                              -> Me
// GET  /api/me/profile                      -> MemberAdmin (own record incl. own sealed PII)
// PATCH /api/me/profile {displayName}       -> Me
// POST /api/me/password {current, next, privateWrap} -> 204 (next: min 10; privateWrap = the same key
//   re-wrapped under `next`, required when you have a key)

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
  tags: string[]; // UPPER_SNAKE, e.g. ["ATTACHED_BATH","BALCONY"]; see ROOM_TAG_PRESETS
  occupants: MemberPublic[];
}
export interface RoomReq {
  label: string; floor: number; kind: "AC" | "NON_AC"; capacity: number; rentPerBed: number;
  tags?: string[]; // normalized server-side to UPPER_SNAKE ("attached bath" -> "ATTACHED_BATH"), duplicates dropped;
  //                  max 10 tags, each max 24 chars (422 errors.tags). On PATCH: omitted = unchanged, [] = clear.
}
// Suggestions for the tag picker; free-text tags are allowed too.
export const ROOM_TAG_PRESETS = [
  "ATTACHED_BATH", "COMMON_BATH", "BALCONY", "WINDOW", "GEYSER", "WARDROBE", "STUDY_TABLE", "FURNISHED",
  "SEMI_FURNISHED", "WIFI_STRONG",
] as const;
// GET    /api/rooms?kind=AC&tag=BALCONY -> Room[] (any member; both filters optional; tag is normalized
//                                           like RoomReq.tags; bad kind -> 422)
// POST   /api/manage/rooms RoomReq   -> 201 Room
// PATCH  /api/manage/rooms/:id       -> Room
// DELETE /api/manage/rooms/:id       -> 204 (409 if occupied)
// POST   /api/manage/allotments {memberId, roomId} -> Room   (moves the member if already allotted; 409 ROOM_FULL)
// POST   /api/manage/allotments/vacate {memberId}  -> 204
export interface AllotmentHistory { memberId: number; displayName: string; room: string; from: string; to: string | null }
// GET    /api/manage/allotments/history?memberId= -> AllotmentHistory[]

// ---------------------------------------------------------------- files (photos, receipts)
// Files are end-to-end encrypted. The browser checks type (magic bytes: jpeg/png/webp/pdf) and size
// (<= 1 MB; images are downsized first), then seals [u16 BE header length][header JSON {type,name}]
// [bytes] under a random key and uploads the ciphertext.
// POST /api/files  multipart/form-data, field "file" = ciphertext (<= 1 MB + 1 KB + 16), field
//   "envelope" = JSON FileEnvelope (must include a wrap to the PG key) -> 201 FileRef
//   no / bad envelope -> 415 (the server can no longer sniff magic bytes)
// GET  /api/files/:id -> SealedFile (uploader or owner/manager; others 404)
export interface FileRef { id: number; contentType: string; size: number; encrypted: boolean }
export interface FileEnvelope { v: 1; iv: string; wraps: KeyWrap[] }
export interface SealedFile { id: number; size: number; envelope: FileEnvelope; data: string /* base64 ciphertext */ }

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
// RENT = monthly rent, EXTRA = admin-added charge, EB / INTERNET = utility charges (see "utilities").
export type RentDueKind = "RENT" | "EXTRA" | "EB" | "INTERNET";
export interface RentDue {
  id: number;
  member: MemberPublic;
  period: string; // "2026-12"
  kind: RentDueKind;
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
  keys: DmKeys | null; // DMs only
}
/** DM channel keys for the caller. A channel key has generations; each message names its generation (Sealed.k). */
export interface DmKeys {
  mine: { gen: number; wrap: KeyWrap }[]; // generations wrapped to my current key
  latestGen: number; // 0 = no key yet: the first sender creates generation 1 for both
  peerKey: PublicKeyRef | null; // the other participant's current key
  peerGens: number[]; // generations the other participant can open with that key
}
// DMs: encrypted = true and body = JSON text of a Sealed {v,k,iv,ct}. #general / #announcements stay plaintext.
export interface ChatMessage { id: number; channelId: number; author: MemberPublic; body: string; createdAt: string; encrypted: boolean }
// GET  /api/chat/channels                  -> ChatChannel[]
// POST /api/chat/dm {memberId}             -> ChatChannel (get or create)
// GET  /api/chat/channels/:id/messages?before=<messageId>&limit=50 -> ChatMessage[] (oldest first)
// POST /api/chat/channels/:id/messages {body} -> 201 ChatMessage (announcements: owner/manager only; body <= 2000;
//   DMs: body must be a Sealed JSON under an existing generation, else 422)
// POST /api/chat/channels/:id/keys {gen, wraps: WrapReq[]} -> ChatChannel (DM participants; gen = latestGen+1 creates
//   a generation and needs wraps for both; an existing gen accepts re-wraps for a participant's current key)
// POST /api/chat/channels/:id/read         -> 204 (marks read up to latest)
// Live updates (SSE): POST /api/chat/stream-ticket -> {ticket}  (single use, 60 s)
//   then new EventSource(`/api/chat/stream?ticket=${ticket}`); event name "message", data = ChatMessage.
//   Reconnect = fetch a new ticket.

// ---------------------------------------------------------------- utilities (EB + internet charges)
// Policy lives in PgSettings.utilities. Charges become RentDues of kind "EB" / "INTERNET" and are paid
// and verified through the normal rent flow (POST /api/rent/payments, approve/reject), and count in
// MyRent.outstanding and Dashboard.outstandingRent like any due. Owner/manager only.
export interface MeterReadingRow {
  roomId: number;
  roomLabel: string;
  kind: "AC" | "NON_AC";
  billable: boolean; // false for NON_AC rooms when appliesTo is AC_ROOMS
  residents: number; // ACTIVE residents currently in the room
  opening: number | null; // whole kWh; unrecorded rows default to the previous period's closing (or null)
  closing: number | null; // null until recorded
  units: number | null; // closing - opening, when recorded
  recorded: boolean;
}
export interface MeterReadingsReq {
  period: string; // "YYYY-MM"
  readings: { roomId: number; opening?: number; closing: number }[]; // opening defaults to the previous closing; closing >= opening
}
// GET /api/manage/utilities/meter-readings?period=   -> MeterReadingRow[]  (every room; default period = last month)
// PUT /api/manage/utilities/meter-readings MeterReadingsReq -> MeterReadingRow[] (upsert; all-or-nothing;
//     422 keys "readings[i].closing" / "readings[i].opening"; room of another PG -> 404)

export type Utility = "electricity" | "internet"; // path segment
export interface UtilityGenerateReq {
  period: string; // "YYYY-MM" = the consumption month
  totalBill?: number; // rupees, required (> 0) for SPLIT_EQUAL
  dryRun?: boolean; // true = preview only, nothing written
}
export interface UtilityChargeLine {
  member: MemberPublic;
  roomLabel: string;
  units?: number | null; // METERED_PER_ROOM: the whole room's kWh
  amount: number; // whole rupees per person, rounded UP
  alreadyBilled: boolean; // a due of this kind already exists for member+period (not created again)
}
export interface UtilityGenerateRes {
  utility: Utility;
  period: string;
  mode: ElectricityMode | InternetMode;
  dryRun: boolean;
  lines: UtilityChargeLine[];
  created: number; // dues created (dryRun: that would be created)
  totalCharged: number; // sum of the created (or would-be-created) lines
  missingReadings: string[]; // METERED_PER_ROOM: labels of rooms with eligible residents but no reading (skipped)
}
// POST /api/manage/utilities/:utility/generate UtilityGenerateReq -> UtilityGenerateRes
//   Eligible: ACTIVE RESIDENTs with a current allotment (electricity + AC_ROOMS: AC rooms only).
//   METERED_PER_ROOM: room units x ratePerUnit, split equally among the room's eligible residents.
//   SPLIT_EQUAL: totalBill / eligible residents. FIXED_PER_RESIDENT: monthlyPerResident each.
//   INCLUDED -> 409 INVALID_STATE ("included in rent"). Unknown :utility -> 404.
//   Idempotent per member+period+kind: re-running creates only missing lines. Due date = rent due day
//   of the month AFTER period (billed in arrears). Note e.g. "EB Nov 2026: 84 units × ₹9 ÷ 2 (A-101)".

// ---------------------------------------------------------------- bills + expenses + finance (owner/manager only)
export const EXPENSE_CATEGORIES = [
  "ELECTRICITY", "INTERNET", "WATER", "GAS", "GROCERIES", "CLEANING_SUPPLIES", "SALARY", "MAINTENANCE",
  "RENT_LEASE", "FURNITURE", "OTHER",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export type ExpenseMethod = "CASH" | "UPI" | "BANK_TRANSFER" | "CARD" | "CHEQUE";

// The PG's own recurring bills (EB connection, broadband, water, LPG, staff salary ...).
export interface Bill {
  id: number;
  name: string; // max 80
  category: ExpenseCategory;
  vendor: string; // max 80
  accountRef: string; // consumer no. / fibre account id / plan, max 80
  amountEstimate: number; // rupees
  dueDay: number; // 1-28
  active: boolean;
}
export type BillReq = Omit<Bill, "id" | "vendor" | "accountRef" | "amountEstimate" | "active"> &
  Partial<Pick<Bill, "vendor" | "accountRef" | "amountEstimate" | "active">>;
export type BillMonthStatus = "RECORDED" | "DUE" | "OVERDUE"; // DUE = on/before the due day, nothing recorded
export interface BillMonthRow {
  bill: Bill;
  period: string;
  dueDate: string; // period at bill.dueDay
  status: BillMonthStatus;
  expense: Expense | null; // the expense recorded for this bill+period (may itself be UNPAID)
}
export interface RecordBillReq {
  period: string; // "YYYY-MM"
  amount: number;
  paidOn?: string; // <= today; with paidOn or method the expense is PAID (paidOn defaults to today), else UNPAID
  method?: ExpenseMethod;
  billFileId?: number; // FileRef id uploaded by an owner/manager of this PG
  note?: string;
}
// GET   /api/manage/bills                    -> Bill[] (active first)
// POST  /api/manage/bills BillReq            -> 201 Bill
// PATCH /api/manage/bills/:id Partial<BillReq> -> Bill
// GET   /api/manage/bills/month?period=      -> BillMonthRow[] (active bills + inactive ones recorded that month; default this month)
// POST  /api/manage/bills/:id/record RecordBillReq -> 201 Expense (category/vendor from the bill, title "<name> - Dec 2026";
//                                                     one per bill per period, else 409 CONFLICT)

export interface Expense {
  id: number;
  category: ExpenseCategory;
  title: string;
  vendor: string;
  amount: number;
  expenseDate: string;
  status: "PAID" | "UNPAID";
  paidOn: string | null;
  method: ExpenseMethod | null;
  billFileId: number | null; // GET /api/files/:id shows it to owner/manager
  billId: number | null; // set when recorded from a Bill
  period: string | null; // set when recorded from a Bill
  inventoryMoveId: number | null; // set when created by an inventory PURCHASE (then not deletable)
  note: string;
  createdBy: MemberPublic;
  createdAt: string;
}
export interface ExpenseReq {
  category: ExpenseCategory;
  title: string; // max 120
  amount: number; // 1-10,000,000
  vendor?: string;
  expenseDate?: string; // default today
  status?: "PAID" | "UNPAID"; // default PAID
  paidOn?: string; // PAID: default expenseDate on create, today when marking paid; UNPAID clears paidOn + method
  method?: ExpenseMethod;
  billFileId?: number; // must be uploaded by an owner/manager of this PG (422 errors.billFileId)
  note?: string; // max 500
}
// GET    /api/manage/expenses?from=&to=&category=&status=  -> Expense[] (from/to filter expenseDate; newest first; max 500)
// POST   /api/manage/expenses ExpenseReq            -> 201 Expense
// PATCH  /api/manage/expenses/:id Partial<ExpenseReq> -> Expense  (mark paid: {status:"PAID", paidOn?, method?})
// DELETE /api/manage/expenses/:id                   -> 204 (409 CONFLICT if inventoryMoveId is set; audited)

// Cash basis: income = APPROVED rent payments by paidOn month (split by due kind); expenses = PAID
// expenses by paidOn month. UNPAID expenses only appear in totals.unpaidExpenses.
export interface FinanceIncome { rent: number; eb: number; internet: number; extra: number; total: number }
export interface FinanceMonth {
  period: string;
  income: FinanceIncome;
  expenses: Record<ExpenseCategory, number>; // every category present (0 when none)
  expenseTotal: number;
  net: number; // income.total - expenseTotal
}
export interface FinanceSummary {
  from: string;
  to: string;
  months: FinanceMonth[]; // one per month from..to, oldest first
  totals: {
    income: FinanceIncome;
    expenses: Record<ExpenseCategory, number>;
    expenseTotal: number;
    net: number;
    outstandingDues: number; // all unpaid resident dues right now (= Dashboard.outstandingRent)
    unpaidExpenses: number; // all UNPAID expenses right now
  };
}
// GET /api/manage/finance/summary?from=YYYY-MM&to=YYYY-MM -> FinanceSummary (default: last 6 months to this month; max 24)

// ---------------------------------------------------------------- inventory (food + cleaning stock)
// Owner/manager: everything. KITCHEN_STAFF: FOOD only (CLEANING items -> 403, lists filtered to FOOD,
// no recordExpense). Residents: 403. Quantities are decimals with at most 3 places (stored exactly).
export type InventoryCategory = "FOOD" | "CLEANING";
export type InventoryUnit = "kg" | "g" | "L" | "ml" | "pcs" | "packet" | "bottle";
export interface InventoryItem {
  id: number;
  name: string; // unique per PG, max 60
  category: InventoryCategory;
  unit: InventoryUnit;
  quantity: number;
  reorderLevel: number;
  lastPurchaseCost: number | null; // rupees per unit, from the latest PURCHASE with a cost
  active: boolean;
  low: boolean; // active && quantity <= reorderLevel
}
export interface InventoryItemReq {
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  quantity?: number; // opening stock (recorded as an ADJUST move "Opening stock"); create only
  reorderLevel?: number;
  active?: boolean;
}
export type InventoryMoveKind = "PURCHASE" | "USE" | "WASTE" | "ADJUST";
export interface InventoryMove {
  id: number;
  itemId: number;
  kind: InventoryMoveKind;
  quantity: number; // as entered; for ADJUST the new absolute count
  delta: number; // signed change applied to the stock
  unitCost: number | null; // rupees (PURCHASE)
  totalCost: number | null; // rupees (PURCHASE)
  note: string;
  by: MemberPublic;
  at: string;
  expenseId: number | null; // the expense created by recordExpense
}
export interface InventoryMoveReq {
  kind: InventoryMoveKind;
  quantity: number; // > 0 (ADJUST: >= 0, the absolute count)
  unitCost?: number; // PURCHASE only; the other cost is derived when one is given
  totalCost?: number; // PURCHASE only
  note?: string;
  recordExpense?: boolean; // PURCHASE + owner/manager only: also creates a PAID expense (GROCERIES for FOOD,
  //                          CLEANING_SUPPLIES for CLEANING), linked to the move; needs a cost
  method?: ExpenseMethod; // for that expense, default CASH
}
export interface InventoryMoveRes { item: InventoryItem; move: InventoryMove }
export interface InventorySummary {
  lowStock: Partial<Record<InventoryCategory, number>>; // kitchen staff get FOOD only
  purchaseValueThisMonth: Partial<Record<InventoryCategory, number>>; // rupees, PURCHASE totalCost this month
  purchaseTotalThisMonth: number;
}
// GET   /api/inventory/items?category=&low=true -> InventoryItem[]
// POST  /api/inventory/items InventoryItemReq   -> 201 InventoryItem (409 CONFLICT on a duplicate name)
// PATCH /api/inventory/items/:id Partial<Omit<InventoryItemReq,"quantity">> -> InventoryItem (stock changes only via moves)
// POST  /api/inventory/items/:id/moves InventoryMoveReq -> 201 InventoryMoveRes (USE/WASTE below 0 -> 409 INSUFFICIENT_STOCK)
// GET   /api/inventory/items/:id/moves?limit=50 -> InventoryMove[] (newest first; limit 1-500)
// GET   /api/inventory/summary                  -> InventorySummary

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
  monthExpenses?: number; // admins: PAID expenses with paidOn in the current month
  lowStock?: number; // admins: active inventory items at or below their reorder level (all categories)
  billsDue?: number; // admins: active bills with nothing recorded this month (DUE or OVERDUE)
  lowStockFood?: number; // kitchen + admins: low FOOD items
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
