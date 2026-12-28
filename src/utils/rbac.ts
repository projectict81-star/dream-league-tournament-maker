import type {
  AdminInvitation,
  CanonicalRole,
  OrganizerPermissions,
  OrganizerRecord,
  PlatformSettings,
  SuperAdminRecord,
  Tournament,
  UserProfile,
  UserRole,
} from '../types';

export const ROOT_OWNER_EMAIL = 'projectict81@gmail.com';

export const DEFAULT_ORGANIZER_PERMISSIONS: OrganizerPermissions = {
  canCreateTournaments: true,
  canManagePlayers: true,
  canVerifyMatches: true,
  canPublishAnnouncements: true,
};

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  platformName: 'DLS ARENA',
  globalBannerEnabled: false,
  globalBannerText: '',
  allowOrganizerApplications: true,
  requireEmailVerification: true,
  defaultAutoPublishOnMatch: false,
  maintenanceMode: false,
  supportEmail: '',
};

/**
 * Normalizes legacy role values (`admin` -> `super_admin`, `creator` -> `organizer`)
 * into the canonical 3-role RBAC model without breaking existing user documents.
 */
export function normalizeRole(role?: UserRole | string | null): CanonicalRole {
  if (role === 'super_admin' || role === 'admin') return 'super_admin';
  if (role === 'organizer' || role === 'creator') return 'organizer';
  return 'player';
}

export function getRoleLabel(role?: UserRole | string | null): string {
  const canonical = normalizeRole(role);
  if (canonical === 'super_admin') return 'Super Admin';
  if (canonical === 'organizer') return 'Tournament Organizer';
  return 'Player';
}

export function isRootOwnerEmail(email?: string | null, emailVerified?: boolean): boolean {
  return Boolean(email && email.trim().toLowerCase() === ROOT_OWNER_EMAIL && emailVerified === true);
}

export interface RbacSubject {
  uid: string;
  email?: string | null;
  emailVerified?: boolean;
  userRole?: UserRole | null;
  userSuspended?: boolean;
  superAdminRecord?: SuperAdminRecord | null;
  organizerRecord?: OrganizerRecord | null;
}

export function isSuperAdminSubject(subject?: RbacSubject | null): boolean {
  if (!subject || subject.userSuspended) return false;
  if (isRootOwnerEmail(subject.email, subject.emailVerified)) return true;
  return Boolean(
    subject.superAdminRecord &&
      subject.superAdminRecord.uid === subject.uid &&
      subject.superAdminRecord.status === 'active'
  );
}

export function isOrganizerSuspended(record?: OrganizerRecord | null): boolean {
  if (!record) return false;
  return record.status === 'suspended' || record.status === 'revoked';
}

export function isActiveOrganizerSubject(subject?: RbacSubject | null): boolean {
  if (!subject || subject.userSuspended) return false;
  if (isSuperAdminSubject(subject)) return true;
  if (isOrganizerSuspended(subject.organizerRecord)) return false;
  if (subject.organizerRecord && subject.organizerRecord.status === 'active') return true;
  // Backwards compatibility for legacy creators who do not yet have a suspended/revoked organizer doc
  return !subject.organizerRecord && normalizeRole(subject.userRole) === 'organizer';
}

export function canAccessSuperAdminDashboard(subject?: RbacSubject | null): boolean {
  return isSuperAdminSubject(subject);
}

export function canAccessOrganizerDashboard(subject?: RbacSubject | null): boolean {
  return isActiveOrganizerSubject(subject);
}

export function canManageTournament(
  tournament: Pick<Tournament, 'creatorId' | 'ownerOrganizerId' | 'assignedManagers'> | null | undefined,
  subject?: RbacSubject | null
): boolean {
  if (!tournament || !subject || subject.userSuspended) return false;
  if (isSuperAdminSubject(subject)) return true;
  if (isOrganizerSuspended(subject.organizerRecord)) return false;
  const uid = subject.uid;
  const isOwner = tournament.creatorId === uid || tournament.ownerOrganizerId === uid;
  const isAssigned = Array.isArray(tournament.assignedManagers) && tournament.assignedManagers.includes(uid);
  return isOwner || isAssigned;
}

