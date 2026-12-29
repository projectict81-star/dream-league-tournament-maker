export type UserRole = 'player' | 'organizer' | 'super_admin' | 'creator' | 'admin';
export type CanonicalRole = 'player' | 'organizer' | 'super_admin';

export type OrganizerStatus = 'pending' | 'active' | 'suspended' | 'revoked';

export interface OrganizerPermissions {
  canCreateTournaments: boolean;
  canManagePlayers: boolean;
  canVerifyMatches: boolean;
  canPublishAnnouncements: boolean;
}

export interface OrganizerRecord {
  uid: string;
  email: string;
  username: string;
  status: OrganizerStatus;
  permissions: OrganizerPermissions;
  applicationNote: string;
  approvedBy: string | null;
  approvedByName: string;
  suspendedReason: string;
  revokedReason: string;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface TournamentManagerRecord {
  id: string;
  tournamentId: string;
  tournamentName: string;
  organizerUid: string;
  organizerName: string;
  role: 'owner' | 'manager';
  assignedBy: string;
  assignedAt?: TimestampLike;
}

export interface SuperAdminRecord {
  uid: string;
  email: string;
  username: string;
  status: 'active' | 'revoked';
  appointedBy: string;
  appointedByEmail: string;
  isRootOwner?: boolean;
  revokedBy?: string | null;
  revokedReason?: string;
  appointedAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface AdminInvitation {
  id: string;
  email: string;
  roleType: 'super_admin' | 'organizer';
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  invitedBy: string;
  invitedByName: string;
  invitedByEmail: string;
  note: string;
  permissions?: OrganizerPermissions;
  acceptedBy?: string | null;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type AdminAuditAction =
  | 'ORGANIZER_APPLIED'
  | 'ORGANIZER_INVITED'
  | 'ORGANIZER_APPROVED'
  | 'ORGANIZER_PERMISSIONS_UPDATED'
  | 'ORGANIZER_SUSPENDED'
  | 'ORGANIZER_REACTIVATED'
  | 'ORGANIZER_REVOKED'
  | 'TOURNAMENT_MANAGER_ASSIGNED'
  | 'TOURNAMENT_MANAGER_REMOVED'
  | 'TOURNAMENT_OWNERSHIP_TRANSFERRED'
  | 'TOURNAMENT_SUSPENDED'
  | 'TOURNAMENT_REACTIVATED'
  | 'TOURNAMENT_DELETED'
  | 'PLAYER_SUSPENDED_GLOBAL'
  | 'PLAYER_REACTIVATED_GLOBAL'
  | 'PLAYER_DISQUALIFIED_TOURNAMENT'
  | 'PLAYER_REINSTATED_TOURNAMENT'
  | 'SUPER_ADMIN_INVITED'
  | 'SUPER_ADMIN_ACCEPTED'
  | 'SUPER_ADMIN_REVOKED'
  | 'MATCH_DECISION_OVERRIDDEN'
  | 'PLATFORM_SETTINGS_UPDATED';

export interface AdminAuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorEmail: string;
  actorRole: CanonicalRole;
  action: AdminAuditAction;
  targetType:
    | 'user'
    | 'organizer'
    | 'super_admin'
    | 'tournament'
    | 'match'
    | 'invitation'
    | 'settings';
  targetId: string;
  targetLabel: string;
  previousValue: string;
  newValue: string;
  reason: string;
  createdAt?: TimestampLike;
}

export interface PlatformSettings {
  platformName: string;
  globalBannerEnabled: boolean;
  globalBannerText: string;
  allowOrganizerApplications: boolean;
  requireEmailVerification: boolean;
  defaultAutoPublishOnMatch: boolean;
  maintenanceMode: boolean;
  supportEmail: string;
  updatedBy?: string;
  updatedAt?: TimestampLike;
}

export type TournamentFormat =
  | 'Knockout'
  | 'League'
  | 'Group Stage'
  | 'Group Stage followed by Knockout';

export type TournamentStatus =
  | 'Registration Open'
  | 'Registration Closed'
  | 'Upcoming'
  | 'Ongoing'
  | 'Completed';

export type MatchStatus =
  | 'Upcoming'
  | 'In Progress'
  | 'Awaiting Verification'
  | 'Completed'
  | 'Disputed';

export type MatchResultStatus =
  | 'Awaiting Results'
  | 'Awaiting Opponent Confirmation'
  | 'Matched – Pending Verification'
  | 'Disputed'
  | 'Awaiting Player Response'
  | 'Under Organizer Review'
  | 'Verified'
  | 'Rejected';

export type VerificationRecordStatus = 'Verified' | 'Corrected' | 'Rejected';

export interface MatchStatsSnapshot {
  player1Id: string;
  player2Id: string;
  player1Score: number;
  player2Score: number;
  winnerId: string | null;
  p1Win: number;
  p1Draw: number;
  p1Loss: number;
  p1Points: number;
  p2Win: number;
  p2Draw: number;
  p2Loss: number;
  p2Points: number;
}

export type ParticipantStatus = 'pending' | 'approved' | 'rejected';

export type SubscriptionPlanId = 'none' | 'trial' | 'weekly' | 'monthly';

export type PaidPlanId = 'weekly' | 'monthly';

export type SubscriptionStatus = 'none' | 'active' | 'expired';

export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected';

export type PrizeSplitId = 'winner_only' | 'top_three';

export type PrizeEscrowStatus =
  | 'none'
  | 'awaiting_deposit'
  | 'pending_verification'
  | 'funded_locked'
  | 'payout_pending'
  | 'paid_out';

export type PrizePayoutStatus = 'awaiting_claim' | 'ready_for_payout' | 'paid' | 'disputed';

export type TimestampLike = { seconds: number; nanoseconds?: number; toDate?: () => Date } | string | number | null | undefined;

export interface PlatformConfig {
  creatorName: string;
  creatorTitle: string;
  creatorBio: string;
  location: string;
  updatedAt?: TimestampLike;
}

export interface UserProfile {
  uid: string;
  id?: string;
  email: string;
  username: string;
  fullName: string;
  photoURL: string;
  country: string;
  playerId: string;
  role: UserRole;
  suspended: boolean;
  tournamentsPlayed: number;
  tournamentsWon: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  totalPoints: number;
  lastUpdatedTournamentId?: string;
  subscriptionPlan?: SubscriptionPlanId;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionExpiresAt?: TimestampLike;
  freeTrialUsed?: boolean;
  phoneNumber?: string;
  phoneConsentForOrganizers?: boolean;
  authProviders?: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface OrganizerTrialRecord {
  uid: string;
  status: 'active' | 'expired';
  trialDays: 7;
  activatedAt?: TimestampLike;
  expiresAt?: TimestampLike;
  deviceId?: string;
  source: 'organizer_free_week';
  createdAt?: TimestampLike;
}

export interface SubscriptionPayment {
  id: string;
  userId: string;
  username: string;
  userEmail: string;
  plan: PaidPlanId;
  amountUgx: number;
  durationDays: number;
  mtnReceiver: string;
  senderPhone: string;
  transactionId: string;
  note: string;
  status: PaymentRequestStatus;
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: TimestampLike;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface PrizeDeposit {
  id: string;
  tournamentId: string;
  tournamentName: string;
  organizerId: string;
  organizerName: string;
  amountUgx: number;
  prizeSplit: PrizeSplitId;
  mtnReceiver: string;
  senderPhone: string;
  transactionId: string;
  note: string;
  status: PaymentRequestStatus;
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: TimestampLike;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface PrizePayout {
  id: string;
  tournamentId: string;
  tournamentName: string;
  winnerId: string;
  winnerName: string;
  rank: 1 | 2 | 3;
  amountUgx: number;
  payoutPhone: string;
  payoutName: string;
  payoutTxId: string;
  status: PrizePayoutStatus;
  adminNote: string;
  paidBy: string | null;
  paidAt: TimestampLike;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface CreatorDonation {
  id: string;
  userId: string;
  username: string;
  userEmail: string;
  amountUgx: number;
  mtnReceiver: string;
  senderPhone: string;
  transactionId: string;
  message: string;
  status: PaymentRequestStatus;
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: TimestampLike;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface LeaderboardEntry {
  id: string;
  userId: string;
  username: string;
  photoURL: string;
  country: string;
  playerId: string;
  matchesPlayed: number;
  tournamentsPlayed: number;
  tournamentsWon: number;
  wins: number;
  losses: number;
  draws: number;
  totalPoints: number;
  lastUpdatedTournamentId?: string;
  updatedAt?: TimestampLike;
}

export interface GroupAssignment {
  name: string;
  playerIds: string[];
}

export interface Tournament {
  id: string;
  name: string;
  description: string;
  format: TournamentFormat;
  maxParticipants: number;
  registrationDeadline: string;
  startDate: string;
  endDate?: string;
  logoUrl?: string;
  rules: string;
  region: string;
  visibility: 'public' | 'private';
  inviteCode: string;
  requireApproval: boolean;
  autoPublishOnMatch?: boolean;
  status: TournamentStatus;
  creatorId: string;
  creatorName: string;
  ownerOrganizerId?: string;
  assignedManagers?: string[];
  isSuspended?: boolean;
  suspendedReason?: string;
  suspendedAt?: TimestampLike;
  participantCount: number;
  fixturesGenerated: boolean;
  groupAssignments: GroupAssignment[];
  knockoutGenerated: boolean;
  championId: string | null;
  championName: string | null;
  prizePoolUgx?: number;
  prizeSplit?: PrizeSplitId;
  prizeStatus?: PrizeEscrowStatus;
  prizeDepositTxId?: string;
  prizeLockedAt?: TimestampLike;
  prizePaidOutAt?: TimestampLike;
  prizePayoutProofCount?: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface TournamentParticipant {
  id: string;
  tournamentId: string;
  tournamentName: string;
  userId: string;
  username: string;
  photoURL: string;
  country: string;
  playerId: string;
  status: ParticipantStatus;
  eligibilityStatus?: 'active' | 'suspended' | 'disqualified';
  disqualifiedReason?: string;
  groupName: string | null;
  contactPhone?: string;
  phoneConsent?: boolean;
  reviewedBy?: string | null;
  reviewedAt?: TimestampLike;
  joinedAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface Match {
  id: string;
  tournamentId: string;
  tournamentName: string;
  organizerId?: string;
  stage: 'knockout' | 'league' | 'group';
  groupName: string | null;
  roundNumber: number;
  round: string;
  bracketIndex: number;
  player1Id: string | null;
  player1Name: string;
  player1Avatar: string;
  player2Id: string | null;
  player2Name: string;
  player2Avatar: string;
  player1Score: number | null;
  player2Score: number | null;
  penaltyWinnerId?: string | null;
  winnerId: string | null;
  winnerName: string | null;
  status: MatchStatus;
  resultStatus?: MatchResultStatus;
  reportingDeadline?: string;
  scheduledDate: string;
  dlsRoomCode?: string;
  nextMatchId: string | null;
  nextMatchSlot: 'player1' | 'player2' | null;
  isBye: boolean;
  latestResultId?: string;
  verificationId?: string;
  submissionRound?: number;
  scoresMatched?: boolean | null;
  statsApplied?: boolean;
  statsAppliedSnapshot?: MatchStatsSnapshot | null;
  verifiedBy?: string;
  verifiedAt?: TimestampLike;
  postponed?: boolean;
  postponedReason?: string;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface MatchSubmission {
  id: string;
  submissionId: string;
  matchId: string;
  tournamentId: string;
  playerId: string;
  playerName: string;
  playerSlot: 'playerA' | 'playerB';
  participants: string[];
  playerAScore: number;
  playerBScore: number;
  penaltyWinnerId: string | null;
  notes: string;
  evidenceUrl: string;
  entryMethod: 'manual' | 'screenshot_scan';
  extractedSummary: string;
  screenshotConfidence?: 'high' | 'medium' | 'low';
  submissionVersion: number;
  submittedAt?: TimestampLike;
}

export interface MatchDisputeExplanation {
  playerId: string;
  playerName: string;
  text: string;
  evidenceUrl: string;
  submittedAt: string;
}

export interface MatchDispute {
  id: string;
  matchId: string;
  tournamentId: string;
  tournamentName: string;
  organizerId: string;
  participants: string[];
  playerAId: string;
  playerAName: string;
  playerBId: string;
  playerBName: string;
  playerASubmissionId: string;
  playerASubmittedScore: string;
  playerBSubmissionId: string;
  playerBSubmittedScore: string;
  status: MatchResultStatus;
  reason: string;
  evidenceRequest: string;
  allowResubmissionFor: string[];
  resubmissionRound: number;
  playerAExplanation: MatchDisputeExplanation | null;
  playerBExplanation: MatchDisputeExplanation | null;
  resolutionReason: string;
  resolvedBy: string | null;
  resolvedByName: string;
  resolvedAt: TimestampLike;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface MatchVerificationRecord {
  id: string;
  matchId: string;
  tournamentId: string;
  tournamentName: string;
  participants: string[];
  finalPlayerAScore: number;
  finalPlayerBScore: number;
  penaltyWinnerId: string | null;
  winnerId: string | null;
  winnerName: string | null;
  verifiedBy: string;
  verifiedByName: string;
  verificationReason: string;
  verificationStatus: VerificationRecordStatus;
  revision: number;
  previousScore: string;
  verifiedAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type MatchAuditAction =
  | 'SUBMISSION_CREATED'
  | 'SCORES_MATCHED'
  | 'AUTO_VERIFIED_BY_POLICY'
  | 'MISMATCH_DISPUTED'
  | 'PLAYER_EXPLANATION_ADDED'
  | 'EVIDENCE_REQUESTED'
  | 'RESUBMISSION_AUTHORIZED'
  | 'MARKED_UNDER_REVIEW'
  | 'DISPUTE_REOPENED'
  | 'RESULT_VERIFIED'
  | 'RESULT_CORRECTED'
  | 'REPORT_REJECTED'
  | 'DEADLINE_UPDATED';

export interface MatchAuditLog {
  id: string;
  matchId: string;
  tournamentId: string;
  participants: string[];
  actorId: string;
  actorName: string;
  actorRole: 'playerA' | 'playerB' | 'organizer' | 'admin' | 'system';
  action: MatchAuditAction;
  details: string;
  reason: string;
  previousState: string;
  newState: string;
  createdAt?: TimestampLike;
}

export interface MatchResult {
  id: string;
  matchId: string;
  tournamentId: string;
  tournamentName: string;
  player1Id: string | null;
  player1Name: string;
  player2Id: string | null;
  player2Name: string;
  player1Score: number;
  player2Score: number;
  penaltyWinnerId: string | null;
  screenshotUrl?: string;
  entryMethod?: 'manual' | 'screenshot_scan';
  extractedSummary?: string;
  screenshotConfidence?: 'high' | 'medium' | 'low';
  comments: string;
  submittedBy: string;
  submittedByName: string;
  opponentConfirmation: 'pending' | 'confirmed' | 'disputed';
  disputeReason: string;
  status: 'Awaiting Verification' | 'Approved' | 'Disputed' | 'Rejected';
  reviewedBy?: string;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  link: string;
  type: 'info' | 'success' | 'warning' | 'tournament';
  read: boolean;
  senderId?: string;
  tournamentId?: string;
  category?: string;
  createdAt?: TimestampLike;
}

export interface MatchMessage {
  id: string;
  matchId: string;
  tournamentId: string;
  senderId: string;
  senderName: string;
  participants: string[];
  text: string;
  createdAt?: TimestampLike;
}

export type AnnouncementCategory =
  | 'General News'
  | 'Tournament Schedule'
  | 'Match Updates'
  | 'Registration Updates'
  | 'Rule Changes'
  | 'Emergency Notices'
  | 'Results and Standings'
  | 'Important Reminders';

export interface Announcement {
  id: string;
  tournamentId: string;
  tournamentName: string;
  organizerId: string;
  organizerName: string;
  title: string;
  message: string;
  category: AnnouncementCategory;
  attachmentUrl: string;
  attachmentName: string;
  attachmentType: '' | 'image' | 'document';
  visibility: 'public' | 'tournament';
  audienceIds: string[];
  isPinned: boolean;
  isPublished: boolean;
  isArchived: boolean;
  scheduledAt: string;
  expiresAt: string;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface AnnouncementRead {
  id: string;
  announcementId: string;
  userId: string;
  readAt?: TimestampLike;
}

export interface NotificationPrefs {
  emailAlerts: boolean;
  pushAlerts: boolean;
  updatedAt?: TimestampLike;
}

export interface StandingRow {
  userId: string;
  username: string;
  photoURL: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
}