export function canModifyGlobalSettings(subject?: RbacSubject | null): boolean {
  return isSuperAdminSubject(subject);
}

export function canViewAuditLogs(subject?: RbacSubject | null): boolean {
  return isSuperAdminSubject(subject);
}

export function canSelfPromoteRole(
  currentRole: UserRole | undefined,
  requestedRole: UserRole | undefined,
  isSuperAdmin: boolean
): boolean {
  if (isSuperAdmin) return true;
  return normalizeRole(currentRole) === normalizeRole(requestedRole);
}

export function canAcceptSuperAdminInvite(
  invite: AdminInvitation | null | undefined,
  email?: string | null,
  emailVerified?: boolean
): { ok: boolean; reason: string } {
  if (!invite) return { ok: false, reason: 'Invitation not found.' };
  if (invite.roleType !== 'super_admin') return { ok: false, reason: 'Invitation is not for Super Admin.' };
  if (invite.status !== 'pending') return { ok: false, reason: 'Invitation is no longer active.' };
  if (!emailVerified) return { ok: false, reason: 'Please verify your email address before accepting.' };
  if (!email || email.trim().toLowerCase() !== invite.email.trim().toLowerCase()) {
    return { ok: false, reason: 'This invitation belongs to a different email address.' };
  }
  return { ok: true, reason: '' };
}

export function canRevokeSuperAdmin(
  target: Pick<SuperAdminRecord, 'uid' | 'email' | 'status'>,
  actor?: RbacSubject | null
): { ok: boolean; reason: string } {
  if (!isSuperAdminSubject(actor)) {
    return { ok: false, reason: 'Only a Super Admin can revoke administrator privileges.' };
  }
  if (target.email.trim().toLowerCase() === ROOT_OWNER_EMAIL) {
    return { ok: false, reason: 'The platform owner cannot be revoked.' };
  }
  if (target.status === 'revoked') {
    return { ok: false, reason: 'This administrator has already been revoked.' };
  }
  return { ok: true, reason: '' };
}

export function validateOwnershipTransfer(
  tournament: Pick<Tournament, 'id' | 'creatorId' | 'ownerOrganizerId'>,
  newOwner: Pick<UserProfile, 'uid' | 'suspended'>,
  actor?: RbacSubject | null,
  newOwnerOrgRecord?: OrganizerRecord | null
): { ok: boolean; reason: string } {
  if (!isSuperAdminSubject(actor)) {
    return { ok: false, reason: 'Only a Super Admin can transfer tournament ownership.' };
  }
  if (newOwner.suspended) {
    return { ok: false, reason: 'Cannot transfer ownership to a suspended account.' };
  }
  if (isOrganizerSuspended(newOwnerOrgRecord)) {
    return { ok: false, reason: 'Cannot transfer ownership to a suspended or revoked organizer.' };
  }
  const currentOwnerId = tournament.ownerOrganizerId || tournament.creatorId;
  if (currentOwnerId === newOwner.uid) {
    return { ok: false, reason: 'This user already owns the tournament.' };
  }
  return { ok: true, reason: '' };
}

export function canVerifyTournamentResult(
  tournament: Pick<Tournament, 'creatorId' | 'ownerOrganizerId' | 'assignedManagers'> | null | undefined,
  subject?: RbacSubject | null
): boolean {
  if (!tournament || !subject) return false;
  if (isSuperAdminSubject(subject)) return true;
  if (!canManageTournament(tournament, subject)) return false;
  if (subject.organizerRecord && subject.organizerRecord.permissions) {
    return subject.organizerRecord.permissions.canVerifyMatches !== false;
  }
  return true;
}
